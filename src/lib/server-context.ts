import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { getServiceLogger } from "@/lib/logger";
import { enqueueBackgroundJob } from "@/lib/queue";
import { cacheGetJson, cacheSetJson } from "@/lib/redis";
import { ActivityModel, type IActivity } from "@/models/activity.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectModel, type IProject } from "@/models/project.model";
import type { ProjectRole } from "@/types/domain";

const log = getServiceLogger("server-context");

export type LeanProject = {
  _id: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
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

export type ProjectAccessResult =
  | {
      project: LeanProject;
      role: ProjectRole;
      errorResponse: null;
    }
  | {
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

export async function resolveProjectRole(
  projectId: string,
  userId: string
): Promise<ProjectRole | null> {
  if (!isValidObjectId(projectId) || !isValidObjectId(userId)) return null;
  await connectToDatabase();
  const project = await ProjectModel.findById(projectId)
    .select("ownerId")
    .lean<{ ownerId: mongoose.Types.ObjectId } | null>();
  if (!project) return null;
  if (project.ownerId.toString() === userId) return "owner";
  const membership = await MembershipModel.findOne({
    userId,
    projectId,
  }).lean<{ role: ProjectRole } | null>();
  return membership?.role ?? null;
}

export async function resolveProjectAccess(
  projectId: string,
  userId: string
): Promise<ProjectAccessResult> {
  if (!isValidObjectId(projectId) || !isValidObjectId(userId)) {
    return {
      project: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Project not found" },
        { status: 404 }
      ),
    };
  }

  const cacheKey = `access:project:${projectId}:${userId}`;
  const cachedAccess = await cacheGetJson<{
    project: LeanProject;
    role: ProjectRole;
  }>(cacheKey);
  if (cachedAccess) {
    return {
      project: {
        ...cachedAccess.project,
        _id: new mongoose.Types.ObjectId(cachedAccess.project._id),
        ownerId: new mongoose.Types.ObjectId(cachedAccess.project.ownerId),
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
  const project = await ProjectModel.findById(projectId).lean<LeanProject | null>();
  if (!project) {
    return {
      project: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "Project not found" },
        { status: 404 }
      ),
    };
  }

  const role =
    project.ownerId.toString() === userId
      ? "owner"
      : (
          await MembershipModel.findOne({
            userId,
            projectId: project._id,
          }).lean<{ role: ProjectRole } | null>()
        )?.role;
  if (!role) {
    return {
      project: null,
      role: null,
      errorResponse: NextResponse.json(
        { error: "You are not a member of this project" },
        { status: 403 }
      ),
    };
  }

  void cacheSetJson(cacheKey, { project, role }, 10);
  return { project, role, errorResponse: null };
}

export async function recordActivity(input: {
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
    log.warn({ err: error }, "Failed to record project activity");
  }
}
