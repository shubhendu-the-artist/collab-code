import type { ProjectRole } from "@/types/domain";
import { ROLE_RANK } from "@/lib/constants";

export interface PermissionContext {
  userId: string;
  projectId?: string;
  role: ProjectRole;
}

export function canManageMembers(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canCreateProject(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.editor;
}

export function canDeleteProject(role: ProjectRole): boolean {
  return role === "owner";
}

export function canManageProjectSettings(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canReadProject(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.viewer;
}

export function canWriteProject(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.editor;
}

export function canManageFiles(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.editor;
}

export function canReadFiles(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.viewer;
}

export function canInviteMembers(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function canRevokeInvitations(role: ProjectRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.admin;
}

export function assertPermission(
  context: PermissionContext,
  check: (role: ProjectRole) => boolean,
  action: string
): void {
  if (!check(context.role)) {
    throw new Error(
      `Insufficient permissions: ${action} requires higher role (current: ${context.role})`
    );
  }
}

export function assertProjectAccess(
  context: PermissionContext,
  requiredRole: ProjectRole
): void {
  if (ROLE_RANK[context.role] < ROLE_RANK[requiredRole]) {
    throw new Error(
      `Project access denied: requires ${requiredRole} role (current: ${context.role})`
    );
  }
}