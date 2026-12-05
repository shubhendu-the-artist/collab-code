import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { isIgnoredRuntimePath } from "@/lib/constants";
import { connectToDatabase } from "@/lib/db";
import { getServerEnv } from "@/lib/env";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";
import { ProjectFileModel } from "@/models/project-file.model";
import { ProjectModel } from "@/models/project.model";

export interface ProjectContextSummary {
  projectId: string;
  projectName: string;
  template: string;
  framework: string;
  languageVariant: string;
  treeHash: string;
  totalFiles: number;
  filePaths: string[];
  packageSummary?: string;
  summaryText: string;
  generatedAt: string;
}

interface MemorySummaryEntry {
  summary: ProjectContextSummary;
  expiresAt: number;
}

const memorySummaryCache = new Map<string, MemorySummaryEntry>();

function isSensitiveContextPath(filePath: string): boolean {
  const filename = filePath.split("/").pop()?.toLowerCase() ?? "";
  return (
    filename.startsWith(".env") ||
    [".npmrc", ".pypirc", "id_rsa", "id_ed25519", ".dockerconfigjson"].includes(
      filename
    ) ||
    /\.(?:pem|p12|pfx|key|keystore)$/i.test(filename) ||
    /(?:^|\/)\.git(?:\/|$)/i.test(filePath) ||
    /(?:^|\/)(?:secrets?|credentials?)(?:\/|$)/i.test(filePath)
  );
}

const PRIORITY_ENTRY_FILES = new Set([
  "/package.json",
  "/tsconfig.json",
  "/next.config.ts",
  "/next.config.mjs",
  "/vite.config.ts",
  "/vite.config.js",
  "/index.html",
  "/src/App.tsx",
  "/src/App.jsx",
  "/src/App.vue",
  "/src/main.tsx",
  "/src/main.ts",
  "/src/app/page.tsx",
  "/src/app/layout.tsx",
  "/server/index.ts",
  "/server/index.js",
]);

function summarizePackageJson(raw: string): string | undefined {
  try {
    const pkg = JSON.parse(raw) as {
      name?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const parts: string[] = [];
    if (pkg.scripts && Object.keys(pkg.scripts).length > 0) {
      parts.push(`scripts: ${Object.keys(pkg.scripts).join(", ")}`);
    }
    if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
      parts.push(`deps: ${Object.keys(pkg.dependencies).join(", ")}`);
    }
    if (pkg.devDependencies && Object.keys(pkg.devDependencies).length > 0) {
      parts.push(`devDeps: ${Object.keys(pkg.devDependencies).join(", ")}`);
    }
    return parts.join(" | ");
  } catch {
    return undefined;
  }
}

