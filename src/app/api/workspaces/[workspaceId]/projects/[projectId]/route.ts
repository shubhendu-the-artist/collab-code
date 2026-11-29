import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { ProjectModel } from "@/models/project.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { canReadProject, canManageProjectSettings, canDeleteProject } from "@/lib/rbac";
import { z } from "zod";

const updateProjectSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().max(500).optional(),
  primaryLanguage: z.string().max(30).optional(),
  settings: z
    .object({
      isPublic: z.boolean().optional(),
      defaultBranch: z.string().optional(),
      enableAiAssistant: z.boolean().optional(),
      enableRealtimeCollab: z.boolean().optional(),
    })
    .optional(),
});

interface ProjectContext {
  workspace: { _id: any; name: string; slug: string } | null;
  project: { _id: any; workspaceId: any; groupId?: any; name: string; slug: string; description?: string; primaryLanguage?: string; settings: Record<string, unknown>; rootFolderId?: any; updatedAt: Date } | null;
  membership: { role: string; userId: any; workspaceId: any } | null;
  errorResponse?: NextResponse;
}

async function getProjectContext(
  workspaceId: string,
  projectId: string,
  userId: string
): Promise<ProjectContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean<{ _id: any; name: string; slug: string } | null>();
    if (!workspace) {
      return {
        workspace: null,
        project: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Workspace not found" },
          { status: 404 }
        ),
      };
    }

    const project = await ProjectModel.findById(projectId).lean<{ _id: any; workspaceId: any; groupId?: any; name: string; slug: string; description?: string; primaryLanguage?: string; settings: Record<string, unknown>; rootFolderId?: any; updatedAt: Date } | null>();
    if (!project || project.workspaceId.toString() !== workspaceId) {
      return {
        workspace,
        project: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Project not found" },
          { status: 404 }
        ),
      };
    }

    const membership = await MembershipModel.findOne({
      userId,
      workspaceId: workspace._id,
    }).lean<{ role: string; userId: any; workspaceId: any } | null>();

    if (!membership) {
      return {
        workspace,
        project,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Not a member of this workspace" },
          { status: 403 }
        ),
      };
    }

    return { workspace, project, membership };
  } catch (error) {
    return {
      workspace: null,
      project: null,
      membership: null,
      errorResponse: NextResponse.json(
        { error: "Failed to fetch project" },
        { status: 500 }
      ),
    };
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const { workspace, project, membership, errorResponse: ctxError } =
    await getProjectContext(workspaceId, projectId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canReadProject(membership.role as "owner" | "admin" | "developer" | "viewer")) {
    return NextResponse.json(
      { error: "Insufficient permissions to view project" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    const populatedProject = await ProjectModel.findById(projectId)
      .populate("groupId", "name")
        .lean<{ _id: any; workspaceId: any; groupId: { _id: any; name: string } | any; name: string; slug: string; description?: string; primaryLanguage?: string; settings: Record<string, unknown>; rootFolderId?: any; updatedAt: Date } | null>();

    return NextResponse.json({
      project: {
        id: populatedProject!._id.toString(),
        workspaceId: populatedProject!.workspaceId.toString(),
        groupId: populatedProject!.groupId?._id?.toString(),
        groupName: populatedProject!.groupId?.name,
        name: populatedProject!.name,
        slug: populatedProject!.slug,
        description: populatedProject!.description,
        primaryLanguage: populatedProject!.primaryLanguage,
        settings: populatedProject!.settings,
        rootFolderId: populatedProject!.rootFolderId?.toString(),
        updatedAt: populatedProject!.updatedAt.toISOString(),
      },
    });
  } catch (error) {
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
  const { workspace, project, membership, errorResponse: ctxError } =
    await getProjectContext(workspaceId, projectId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageProjectSettings(membership.role as "owner" | "admin" | "developer" | "viewer")) {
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
        .lean<{ _id: any; workspaceId: any; groupId: { _id: any; name: string } | any; name: string; slug: string; description?: string; primaryLanguage?: string; settings: Record<string, unknown>; rootFolderId?: any; updatedAt: Date } | null>();

    return NextResponse.json({
      project: {
        id: updated!._id.toString(),
        workspaceId: updated!.workspaceId.toString(),
        groupId: updated!.groupId?._id?.toString(),
        groupName: updated!.groupId?.name,
        name: updated!.name,
        slug: updated!.slug,
        description: updated!.description,
        primaryLanguage: updated!.primaryLanguage,
        settings: updated!.settings,
        rootFolderId: updated!.rootFolderId?.toString(),
        updatedAt: updated!.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to update project" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const { workspace, project, membership, errorResponse: ctxError } =
    await getProjectContext(workspaceId, projectId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canDeleteProject(membership.role as "owner" | "admin" | "developer" | "viewer")) {
    return NextResponse.json(
      { error: "Insufficient permissions to delete project" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    await ProjectModel.findByIdAndDelete(projectId);
    await ProjectFileModel.deleteMany({ projectId });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to delete project" },
      { status: 500 }
    );
  }
}