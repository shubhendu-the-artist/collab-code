import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { GroupModel } from "@/models/group.model";
import { MembershipModel } from "@/models/membership.model";
import { UserModel } from "@/models/user.model";
import { z } from "zod";
import { canManageGroupMembers, canAccessGroup } from "@/lib/rbac";
import { WorkspaceRole } from "@/types/domain";

const groupMemberSchema = z.object({
  userId: z.string().regex(/^[a-f\d]{24}$/i),
});

type LeanWorkspaceDoc = {
  _id: mongoose.Types.ObjectId;
  name: string;
  slug: string;
};

type LeanGroupDoc = {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  memberIds: mongoose.Types.ObjectId[];
};

type LeanMembershipDoc = {
  role: string;
  userId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
};

interface GroupMemberContext {
  workspace: LeanWorkspaceDoc | null;
  group: LeanGroupDoc | null;
  membership: LeanMembershipDoc | null;
  errorResponse?: NextResponse;
}

async function getGroupMemberContext(
  workspaceId: string,
  groupId: string,
  userId: string
): Promise<GroupMemberContext> {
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
    await getGroupMemberContext(workspaceId, groupId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canAccessGroup(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to view group members" },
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
        lastActiveAt?: Date;
      }

      interface PopulatedGroup {
        memberIds?: PopulatedMember[];
      }

    const populatedGroup = await GroupModel.findById(groupId)
        .populate<PopulatedGroup>("memberIds", "name email avatarColor lastActiveAt")
        .lean<PopulatedGroup>();

      const members = populatedGroup?.memberIds?.map((m) => ({
      id: m._id.toString(),
      name: m.name,
      email: m.email,
      avatarColor: m.avatarColor,
      lastActiveAt: m.lastActiveAt?.toISOString(),
    })) ?? [];

    return NextResponse.json({ members });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch group members" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; groupId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, groupId } = await params;
  const { membership, errorResponse: ctxError } =
    await getGroupMemberContext(workspaceId, groupId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageGroupMembers(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to add group members" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = groupMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }
  const { userId } = parsed.data;

  try {
    await connectToDatabase();

    const targetUser = await UserModel.findById(userId).select(
      "name email avatarColor"
    );
    if (!targetUser) {
      return NextResponse.json(
        { error: "User not found" },
        { status: 404 }
      );
    }

    const workspaceMembership = await MembershipModel.findOne({
      userId,
      workspaceId,
      groupId: { $exists: false },
    }).lean();
    if (!workspaceMembership) {
      return NextResponse.json(
        { error: "User must be a workspace member before joining a group" },
        { status: 400 }
      );
    }

    const groupDoc = await GroupModel.findById(groupId);
    if (!groupDoc) {
      return NextResponse.json(
        { error: "Group not found" },
        { status: 404 }
      );
    }

    if (groupDoc.memberIds.some((id) => id.toString() === userId)) {
      return NextResponse.json(
        { error: "User is already a member of this group" },
        { status: 409 }
      );
    }

    const existingGroupMembership = await MembershipModel.findOne({
      userId,
      workspaceId,
      groupId,
    }).lean();
    if (existingGroupMembership) {
      return NextResponse.json(
        { error: "User is already a member of this group" },
        { status: 409 }
      );
    }

    const groupMembership = await MembershipModel.create({
      userId,
      workspaceId,
      groupId,
      role: workspaceMembership.role,
    });
    try {
      groupDoc.memberIds.push(new mongoose.Types.ObjectId(userId));
      await groupDoc.save();
    } catch (error) {
      await MembershipModel.findByIdAndDelete(groupMembership._id);
      throw error;
    }

    return NextResponse.json(
      {
        member: {
          id: targetUser._id.toString(),
          name: targetUser.name,
          email: targetUser.email,
          avatarColor: targetUser.avatarColor,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to add group member" },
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
    await getGroupMemberContext(workspaceId, groupId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageGroupMembers(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to remove group members" },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const targetUserId = searchParams.get("userId");
  if (!targetUserId || !/^[a-f\d]{24}$/i.test(targetUserId)) {
    return NextResponse.json(
      { error: "userId query parameter required" },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const groupDoc = await GroupModel.findById(groupId);
    if (!groupDoc) {
      return NextResponse.json(
        { error: "Group not found" },
        { status: 404 }
      );
    }

    const memberIndex = groupDoc.memberIds.findIndex(
      (id) => id.toString() === targetUserId
    );
    if (memberIndex === -1) {
      return NextResponse.json(
        { error: "User is not a member of this group" },
        { status: 404 }
      );
    }

    groupDoc.memberIds.splice(memberIndex, 1);
    await groupDoc.save();
    await MembershipModel.deleteOne({
      userId: targetUserId,
      workspaceId,
      groupId,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to remove group member" },
      { status: 500 }
    );
  }
}