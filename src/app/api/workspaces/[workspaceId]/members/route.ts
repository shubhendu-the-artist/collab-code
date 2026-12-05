import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { parsePaginationParams } from "@/lib/pagination";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { MembershipModel } from "@/models/membership.model";
import { GroupModel } from "@/models/group.model";
import { canManageMembers } from "@/lib/rbac";
import { ROLE_RANK } from "@/lib/constants";
import { z } from "zod";
import { WorkspaceRole } from "@/types/domain";
import type mongoose from "mongoose";

const updateMemberRoleSchema = z.object({
  role: z.enum(["owner", "admin", "developer", "viewer"]),
});

type LeanWorkspaceDoc = {
  _id: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  memberIds?: mongoose.Types.ObjectId[];
};

type LeanMembershipDoc = {
  role: string;
  userId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
};

interface WorkspaceMembershipContext {
  workspace: LeanWorkspaceDoc | null;
  membership: LeanMembershipDoc | null;
  errorResponse?: NextResponse;
}

async function getWorkspaceMembership(
  workspaceId: string,
  userId: string
): Promise<WorkspaceMembershipContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean<LeanWorkspaceDoc | null>();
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
      groupId: { $exists: false },
    }).lean<LeanMembershipDoc | null>();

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
  } catch {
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
  const { errorResponse: ctxError } =
    await getWorkspaceMembership(workspaceId, user.id);

  if (ctxError) return ctxError;

  const pagination = parsePaginationParams(request.url, 100, 200);

  try {
    await connectToDatabase();

      interface PopulatedUser {
        _id: mongoose.Types.ObjectId;
        name: string;
        email: string;
        avatarColor: string;
        lastActiveAt?: Date;
      }

      interface PopulatedMembership {
        _id: mongoose.Types.ObjectId;
        userId: PopulatedUser;
        role: string;
        joinedAt: Date;
      }

    const rows = await MembershipModel.find({
      workspaceId,
      groupId: { $exists: false },
    })
      .sort({ joinedAt: 1 })
      .skip(pagination.offset)
      .limit(pagination.limit + 1)
      .populate<PopulatedMembership>("userId", "name email avatarColor lastActiveAt")
      .lean<PopulatedMembership[]>();

    const hasMore = rows.length > pagination.limit;
    const members = hasMore ? rows.slice(0, pagination.limit) : rows;

      const formattedMembers = members.map((m) => ({
      id: m._id.toString(),
      userId: m.userId._id.toString(),
      name: m.userId.name,
      email: m.userId.email,
      avatarColor: m.userId.avatarColor,
      role: m.role,
      joinedAt: m.joinedAt.toISOString(),
      lastActiveAt: m.userId.lastActiveAt?.toISOString(),
    }));

    return NextResponse.json({
      members: formattedMembers,
      pagination: {
        offset: pagination.offset,
        limit: pagination.limit,
        hasMore,
        nextOffset: hasMore ? pagination.offset + pagination.limit : null,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch members" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId } = await params;
  const { workspace, membership, errorResponse: ctxError } =
    await getWorkspaceMembership(workspaceId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageMembers(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to manage members" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  const targetUserId = searchParams.get("userId");
  if (!targetUserId || !/^[a-f\d]{24}$/i.test(targetUserId)) {
    return NextResponse.json(
      { error: "userId query parameter required" },
      { status: 400 }
    );
  }

  const parsed = updateMemberRoleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  if (targetUserId === user.id && parsed.data.role !== "owner") {
    return NextResponse.json(
      { error: "Cannot change your own role from owner" },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const targetMembership = await MembershipModel.findOne({
      userId: targetUserId,
      workspaceId,
      groupId: { $exists: false },
    });

    if (!targetMembership) {
      return NextResponse.json(
        { error: "Member not found in workspace" },
        { status: 404 }
      );
    }

    if (targetMembership.role === "owner" && parsed.data.role !== "owner") {
      return NextResponse.json(
        { error: "Cannot demote workspace owner" },
        { status: 400 }
      );
    }

    if (parsed.data.role === "owner" && targetMembership.role !== "owner") {
      return NextResponse.json(
        { error: "Workspace ownership cannot be transferred through role editing" },
        { status: 400 }
      );
    }

    if (
      membership.role !== "owner" &&
      (ROLE_RANK[targetMembership.role as WorkspaceRole] >=
        ROLE_RANK[membership.role as WorkspaceRole] ||
        ROLE_RANK[parsed.data.role] >=
          ROLE_RANK[membership.role as WorkspaceRole])
    ) {
      return NextResponse.json(
        { error: "You cannot manage a member with an equal or higher role" },
        { status: 403 }
      );
    }

    targetMembership.role = parsed.data.role;
    await targetMembership.save();
    await MembershipModel.updateMany(
      {
        userId: targetUserId,
        workspaceId,
        groupId: { $exists: true },
      },
      { $set: { role: parsed.data.role } }
    );

    return NextResponse.json({
      member: {
        id: targetMembership._id.toString(),
        userId: targetMembership.userId.toString(),
        role: targetMembership.role,
        joinedAt: targetMembership.joinedAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to update member role" },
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
    await getWorkspaceMembership(workspaceId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageMembers(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to remove members" },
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

  if (targetUserId === user.id) {
    return NextResponse.json(
      { error: "Cannot remove yourself from workspace" },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const targetMembership = await MembershipModel.findOne({
      userId: targetUserId,
      workspaceId,
      groupId: { $exists: false },
    });

    if (!targetMembership) {
      return NextResponse.json(
        { error: "Member not found in workspace" },
        { status: 404 }
      );
    }

    if (targetMembership.role === "owner") {
      return NextResponse.json(
        { error: "Cannot remove workspace owner" },
        { status: 400 }
      );
    }

    if (
      membership.role !== "owner" &&
      ROLE_RANK[targetMembership.role as WorkspaceRole] >= ROLE_RANK[membership.role as WorkspaceRole]
    ) {
      return NextResponse.json(
        { error: "You cannot remove a member with an equal or higher role" },
        { status: 403 }
      );
    }

    await MembershipModel.deleteMany({ userId: targetUserId, workspaceId });
    await GroupModel.updateMany(
      { workspaceId },
      { $pull: { memberIds: targetUserId } }
    );
    await WorkspaceModel.findByIdAndUpdate(workspaceId, {
      $pull: { memberIds: targetUserId },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to remove member" },
      { status: 500 }
    );
  }
}