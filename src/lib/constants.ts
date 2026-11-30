import type { WorkspaceRole } from "@/types/domain";

export const APP_NAME = "DevSync";
export const APP_TAGLINE =
  "Real-time collaborative full-stack WebContainer IDE with team chat & Nemotron AI agent";
export const APP_VERSION = "0.2.0";

export const DEFAULT_NVIDIA_MODEL_ID = "nvidia/nemotron-3-ultra-550b-a55b";
export const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  developer: "Developer",
  viewer: "Viewer",
};

export const ROLE_RANK: Record<WorkspaceRole, number> = {
  viewer: 1,
  developer: 2,
  admin: 3,
  owner: 4,
};

export function hasRequiredRole(
  role: WorkspaceRole,
  minimumRole: WorkspaceRole
): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimumRole];
}

export const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  vue: "html",
  svelte: "html",
  json: "json",
  jsonc: "json",
  md: "markdown",
  mdx: "markdown",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "xml",
  py: "python",
  go: "go",
  rs: "rust",
  yml: "yaml",
  yaml: "yaml",
  sh: "shell",
  bash: "shell",
  sql: "sql",
  toml: "ini",
  ini: "ini",
  dockerfile: "dockerfile",
  env: "plaintext",
  gitignore: "plaintext",
  txt: "plaintext",
};

export function detectLanguageFromFilename(filename: string): string {
  const normalized = filename.toLowerCase();
  if (normalized === "dockerfile") return "dockerfile";
  const parts = normalized.split(".");
  if (parts.length < 2) {
    return "plaintext";
  }
  const ext = parts[parts.length - 1];
  return LANGUAGE_BY_EXTENSION[ext] ?? "plaintext";
}

export const IGNORED_RUNTIME_SEGMENTS = new Set([
  "node_modules",
  ".next",
  ".git",
  ".nuxt",
  ".svelte-kit",
  ".vite",
  "dist",
  "build",
  "coverage",
  ".turbo",
  ".cache",
]);

export function isIgnoredRuntimePath(filePath: string): boolean {
  const segments = filePath
    .replace(/^\/+/, "")
    .split("/")
    .filter(Boolean);
  return segments.some((segment) => IGNORED_RUNTIME_SEGMENTS.has(segment));
}
