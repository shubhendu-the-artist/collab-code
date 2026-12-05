export const WORKSPACE_ROLES = [
  "owner",
  "admin",
  "developer",
  "viewer",
] as const;

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const PROJECT_TEMPLATE_IDS = [
  "static-html",
  "react-vite",
  "react-ts-vite",
  "vue-vite",
  "nextjs",
  "nextjs-fullstack",
  "react-express",
  "node-express-api",
] as const;

export type ProjectTemplateId = (typeof PROJECT_TEMPLATE_IDS)[number];

export type ProjectLanguageVariant = "js" | "ts";

export type ProjectFramework =
  | "static"
  | "react"
  | "vue"
  | "nextjs"
  | "express";

export interface ProjectRuntimeConfig {
  devCommand?: string;
  installCommand?: string;
  testCommand?: string;
  defaultPort?: number;
  previewPath?: string;
}

export type ConnectionStatus =
  | "connected"
  | "connecting"
  | "disconnected"
  | "offline";

export type SaveStatus = "saved" | "saving" | "unsaved" | "error";

export type LeftSidebarTab = "chat" | "ai";

export type BottomPanelTab =
  | "terminal"
  | "console"
  | "browser-console"
  | "problems";

export type FileNodeType = "file" | "folder";

export type WebContainerRuntimeStatus =
  | "idle"
  | "unsupported"
  | "booting"
  | "mounting"
  | "installing"
  | "ready"
  | "starting"
  | "running"
  | "error";

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  description?: string;
  role: WorkspaceRole;
  memberCount: number;
  projectCount: number;
  updatedAt: string;
}

export interface GroupSummary {
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  memberCount: number;
}

export interface ProjectSummary {
  id: string;
  workspaceId: string;
  groupId?: string;
  groupName?: string;
  name: string;
  slug: string;
  description?: string;
  template?: ProjectTemplateId;
  languageVariant?: ProjectLanguageVariant;
  framework?: ProjectFramework;
  isEmpty?: boolean;
  aiGenerated?: boolean;
  runtimeConfig?: ProjectRuntimeConfig;
  updatedAt: string;
}

export interface FileNode {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  path: string;
  type: FileNodeType;
  language?: string;
  sizeBytes?: number;
  contentHash?: string;
  yjsDocId?: string;
  children: FileNode[];
  createdAt: string;
  updatedAt: string;
}

export interface FlatProjectFile {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  path: string;
  type: FileNodeType;
  language?: string;
  content: string;
  sizeBytes: number;
  contentHash?: string;
  yjsDocId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface EditorTab {
  id: string;
  fileId: string;
  path: string;
  name: string;
  language: string;
  isDirty: boolean;
}

export interface CollaboratorPresence {
  userId: string;
  name: string;
  color: string;
  role?: WorkspaceRole;
  activeFilePath?: string;
  cursorLine?: number;
  cursorColumn?: number;
  status: "online" | "idle";
  isTypingChat?: boolean;
}

export interface DiagnosticItem {
  id: string;
  filePath: string;
  line: number;
  column: number;
  severity: "error" | "warning" | "info";
  message: string;
  source: string;
}

export interface ConsoleEntry {
  id: number;
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  source?: "static-preview" | "webcontainer-preview" | "runtime" | "system";
  time: number;
}

export interface ServerPortInfo {
  port: number;
  url: string;
  status: "open" | "ready";
}

export interface DependencySyncEvent {
  filePath: string;
  updatedByUserId: string;
  updatedByName: string;
  timestamp: string;
}

export interface ChatReactionSummary {
  emoji: string;
  userIds: string[];
}

export interface ChatMessageItem {
  id: string;
  projectId: string;
  sender: {
    id: string;
    name: string;
    avatarColor: string;
  };
  content: string;
  codeSnippet?: {
    code: string;
    language: string;
    filePath?: string;
  };
  replyTo?: {
    id: string;
    senderName: string;
    content: string;
  };
  reactions: ChatReactionSummary[];
  createdAt: string;
  updatedAt?: string;
}

export interface DiffLine {
  type: "context" | "add" | "remove";
  lineNumberOld?: number;
  lineNumberNew?: number;
  text: string;
}

export interface ProposedFileChange {
  id: string;
  action: "create" | "edit" | "delete";
  path: string;
  language?: string;
  previousContent: string;
  proposedContent: string;
  diff: DiffLine[];
  reason?: string;
  status: "pending" | "accepted" | "rejected" | "applied" | "error";
  error?: string;
}

export interface ProposedCommandExecution {
  id: string;
  tool: "install_package" | "run_command" | "run_tests";
  command: string;
  args: string[];
  packages?: string[];
  reason?: string;
  status: "pending" | "approved" | "rejected" | "running" | "completed" | "failed";
  exitCode?: number;
  output?: string;
}

export interface AiAgentPlan {
  proposalId: string;
  summary: string;
  planSteps: string[];
  fileChanges: ProposedFileChange[];
  commands: ProposedCommandExecution[];
  inspectedFiles: string[];
  toolFallbackUsed?: boolean;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  avatarColor: string;
}

export interface HealthStatusPayload {
  status: "ok" | "degraded";
  service: string;
  version: string;
  timestamp: string;
  integrations: {
    databaseConfigured: boolean;
    databaseConnected?: boolean;
    authConfigured: boolean;
    aiConfigured: boolean;
    collabConfigured: boolean;
    redisConfigured?: boolean;
    redisConnected?: boolean;
  };
}
