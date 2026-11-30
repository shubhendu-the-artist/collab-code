import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { GroupModel } from "@/models/group.model";
import { MembershipModel } from "@/models/membership.model";
import { canManageGroups } from "@/lib/rbac";
import { z } from "zod";
import { WorkspaceRole } from "@/types/domain";
import type mongoose from "mongoose";

const createGroupSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().max(300).optional(),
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

interface WorkspaceContext {
  workspace: LeanWorkspaceDoc | null;
  membership: LeanMembershipDoc | null;
  errorResponse?: NextResponse;
}

async function getWorkspaceContext(
  workspaceId: string,
  userId: string
): Promise<WorkspaceContext> {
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
    await getWorkspaceContext(workspaceId, user.id);

  if (ctxError) return ctxError;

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

        const groups = await GroupModel.find({ workspaceId })
          .populate<PopulatedGroup>("memberIds", "name email avatarColor")
          .lean<PopulatedGroup[]>();

    const formattedGroups = groups.map((g) => ({
      id: g._id.toString(),
      workspaceId: g.workspaceId.toString(),
      name: g.name,
      description: g.description,
      memberCount: g.memberIds?.length ?? 0,
      members: g.memberIds?.map((m) => ({
        id: m._id.toString(),
        name: m.name,
        email: m.email,
        avatarColor: m.avatarColor,
      })),
      createdAt: g.createdAt.toISOString(),
      updatedAt: g.updatedAt.toISOString(),
    }));

    return NextResponse.json({ groups: formattedGroups });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch groups" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId } = await params;
  const { membership, errorResponse: ctxError } =
    await getWorkspaceContext(workspaceId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageGroups(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to create groups" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createGroupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const existing = await GroupModel.findOne({
      workspaceId,
      name: parsed.data.name,
    });
    if (existing) {
      return NextResponse.json(
        { error: "Group with this name already exists" },
        { status: 409 }
      );
    }

    const group = await GroupModel.create({
      ...parsed.data,
      workspaceId,
      memberIds: [user.id],
    });
    try {
      await MembershipModel.create({
        userId: user.id,
        workspaceId,
        groupId: group._id,
        role: membership.role as WorkspaceRole,
      });
    } catch (error) {
      await GroupModel.findByIdAndDelete(group._id);
      throw error;
    }

    return NextResponse.json(
      {
        group: {
          id: group._id.toString(),
          workspaceId: group.workspaceId.toString(),
          name: group.name,
          description: group.description,
          memberCount: 1,
          members: [
            {
              id: user.id,
              name: user.name,
              email: user.email,
              avatarColor: user.avatarColor,
            },
          ],
          createdAt: group.createdAt.toISOString(),
          updatedAt: group.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      return NextResponse.json(
        { error: "Group with this name already exists" },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Failed to create group" },
      { status: 500 }
    );
  }
}