import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { getServiceLogger } from "@/lib/logger";
import { enqueueBackgroundJob } from "@/lib/queue";
import { getEffectiveRole } from "@/lib/rbac";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";
import { ActivityModel, type IActivity } from "@/models/activity.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectModel, type IProject } from "@/models/project.model";
import { WorkspaceModel, type IWorkspace } from "@/models/workspace.model";
import type { WorkspaceRole } from "@/types/domain";

const log = getServiceLogger("server-context");

export type LeanWorkspace = {
  _id: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  ownerId: mongoose.Types.ObjectId;
  settings: IWorkspace["settings"];
  memberIds: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
};

export type LeanProject = {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  groupId?: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  template?: IProject["template"];
  languageVariant?: IProject["languageVariant"];
  framework?: IProject["framework"];
  isEmpty?: boolean;
  aiGenerated?: boolean;
  runtimeConfig?: IProject["runtimeConfig"];
  settings: IProject["settings"];
  rootFolderId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export type WorkspaceAccessResult =
  | {
      workspace: LeanWorkspace;
      role: WorkspaceRole;
      errorResponse: null;
    }
  | {
      workspace: null;
      role: null;
      errorResponse: NextResponse;
    };

export type ProjectAccessResult =
  | {
      workspace: LeanWorkspace;
      project: LeanProject;
      role: WorkspaceRole;
      errorResponse: null;
    }
  | {
      workspace: null;
      project: null;
      role: null;
      errorResponse: NextResponse;
    };

export function hashFileContent(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function isValidObjectId(value: string): boolean {
  return mongoose.Types.ObjectId.isValid(value);
}

export async function resolveWorkspaceAccess(
  workspaceId: string,
  userId: string
): Promise<WorkspaceAccessResult> {
  if (!isValidObjectId(workspaceId)) {
    return {
      workspace: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Workspace not found" },
        { status: 404 }
      ),
    };
  }

  await connectToDatabase();
  const workspace = await WorkspaceModel.findById(
    workspaceId
  ).lean<LeanWorkspace | null>();
  if (!workspace) {
    return {
      workspace: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Workspace not found" },
        { status: 404 }
      ),
    };
  }

  const membership = await MembershipModel.findOne({
    userId,
    workspaceId: workspace._id,
    groupId: { $exists: false },
  }).lean<{ role: WorkspaceRole } | null>();

  if (!membership) {
    return {
      workspace: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Not a member of this workspace" },
        { status: 403 }
      ),
    };
  }

  return {
    workspace,
    role: membership.role,
    errorResponse: null,
  };
}

export async function resolveProjectAccess(
  workspaceId: string,
  projectId: string,
  userId: string
): Promise<ProjectAccessResult> {
  if (!isValidObjectId(workspaceId) || !isValidObjectId(projectId)) {
    return {
      workspace: null,
      project: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Workspace or project not found" },
        { status: 404 }
      ),
    };
  }

  const cacheKey = `access:project:${workspaceId}:${projectId}:${userId}`;
  const cachedAccess = await cacheGetJson<{
    workspace: LeanWorkspace;
    project: LeanProject;
    role: WorkspaceRole;
  }>(cacheKey);
  if (cachedAccess) {
    return {
      workspace: {
        ...cachedAccess.workspace,
        _id: new mongoose.Types.ObjectId(cachedAccess.workspace._id),
        ownerId: new mongoose.Types.ObjectId(cachedAccess.workspace.ownerId),
        memberIds: (cachedAccess.workspace.memberIds ?? []).map(
          (id) => new mongoose.Types.ObjectId(id)
        ),
        createdAt: new Date(cachedAccess.workspace.createdAt),
        updatedAt: new Date(cachedAccess.workspace.updatedAt),
      },
      project: {
        ...cachedAccess.project,
        _id: new mongoose.Types.ObjectId(cachedAccess.project._id),
        workspaceId: new mongoose.Types.ObjectId(cachedAccess.project.workspaceId),
        groupId: cachedAccess.project.groupId
          ? new mongoose.Types.ObjectId(cachedAccess.project.groupId)
          : undefined,
        rootFolderId: cachedAccess.project.rootFolderId
          ? new mongoose.Types.ObjectId(cachedAccess.project.rootFolderId)
          : undefined,
        createdAt: new Date(cachedAccess.project.createdAt),
        updatedAt: new Date(cachedAccess.project.updatedAt),
      },
      role: cachedAccess.role,
      errorResponse: null,
    };
  }

  await connectToDatabase();
  const [workspace, project] = await Promise.all([
    WorkspaceModel.findById(workspaceId).lean<LeanWorkspace | null>(),
    ProjectModel.findById(projectId).lean<LeanProject | null>(),
  ]);

  if (!workspace) {
    return {
      workspace: null,
      project: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Workspace not found" },
        { status: 404 }
      ),
    };
  }

  if (!project || project.workspaceId.toString() !== workspace._id.toString()) {
    return {
      workspace: null,
      project: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Project not found" },
        { status: 404 }
      ),
    };
  }

  const [workspaceMembership, groupMembership] = await Promise.all([
    MembershipModel.findOne({
      userId,
      workspaceId: workspace._id,
      groupId: { $exists: false },
    }).lean<{ role: WorkspaceRole } | null>(),
    project.groupId
      ? MembershipModel.findOne({
          userId,
          workspaceId: workspace._id,
          groupId: project.groupId,
        }).lean<{ role: WorkspaceRole } | null>()
      : Promise.resolve(null),
  ]);

  if (!workspaceMembership && !groupMembership) {
    return {
      workspace: null,
      project: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Not a member of this workspace" },
        { status: 403 }
      ),
    };
  }

  const effectiveRole = workspaceMembership
    ? getEffectiveRole(workspaceMembership.role, groupMembership?.role)
    : groupMembership!.role;

  void cacheSetJson(
    cacheKey,
    { workspace, project, role: effectiveRole },
    10
  );

  return {
    workspace,
    project,
    role: effectiveRole,
    errorResponse: null,
  };
}

export async function recordActivity(input: {
  workspaceId: mongoose.Types.ObjectId | string;
  projectId?: mongoose.Types.ObjectId | string;
  actorId: mongoose.Types.ObjectId | string;
  action: string;
  targetType: IActivity["targetType"];
  targetId?: string;
  summary: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const queued = await enqueueBackgroundJob({
      name: "activity.record",
      data: {
        workspaceId: input.workspaceId.toString(),
        projectId: input.projectId?.toString(),
        actorId: input.actorId.toString(),
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        summary: input.summary,
        metadata: input.metadata,
      },
    });
    if (!queued) {
      await ActivityModel.create(input);
    }
  } catch (error) {
    log.warn({ err: error }, "Failed to record workspace activity");
  }
}
