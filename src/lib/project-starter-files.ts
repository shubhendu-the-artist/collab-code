import { Types } from "mongoose";
import { hashFileContent } from "@/lib/server-context";
import { detectLanguageFromFilename, isIgnoredRuntimePath } from "@/lib/constants";
import {
  buildTemplateFiles,
  getTemplateMetadata,
  type TemplateFileSpec,
} from "@/lib/project-templates";
import templateLockfiles from "@/lib/template-lockfiles.json";
import { ProjectFileModel } from "@/models/project-file.model";
import type {
  ProjectLanguageVariant,
  ProjectTemplateId,
} from "@/types/domain";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

export function getProjectStarterFiles(
  projectName: string,
  templateId: ProjectTemplateId = "static-html",
  variant?: ProjectLanguageVariant
): TemplateFileSpec[] {
  return buildTemplateFiles(templateId, projectName, variant);
}

export async function ensureProjectRootFolder(
  projectId: Types.ObjectId,
  projectName: string
) {
  try {
    const rootFolder = await ProjectFileModel.findOneAndUpdate(
      { projectId, path: "/", type: "folder" },
      {
        $set: { isDeleted: false },
        $unset: { deletedAt: 1 },
        $setOnInsert: {
          projectId,
          name: projectName,
          path: "/",
          type: "folder",
          content: "",
          sizeBytes: 0,
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    if (!rootFolder) {
      throw new Error("Failed to create project root folder");
    }
    return rootFolder;
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const rootFolder = await ProjectFileModel.findOne({
      projectId,
      path: "/",
      type: "folder",
    });
    if (!rootFolder) throw error;
    return rootFolder;
  }
}

/**
 * Batch-resolves all ancestor folders for a set of file/folder paths in minimal round-trips.
 */
export async function batchEnsureFolders(
  projectId: Types.ObjectId,
  rootFolderId: Types.ObjectId,
  folderPaths: Iterable<string>
): Promise<Map<string, Types.ObjectId>> {
  const folderIdByPath = new Map<string, Types.ObjectId>([["/", rootFolderId]]);
  const allFolders = new Set<string>();

  for (const rawPath of folderPaths) {
    const clean = rawPath.replace(/\/+$/, "");
    if (!clean || clean === "/") continue;
    const parts = clean.split("/").filter(Boolean);
    let prefix = "";
    for (const part of parts) {
      prefix += `/${part}`;
      allFolders.add(prefix);
    }
  }

  if (allFolders.size === 0) return folderIdByPath;

  const sortedPaths = Array.from(allFolders).sort(
    (a, b) => a.split("/").length - b.split("/").length
  );

  // Batch fetch existing folders
  const existingDocs = await ProjectFileModel.find({
    projectId,
    path: { $in: sortedPaths },
  })
    .select("_id path type isDeleted")
    .lean<
      Array<{
        _id: Types.ObjectId;
        path: string;
        type: "file" | "folder";
        isDeleted: boolean;
      }>
    >();

  const deletedIds: Types.ObjectId[] = [];
  for (const doc of existingDocs) {
    if (doc.isDeleted) {
      deletedIds.push(doc._id);
    } else if (doc.type === "folder") {
      folderIdByPath.set(doc.path, doc._id);
    } else {
      throw new Error(`Parent path "${doc.path}" is an existing file.`);
    }
  }

  if (deletedIds.length > 0) {
    await ProjectFileModel.deleteMany({ _id: { $in: deletedIds }, projectId });
  }

  // Group missing folders by depth so each level's parentId is guaranteed resolved
  const byDepth = new Map<number, string[]>();
  for (const path of sortedPaths) {
    if (folderIdByPath.has(path)) continue;
    const depth = path.split("/").filter(Boolean).length;
    const list = byDepth.get(depth);
    if (list) list.push(path);
    else byDepth.set(depth, [path]);
  }

  const depths = Array.from(byDepth.keys()).sort((a, b) => a - b);
  for (const depth of depths) {
    const pathsAtDepth = byDepth.get(depth) ?? [];
    if (pathsAtDepth.length === 0) continue;

    const docsToInsert = pathsAtDepth.map((folderPath) => {
      const parts = folderPath.slice(1).split("/");
      const name = parts[parts.length - 1];
      const parentPath =
        parts.length === 1 ? "/" : `/${parts.slice(0, -1).join("/")}`;
      const parentId = folderIdByPath.get(parentPath) ?? rootFolderId;
      return {
        projectId,
        parentId,
        name,
        path: folderPath,
        type: "folder" as const,
        content: "",
        sizeBytes: 0,
      };
    });

    try {
      const created = await ProjectFileModel.insertMany(docsToInsert, {
        ordered: false,
      });
      for (const doc of created) {
        folderIdByPath.set(doc.path, doc._id);
      }
    } catch {
      // Handle concurrent folder creation races cleanly by re-reading this level
      const resolved = await ProjectFileModel.find({
        projectId,
        path: { $in: pathsAtDepth },
        isDeleted: false,
      })
        .select("_id path type")
        .lean<
          Array<{ _id: Types.ObjectId; path: string; type: "file" | "folder" }>
        >();
      for (const doc of resolved) {
        if (doc.type !== "folder") {
          throw new Error(`Parent path "${doc.path}" is an existing file.`);
        }
        folderIdByPath.set(doc.path, doc._id);
      }
    }
  }

  return folderIdByPath;
}

export async function writeTemplateFilesToProject(
  projectId: Types.ObjectId,
  projectName: string,
  files: TemplateFileSpec[]
) {
  const rootFolder = await ensureProjectRootFolder(projectId, projectName);

  const normalizedEntries: Array<{
    normalizedPath: string;
    parentPath: string;
    name: string;
    content: string;
    language: string;
    sizeBytes: number;
    contentHash: string;
  }> = [];

  const requiredFolders = new Set<string>();

  for (const file of files) {
    const normalizedPath = `/${file.path.replace(/^\/+/, "")}`;
    if (isIgnoredRuntimePath(normalizedPath)) continue;

    const segments = normalizedPath.slice(1).split("/").filter(Boolean);
    const name = segments.pop();
    if (!name) continue;

    const parentPath =
      segments.length === 0 ? "/" : `/${segments.join("/")}`;
    if (parentPath !== "/") {
      requiredFolders.add(parentPath);
    }

    const content = file.content ?? "";
    normalizedEntries.push({
      normalizedPath,
      parentPath,
      name,
      content,
      language: file.language ?? detectLanguageFromFilename(name),
      sizeBytes: Buffer.byteLength(content, "utf8"),
      contentHash: hashFileContent(content),
    });
  }

  if (normalizedEntries.length === 0) {
    return rootFolder;
  }

  const folderIdByPath = await batchEnsureFolders(
    projectId,
    rootFolder._id,
    requiredFolders
  );

  const filePaths = normalizedEntries.map((entry) => entry.normalizedPath);
  await ProjectFileModel.deleteMany({
    projectId,
    path: { $in: filePaths },
    isDeleted: true,
  });

  await ProjectFileModel.bulkWrite(
    normalizedEntries.map((entry) => ({
      updateOne: {
        filter: { projectId, path: entry.normalizedPath },
        update: {
          $setOnInsert: {
            projectId,
            parentId: folderIdByPath.get(entry.parentPath) ?? rootFolder._id,
            name: entry.name,
            path: entry.normalizedPath,
            type: "file" as const,
            language: entry.language,
            content: entry.content,
            sizeBytes: entry.sizeBytes,
            contentHash: entry.contentHash,
          },
        },
        upsert: true,
      },
    })),
    { ordered: false }
  );

  return rootFolder;
}

function getTemplateLockfileSpec(
  templateId: ProjectTemplateId,
  variant: ProjectLanguageVariant,
  packageJsonContent?: string
): TemplateFileSpec | null {
  if (templateId === "static-html") return null;
  const normalizedTemplate =
    templateId === "react-ts-vite"
      ? "react-vite"
      : templateId === "nextjs-fullstack"
        ? "nextjs"
        : templateId;
  const normalizedVariant =
    templateId === "react-ts-vite" ? "ts" : variant;
  const key = `${normalizedTemplate}:${normalizedVariant}` as keyof typeof templateLockfiles;
  const rawLock = templateLockfiles[key];
  if (!rawLock) return null;

  let pkgName = "devsync-app";
  if (packageJsonContent) {
    try {
      const parsed = JSON.parse(packageJsonContent) as { name?: string };
      if (parsed.name) pkgName = parsed.name;
    } catch {
      // Keep default package name
    }
  }

  const cloned = structuredClone(rawLock) as {
    name?: string;
    packages?: Record<string, { name?: string }>;
  };
  cloned.name = pkgName;
  if (cloned.packages?.[""]) {
    cloned.packages[""].name = pkgName;
  }

  return {
    path: "/package-lock.json",
    content: JSON.stringify(cloned, null, 2),
    language: "json",
  };
}

export function buildStarterFilesWithLockfile(
  templateId: ProjectTemplateId,
  projectName: string,
  variant?: ProjectLanguageVariant
): TemplateFileSpec[] {
  const meta = getTemplateMetadata(templateId);
  const resolvedVariant = variant ?? meta.defaultVariant;
  const files = buildTemplateFiles(templateId, projectName, resolvedVariant);
  if (!files.some((f) => f.path === "/package-lock.json")) {
    const pkgFile = files.find((f) => f.path === "/package.json");
    const lockSpec = getTemplateLockfileSpec(
      templateId,
      resolvedVariant,
      pkgFile?.content
    );
    if (lockSpec) {
      files.push(lockSpec);
    }
  }
  return files;
}

export async function ensureProjectStarterFiles(
  projectId: Types.ObjectId,
  projectName: string,
  options?: {
    template?: ProjectTemplateId;
    languageVariant?: ProjectLanguageVariant;
    isEmpty?: boolean;
    customFiles?: TemplateFileSpec[];
  }
) {
  const rootFolder = await ensureProjectRootFolder(projectId, projectName);
  if (options?.isEmpty) {
    return rootFolder;
  }

  const existingChildrenCount = await ProjectFileModel.countDocuments({
    projectId,
    path: { $ne: "/" },
    isDeleted: false,
  });
  if (existingChildrenCount > 0) {
    return rootFolder;
  }

  if (options?.customFiles && options.customFiles.length > 0) {
    return writeTemplateFilesToProject(
      projectId,
      projectName,
      options.customFiles
    );
  }

  const templateId = options?.template ?? "static-html";
  const meta = getTemplateMetadata(templateId);
  const variant = options?.languageVariant ?? meta.defaultVariant;
  const files = buildTemplateFiles(templateId, projectName, variant);
  const hasLockfile = files.some((f) => f.path === "/package-lock.json");
  if (!hasLockfile) {
    const pkgFile = files.find((f) => f.path === "/package.json");
    const lockSpec = getTemplateLockfileSpec(
      templateId,
      variant,
      pkgFile?.content
    );
    if (lockSpec) {
      files.push(lockSpec);
    }
  }
  return writeTemplateFilesToProject(projectId, projectName, files);
}
