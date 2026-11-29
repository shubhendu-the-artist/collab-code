import type { WorkspaceRole } from "@/types/domain";
import { ROLE_RANK } from "@/lib/constants";

export interface PermissionContext {
  userId: string;
  workspaceId: string;
  groupId?: string;
  projectId?: string;
  role: WorkspaceRole;
}

export function canManageWorkspace(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canManageMembers(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canManageGroups(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canManageProjects(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.developer;
}

export function canCreateProject(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.developer;
}

export function canDeleteProject(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canManageProjectSettings(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canReadProject(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.viewer;
}

export function canWriteProject(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.developer;
}

export function canManageFiles(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.developer;
}

export function canReadFiles(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.viewer;
}

export function canInviteMembers(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canRevokeInvitations(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canManageGroupMembers(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canAccessGroup(role: WorkspaceRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.viewer;
}

export function getEffectiveRole(
  workspaceRole: WorkspaceRole,
  groupRole?: WorkspaceRole
): WorkspaceRole {
  if (!groupRole) return workspaceRole;
  return ROLE_RANK[groupRole] > ROLE_RANK[workspaceRole]
    ? groupRole
    : workspaceRole;
}

export function assertPermission(
  context: PermissionContext,
  check: (role: WorkspaceRole) => boolean,
  action: string
): void {
  if (!check(context.role)) {
    throw new Error(
      `Insufficient permissions: ${action} requires higher role (current: ${context.role})`
    );
  }
}

export function assertWorkspaceAccess(
  context: PermissionContext,
  requiredRole: WorkspaceRole
): void {
  if (ROLE_RANK[context.role] < ROLE_RANK[requiredRole]) {
    throw new Error(
      `Workspace access denied: requires ${requiredRole} role (current: ${context.role})`
    );
  }
}

export function assertProjectAccess(
  context: PermissionContext,
  requiredRole: WorkspaceRole
): void {
  if (ROLE_RANK[context.role] < ROLE_RANK[requiredRole]) {
    throw new Error(
      `Project access denied: requires ${requiredRole} role (current: ${context.role})`
    );
  }
}