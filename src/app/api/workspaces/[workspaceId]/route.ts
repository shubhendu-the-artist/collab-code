import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectModel } from "@/models/project.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { GroupModel } from "@/models/group.model";
import { InvitationModel } from "@/models/invitation.model";
import { canManageWorkspace } from "@/lib/rbac";
import { z } from "zod";

const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().max(500).optional(),
  settings: z
    .object({
      allowPublicProjects: z.boolean().optional(),
      defaultProjectRole: z
        .enum(["owner", "admin", "developer", "viewer"])
        .optional(),
      requireApprovalForInvites: z.boolean().optional(),
    })
    .optional(),
});

interface WorkspaceContext {
  workspace: { _id: any; name: string; slug: string; description?: string; settings: Record<string, unknown>; memberIds?: any[]; updatedAt: Date } | null;
  membership: { role: string; userId: any; workspaceId: any } | null;
  errorResponse?: NextResponse;
}

async function getWorkspaceContext(
  workspaceId: string,
  userId: string
): Promise<WorkspaceContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean<{ _id: any; name: string; slug: string; description?: string; settings: Record<string, unknown>; memberIds?: any[]; updatedAt: Date } | null>();
    if (!workspace) {
      return {
        workspace: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Workspace not found" },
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
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Not a member of this workspace" },
          { status: 403 }
        ),
      };
    }

    return { workspace, membership };
  } catch (error) {
    return {
      workspace: null,
      membership: null,
      errorResponse: NextResponse.json(
        { error: "Failed to fetch workspace" },
        { status: 500 }
      ),
    };
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId } = await params;
  const { workspace, membership, errorResponse: ctxError } =
    await getWorkspaceContext(workspaceId, user.id);

  if (ctxError) return ctxError;

    // workspace and membership are guaranteed non-null after ctxError check
    const ws = workspace!;
    const ms = membership!;

  const projectCount = await ProjectModel.countDocuments({
      workspaceId: ws._id,
  });

  return NextResponse.json({
    workspace: {
        id: ws._id.toString(),
        name: ws.name,
        slug: ws.slug,
        description: ws.description,
        settings: ws.settings,
        role: ms.role,
        memberCount: ws.memberIds?.length ?? 0,
      projectCount,
        updatedAt: ws.updatedAt.toISOString(),
    },
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId } = await params;
  const { workspace, membership, errorResponse: ctxError } =
    await getWorkspaceContext(workspaceId, user.id);

  if (ctxError) return ctxError;

  // workspace and membership are guaranteed non-null after ctxError check
  const ws = workspace!;
  const ms = membership!;

  if (!canManageWorkspace(ms.role as "owner" | "admin" | "developer" | "viewer")) {
    return NextResponse.json(
      { error: "Insufficient permissions to update workspace" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = updateWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const projectCount = await ProjectModel.countDocuments({
      workspaceId: ws._id,
    });
    const updated = await WorkspaceModel.findByIdAndUpdate(
      workspaceId,
      { $set: parsed.data },
      { new: true, runValidators: true }
    ).lean<{ _id: any; name: string; slug: string; description?: string; settings: Record<string, unknown>; memberIds?: any[]; updatedAt: Date } | null>();

    return NextResponse.json({
      workspace: {
        id: updated!._id.toString(),
        name: updated!.name,
        slug: updated!.slug,
        description: updated!.description,
        settings: updated!.settings,
        role: ms.role,
        memberCount: updated!.memberIds?.length ?? 0,
        projectCount,
        updatedAt: updated!.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to update workspace" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId } = await params;
  const { workspace, membership, errorResponse: ctxError } =
    await getWorkspaceContext(workspaceId, user.id);

  if (ctxError) return ctxError;

  // workspace and membership are guaranteed non-null after ctxError check
  const ms = membership!;

  if (ms.role !== "owner") {
    return NextResponse.json(
      { error: "Only workspace owner can delete workspace" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    await Promise.all([
      GroupModel.deleteMany({ workspaceId }),
      ProjectFileModel.deleteMany({
        projectId: {
          $in: await ProjectModel.find({ workspaceId }).distinct("_id"),
        },
      }),
      ProjectModel.deleteMany({ workspaceId }),
      InvitationModel.deleteMany({ workspaceId }),
      MembershipModel.deleteMany({ workspaceId }),
    ]);
    await WorkspaceModel.findByIdAndDelete(workspaceId);

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to delete workspace" },
      { status: 500 }
    );
  }
}