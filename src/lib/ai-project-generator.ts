import { z } from "zod";
import { AiServiceError, requestAiCompletion } from "@/lib/ai";
import { detectLanguageFromFilename, isIgnoredRuntimePath } from "@/lib/constants";
import {
  buildTemplateFiles,
  getTemplateMetadata,
  type TemplateFileSpec,
} from "@/lib/project-templates";
import type {
  ProjectLanguageVariant,
  ProjectRuntimeConfig,
  ProjectTemplateId,
} from "@/types/domain";

const generatedProjectSchema = z.object({
  summary: z.string().max(500).optional(),
  files: z
    .array(
      z.object({
        path: z.string().min(1).max(512),
        content: z.string().max(100_000),
      })
    )
    .min(1)
    .max(40),
  runtimeConfig: z
    .object({
      devCommand: z.string().max(120).optional(),
      installCommand: z.string().max(120).optional(),
      testCommand: z.string().max(120).optional(),
      defaultPort: z.number().int().min(0).max(65535).optional(),
      previewPath: z.string().max(200).optional(),
    })
    .optional(),
});

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new AiServiceError(
      "AI generator did not return a structured JSON project payload",
      502
    );
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

function sanitizeGeneratedPath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes("\\") || rawPath.includes("\0")) return null;
  const normalized = `/${rawPath.trim().replace(/^\/+/, "").replace(/\/+$/, "")}`;
  const segments = normalized.slice(1).split("/").filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === "." ||
        segment === ".." ||
        segment.toLowerCase().startsWith(".env") ||
        segment.length > 255
    )
  ) {
    return null;
  }
  if (isIgnoredRuntimePath(normalized)) return null;
  return normalized;
}

export async function generateProjectWithAi(input: {
  name: string;
  template: ProjectTemplateId;
  languageVariant: ProjectLanguageVariant;
  prompt: string;
  signal: AbortSignal;
}): Promise<{
  files: TemplateFileSpec[];
  runtimeConfig: ProjectRuntimeConfig;
  description?: string;
}> {
  const meta = getTemplateMetadata(input.template);
  const baselineFiles = buildTemplateFiles(
    input.template,
    input.name,
    input.languageVariant
  );
  const baselinePackageJson = baselineFiles.find(
    (file) => file.path === "/package.json"
  )?.content;

  const systemPrompt = [
    "You are DevSync Project Architect. Generate a complete, executable, WebContainer-compatible starter application.",
    "Return ONLY valid JSON matching this schema: { \"summary\": string, \"files\": [{ \"path\": string, \"content\": string }], \"runtimeConfig\"?: { \"devCommand\": string, \"installCommand\": string, \"testCommand\": string, \"defaultPort\": number } }.",
    "Rules:",
    "1. Never include node_modules, lockfiles, .env files, native C++ binaries, or databases that require Docker.",
    "2. Keep all source files clean, syntactically valid, self-contained, and directly runnable in browser WebContainers.",
    "3. Use forward-slash project-relative paths like '/package.json' or '/src/App.tsx'.",
    input.template !== "static-html"
      ? "4. Include a valid '/package.json' with compatible pure-JS/WebContainer dependencies and working scripts."
      : "4. Include '/index.html', '/style.css', and '/script.js' cleanly wired together.",
  ].join("\n");

  const userPrompt = [
    `Project Name: ${input.name}`,
    `Template: ${meta.name} (${meta.id})`,
    `Language Variant: ${input.languageVariant.toUpperCase()}`,
    baselinePackageJson
      ? `Recommended baseline package.json for WebContainer compatibility:\n${baselinePackageJson}`
      : "",
    `Application Description:\n${input.prompt}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const upstream = await requestAiCompletion(
    {
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      stream: false,
      temperature: 0.25,
    },
    input.signal
  );

  if (!upstream.ok) {
    throw new AiServiceError(
      "Nemotron AI rejected the project generation request",
      502
    );
  }

  const completion = (await upstream.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = completion.choices?.[0]?.message?.content;
  if (!content) {
    throw new AiServiceError("Nemotron AI returned an empty project response", 502);
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = extractJsonObject(content);
  } catch (error) {
    if (error instanceof AiServiceError) throw error;
    throw new AiServiceError("Nemotron AI returned malformed project JSON", 502);
  }

  const parsed = generatedProjectSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    throw new AiServiceError(
      "Nemotron AI response failed project schema validation",
      502
    );
  }

  const mergedByPath = new Map<string, TemplateFileSpec>();
  for (const baseFile of baselineFiles) {
    mergedByPath.set(baseFile.path, baseFile);
  }

  let customCount = 0;
  for (const entry of parsed.data.files) {
    const cleanPath = sanitizeGeneratedPath(entry.path);
    if (!cleanPath) continue;
    if (cleanPath === "/package.json") {
      try {
        JSON.parse(entry.content);
      } catch {
        continue;
      }
    }
    customCount += 1;
    mergedByPath.set(cleanPath, {
      path: cleanPath,
      content: entry.content,
      language: detectLanguageFromFilename(cleanPath),
    });
  }

  if (customCount === 0) {
    throw new AiServiceError(
      "AI response contained no valid project files",
      502
    );
  }

  return {
    files: Array.from(mergedByPath.values()),
    runtimeConfig: {
      ...meta.runtimeConfig,
      ...parsed.data.runtimeConfig,
    },
    description: parsed.data.summary,
  };
}
