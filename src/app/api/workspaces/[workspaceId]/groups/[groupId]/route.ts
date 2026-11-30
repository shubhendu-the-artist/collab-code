import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { GroupModel } from "@/models/group.model";
import { MembershipModel } from "@/models/membership.model";
import { canManageGroups, canAccessGroup } from "@/lib/rbac";
import { z } from "zod";
import { WorkspaceRole } from "@/types/domain";
import type mongoose from "mongoose";

const updateGroupSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().max(300).optional(),
});

type LeanWorkspaceDoc = {
  _id: mongoose.Types.ObjectId;
  name: string;
  slug: string;
};

type LeanGroupDoc = {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  name: string;
  description?: string;
  memberIds?: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
};

type LeanMembershipDoc = {
  role: string;
  userId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
};

interface GroupContext {
  workspace: LeanWorkspaceDoc | null;
  group: LeanGroupDoc | null;
  membership: LeanMembershipDoc | null;
  errorResponse?: NextResponse;
}

async function getGroupContext(
  workspaceId: string,
  groupId: string,
  userId: string
): Promise<GroupContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean<LeanWorkspaceDoc | null>();
    if (!workspace) {
      return {
        workspace: null,
        group: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Workspace not found" },
          { status: 404 }
        ),
      };
    }

    const group = await GroupModel.findById(groupId).lean<LeanGroupDoc | null>();
    if (!group || group.workspaceId.toString() !== workspaceId) {
      return {
        workspace,
        group: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Group not found" },
          { status: 404 }
        ),
      };
    }

    const membership = await MembershipModel.findOne({
      userId,
      workspaceId: workspace._id,
      groupId: { $exists: false },
    }).lean<LeanMembershipDoc | null>();

    if (!membership) {
      return {
        workspace,
        group,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Not a member of this workspace" },
          { status: 403 }
        ),
      };
    }

    return { workspace, group, membership };
  } catch {
    return {
      workspace: null,
      group: null,
      membership: null,
      errorResponse: NextResponse.json(
        { error: "Failed to fetch group" },
        { status: 500 }
      ),
    };
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; groupId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, groupId } = await params;
  const { membership, errorResponse: ctxError } =
    await getGroupContext(workspaceId, groupId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canAccessGroup(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to view group" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

      interface PopulatedMember {
        _id: mongoose.Types.ObjectId;
        name: string;
        email: string;
        avatarColor: string;
      }

      interface PopulatedGroup {
        _id: mongoose.Types.ObjectId;
        workspaceId: mongoose.Types.ObjectId;
        name: string;
        description?: string;
        memberIds?: PopulatedMember[];
        createdAt: Date;
        updatedAt: Date;
      }

    const populatedGroup = await GroupModel.findById(groupId)
        .populate<PopulatedGroup>("memberIds", "name email avatarColor")
        .lean<PopulatedGroup>();

    return NextResponse.json({
      group: {
        id: populatedGroup!._id.toString(),
        workspaceId: populatedGroup!.workspaceId.toString(),
        name: populatedGroup!.name,
        description: populatedGroup!.description,
        memberCount: populatedGroup!.memberIds?.length ?? 0,
        members: populatedGroup!.memberIds?.map((m) => ({
          id: m._id.toString(),
          name: m.name,
          email: m.email,
          avatarColor: m.avatarColor,
        })),
        createdAt: populatedGroup!.createdAt.toISOString(),
        updatedAt: populatedGroup!.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch group" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; groupId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, groupId } = await params;
  const { membership, errorResponse: ctxError } =
    await getGroupContext(workspaceId, groupId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageGroups(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to update group" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = updateGroupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

      interface PopulatedMember {
        _id: mongoose.Types.ObjectId;
        name: string;
        email: string;
        avatarColor: string;
      }

      interface PopulatedGroup {
        _id: mongoose.Types.ObjectId;
        workspaceId: mongoose.Types.ObjectId;
        name: string;
        description?: string;
        memberIds?: PopulatedMember[];
        createdAt: Date;
        updatedAt: Date;
      }

    const updated = await GroupModel.findByIdAndUpdate(
      groupId,
      { $set: parsed.data },
      { new: true, runValidators: true }
    )
        .populate<PopulatedGroup>("memberIds", "name email avatarColor")
        .lean<PopulatedGroup>();

    return NextResponse.json({
      group: {
        id: updated!._id.toString(),
        workspaceId: updated!.workspaceId.toString(),
        name: updated!.name,
        description: updated!.description,
        memberCount: updated!.memberIds?.length ?? 0,
        members: updated!.memberIds?.map((m) => ({
          id: m._id.toString(),
          name: m.name,
          email: m.email,
          avatarColor: m.avatarColor,
        })),
        createdAt: updated!.createdAt.toISOString(),
        updatedAt: updated!.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to update group" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; groupId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, groupId } = await params;
  const { membership, errorResponse: ctxError } =
    await getGroupContext(workspaceId, groupId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageGroups(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to delete group" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    await GroupModel.findByIdAndDelete(groupId);
    await MembershipModel.deleteMany({ workspaceId, groupId });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to delete group" },
      { status: 500 }
    );
  }
}