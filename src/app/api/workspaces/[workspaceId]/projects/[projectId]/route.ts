import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import {
  canDeleteProject,
  canManageProjectSettings,
  canReadProject,
} from "@/lib/rbac";
import { recordActivity, resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { AIConversationModel } from "@/models/ai-conversation.model";
import { MessageModel } from "@/models/message.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { ProjectModel } from "@/models/project.model";
import { YjsDocumentModel } from "@/models/yjs-document.model";
import type { ProjectRuntimeConfig, ProjectTemplateId } from "@/types/domain";

const updateProjectSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().max(500).optional(),
  runtimeConfig: z
    .object({
      devCommand: z.string().max(120).optional(),
      installCommand: z.string().max(120).optional(),
      testCommand: z.string().max(120).optional(),
      defaultPort: z.number().int().min(0).max(65535).optional(),
      previewPath: z.string().max(200).optional(),
    })
    .optional(),
  settings: z
    .object({
      isPublic: z.boolean().optional(),
      defaultBranch: z.string().optional(),
      enableAiAssistant: z.boolean().optional(),
      enableRealtimeCollab: z.boolean().optional(),
    })
    .optional(),
});

interface PopulatedProjectRecord {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  groupId?: { _id: mongoose.Types.ObjectId; name: string } | null;
  name: string;
  slug: string;
  description?: string;
  template?: ProjectTemplateId;
  languageVariant?: "js" | "ts";
  framework?: "static" | "react" | "vue" | "nextjs" | "express";
  isEmpty?: boolean;
  aiGenerated?: boolean;
  runtimeConfig?: ProjectRuntimeConfig;
  settings: Record<string, unknown>;
  rootFolderId?: mongoose.Types.ObjectId;
  updatedAt: Date;
}

function serializeProject(project: PopulatedProjectRecord) {
  return {
    id: project._id.toString(),
    workspaceId: project.workspaceId.toString(),
    groupId: project.groupId?._id?.toString(),
    groupName: project.groupId?.name,
    name: project.name,
    slug: project.slug,
    description: project.description,
    template: project.template ?? "static-html",
    languageVariant: project.languageVariant ?? "js",
    framework: project.framework ?? "static",
    isEmpty: Boolean(project.isEmpty),
    aiGenerated: Boolean(project.aiGenerated),
    runtimeConfig: project.runtimeConfig,
    settings: project.settings,
    rootFolderId: project.rootFolderId?.toString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canReadProject(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to view project" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();
    const populatedProject = await ProjectModel.findById(projectId)
      .populate("groupId", "name")
      .lean<PopulatedProjectRecord | null>();

    if (!populatedProject) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    return NextResponse.json({
      project: serializeProject(populatedProject),
      role: access.role,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to fetch project" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canManageProjectSettings(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to update project" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = updateProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();
    const updated = await ProjectModel.findByIdAndUpdate(
      projectId,
      { $set: parsed.data },
      { new: true, runValidators: true }
    )
      .populate("groupId", "name")
      .lean<PopulatedProjectRecord | null>();

    if (!updated) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    return NextResponse.json({ project: serializeProject(updated) });
  } catch {
    return NextResponse.json(
      { error: "Failed to update project" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canDeleteProject(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to delete project" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    await Promise.all([
      ProjectModel.findByIdAndDelete(projectId),
      ProjectFileModel.deleteMany({ projectId }),
      YjsDocumentModel.deleteMany({ projectId }),
      MessageModel.deleteMany({ projectId }),
      AIConversationModel.deleteMany({ projectId }),
    ]);

    await recordActivity({
      workspaceId,
      actorId: user.id,
      action: "project.deleted",
      targetType: "project",
      targetId: projectId,
      summary: `Deleted project "${access.project.name}"`,
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Failed to delete project" },
      { status: 500 }
    );
  }
}
