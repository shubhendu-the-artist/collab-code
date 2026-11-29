export const WORKSPACE_ROLES = [
  "owner",
  "admin",
  "developer",
  "viewer",
] as const;

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export type ConnectionStatus =
  | "connected"
  | "connecting"
  | "disconnected"
  | "offline";

export type SaveStatus = "saved" | "saving" | "unsaved" | "error";

export type LeftSidebarTab = "chat" | "ai";

export type BottomPanelTab = "console";

export type FileNodeType = "file" | "folder";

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
  name: string;
  slug: string;
  description?: string;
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
  yjsDocId?: string;
  children: FileNode[];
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
  activeFilePath?: string;
  cursorLine?: number;
  cursorColumn?: number;
  status: "online" | "idle";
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
  };
}