export async function buildAndCacheProjectSummary(
  projectId: string
): Promise<ProjectContextSummary | null> {
  if (!mongoose.Types.ObjectId.isValid(projectId)) return null;
  await connectToDatabase();

  const [project, files] = await Promise.all([
    ProjectModel.findById(projectId)
      .select("name template framework languageVariant aiSummary aiSummaryHash")
      .lean<{
        _id: mongoose.Types.ObjectId;
        name: string;
        template?: string;
        framework?: string;
        languageVariant?: string;
        aiSummary?: string;
        aiSummaryHash?: string;
      } | null>(),
    ProjectFileModel.find({
      projectId,
      type: "file",
      isDeleted: false,
    })
      .select("path language sizeBytes contentHash updatedAt")
      .sort({ path: 1 })
      .lean<
        Array<{
          path: string;
          language?: string;
          sizeBytes?: number;
          contentHash?: string;
        }>
      >(),
  ]);

  if (!project) return null;

  const sourceFiles = files.filter(
    (f) => !isIgnoredRuntimePath(f.path) && !isSensitiveContextPath(f.path)
  );
  const treeHash = createHash("sha256")
    .update(
      sourceFiles.map((f) => `${f.path}:${f.contentHash ?? f.sizeBytes ?? 0}`).join("\n")
    )
    .digest("hex")
    .slice(0, 16);

  const cacheKey = `ai:summary:${projectId}:${treeHash}`;
  const memHit = memorySummaryCache.get(cacheKey);
  if (memHit && memHit.expiresAt > Date.now()) {
    return memHit.summary;
  }

  const redisHit = await cacheGetJson<ProjectContextSummary>(cacheKey);
  if (redisHit) {
    memorySummaryCache.set(cacheKey, {
      summary: redisHit,
      expiresAt: Date.now() + 60_000,
    });
    return redisHit;
  }

  let packageSummary: string | undefined;
  const hasPkg = sourceFiles.some((f) => f.path === "/package.json");
  if (hasPkg) {
    const pkgFile = await ProjectFileModel.findOne({
      projectId,
      path: "/package.json",
      type: "file",
      isDeleted: false,
    })
      .select("content")
      .lean<{ content?: string } | null>();
    if (pkgFile?.content) {
      packageSummary = summarizePackageJson(pkgFile.content);
    }
  }

  const maxListPaths = 80;
  const filePaths = sourceFiles.map((f) => f.path);
  const listedPaths = filePaths.slice(0, maxListPaths);
  const summaryLines = [
    `Project "${project.name}" (${project.template ?? "custom"}, ${project.framework ?? "static"}, ${project.languageVariant ?? "js"})`,
    `Files (${sourceFiles.length} total): ${listedPaths.join(", ")}${sourceFiles.length > maxListPaths ? ` ... (+${sourceFiles.length - maxListPaths} more)` : ""}`,
  ];
  if (packageSummary) {
    summaryLines.push(`Manifest: ${packageSummary}`);
  }
  const summaryText = summaryLines.join("\n");

  const summary: ProjectContextSummary = {
    projectId,
    projectName: project.name,
    template: project.template ?? "static-html",
    framework: project.framework ?? "static",
    languageVariant: project.languageVariant ?? "js",
    treeHash,
    totalFiles: sourceFiles.length,
    filePaths,
    packageSummary,
    summaryText,
    generatedAt: new Date().toISOString(),
  };

  let ttlSeconds = 300;
  try {
    ttlSeconds = getServerEnv().AI_CONTEXT_CACHE_TTL_SECONDS;
  } catch {
    ttlSeconds = 300;
  }

  memorySummaryCache.set(cacheKey, {
    summary,
    expiresAt: Date.now() + Math.min(ttlSeconds, 120) * 1000,
  });

  await Promise.all([
    cacheSetJson(cacheKey, summary, ttlSeconds),
    project.aiSummaryHash !== treeHash
      ? ProjectModel.updateOne(
          { _id: project._id },
          {
            $set: {
              aiSummary: summaryText.slice(0, 12000),
              aiSummaryHash: treeHash,
              aiSummaryUpdatedAt: new Date(),
            },
          }
        )
      : Promise.resolve(),
  ]);

  return summary;
}

/**
 * Selects only the most relevant source files for the user's prompt within a strict character budget.
 */
export async function selectRelevantProjectFiles(input: {
  projectId: string;
  queryText: string;
  activeFilePath?: string;
  maxFiles?: number;
  charBudget?: number;
}): Promise<Array<{ path: string; content: string }>> {
  const env = (() => {
    try {
      return getServerEnv();
    } catch {
      return null;
    }
  })();

  const maxFiles = Math.min(
    input.maxFiles ?? env?.AI_MAX_CONTEXT_FILES ?? 10,
    15
  );
  const charBudget = input.charBudget ?? env?.AI_CONTEXT_CHAR_BUDGET ?? 24_000;

  const candidates = await ProjectFileModel.find({
    projectId: input.projectId,
    type: "file",
    isDeleted: false,
  })
    .select("path sizeBytes")
    .lean<Array<{ path: string; sizeBytes?: number }>>();

  const tokens = input.queryText
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .filter((t) => t.length >= 2);

  const scored = candidates
    .filter(
      (f) =>
        !isIgnoredRuntimePath(f.path) &&
        !isSensitiveContextPath(f.path) &&
        f.path !== "/package-lock.json" &&
        (f.sizeBytes ?? 0) <= 50_000
    )
    .map((f) => {
      let score = 0;
      const lowerPath = f.path.toLowerCase();
      if (input.activeFilePath && f.path === input.activeFilePath) score += 100;
      if (PRIORITY_ENTRY_FILES.has(f.path)) score += 20;
      for (const token of tokens) {
        if (lowerPath.includes(token)) score += 15;
      }
      if (f.path.startsWith("/src/")) score += 5;
      return { path: f.path, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxFiles);

  if (scored.length === 0) return [];

  const docs = await ProjectFileModel.find({
    projectId: input.projectId,
    path: { $in: scored.map((s) => s.path) },
    type: "file",
    isDeleted: false,
  })
    .select("path content")
    .lean<Array<{ path: string; content?: string }>>();

  const docByPath = new Map(docs.map((d) => [d.path, d.content ?? ""]));
  const selected: Array<{ path: string; content: string }> = [];
  let usedChars = 0;

  for (const item of scored) {
    const content = docByPath.get(item.path);
    if (!content) continue;
    const clipped = content.slice(0, 6000);
    if (usedChars + clipped.length > charBudget) break;
    usedChars += clipped.length;
    selected.push({ path: item.path, content: clipped });
  }

  return selected;
}
