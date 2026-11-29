import type { WorkspaceRole } from "@/types/domain";

export const APP_NAME = "DevSync";
export const APP_TAGLINE =
  "Real-time collaborative coding workspace with team chat & Nemotron AI agent";
export const APP_VERSION = "0.1.0";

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
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  md: "markdown",
  mdx: "markdown",
  css: "css",
  scss: "scss",
  html: "html",
  py: "python",
  go: "go",
  rs: "rust",
  yml: "yaml",
  yaml: "yaml",
  sh: "shell",
  sql: "sql",
  env: "plaintext",
  txt: "plaintext",
};

export function detectLanguageFromFilename(filename: string): string {
  const parts = filename.toLowerCase().split(".");
  if (parts.length < 2) {
    return "plaintext";
  }
  const ext = parts[parts.length - 1];
  return LANGUAGE_BY_EXTENSION[ext] ?? "plaintext";
}
