import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { decodeDateCursor, parsePaginationParams } from "@/lib/pagination";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { MembershipModel } from "@/models/membership.model";
import { InvitationModel } from "@/models/invitation.model";
import { UserModel } from "@/models/user.model";
import { canInviteMembers, canRevokeInvitations } from "@/lib/rbac";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { WorkspaceRole } from "@/types/domain";
import type mongoose from "mongoose";

const createInvitationSchema = z.object({
  email: z.string().trim().email().transform((email) => email.toLowerCase()),
  role: z.enum(["admin", "developer", "viewer"]).default("developer"),
  scope: z.literal("workspace").default("workspace"),
  expiresInDays: z.number().int().positive().max(30).default(7),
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

interface WorkspaceInvitationContext {
  workspace: LeanWorkspaceDoc | null;
  membership: LeanMembershipDoc | null;
  errorResponse?: NextResponse;
}

async function getWorkspaceInvitationContext(
  workspaceId: string,
  userId: string
): Promise<WorkspaceInvitationContext> {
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

function generateToken(): string {
  return randomBytes(32).toString("hex");
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId } = await params;
  const { membership, errorResponse: ctxError } =
    await getWorkspaceInvitationContext(workspaceId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canRevokeInvitations(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to view invitations" },
      { status: 403 }
    );
  }

  const pagination = parsePaginationParams(request.url, 50, 100);
  const cursorDate = decodeDateCursor(pagination.cursor);

  try {
    await connectToDatabase();

      interface PopulatedUser {
        _id: mongoose.Types.ObjectId;
        name: string;
        email: string;
      }

      interface PopulatedInvitation {
        _id: mongoose.Types.ObjectId;
        workspaceId: mongoose.Types.ObjectId;
        groupId?: mongoose.Types.ObjectId;
        projectId?: mongoose.Types.ObjectId;
        scope: string;
        email: string;
        role: string;
        token: string;
        invitedBy?: PopulatedUser;
        acceptedBy?: PopulatedUser;
        acceptedAt?: Date;
        expiresAt: Date;
        isRevoked: boolean;
        createdAt: Date;
      }

    const filter: Record<string, unknown> = { workspaceId };
    if (cursorDate) {
      filter.createdAt = { $lt: cursorDate };
    }

    const rows = await InvitationModel.find(filter)
      .populate<PopulatedInvitation>("invitedBy", "name email")
      .populate<PopulatedInvitation>("acceptedBy", "name email")
      .sort({ createdAt: -1 })
      .skip(cursorDate ? 0 : pagination.offset)
      .limit(pagination.limit + 1)
      .lean<PopulatedInvitation[]>();

    const hasMore = rows.length > pagination.limit;
    const invitations = hasMore ? rows.slice(0, pagination.limit) : rows;
    const nextCursor = hasMore
      ? invitations[invitations.length - 1]?.createdAt.toISOString() ?? null
      : null;

      const formattedInvitations = invitations.map((inv) => ({
      id: inv._id.toString(),
      workspaceId: inv.workspaceId.toString(),
      groupId: inv.groupId?.toString(),
      projectId: inv.projectId?.toString(),
      scope: inv.scope,
      email: inv.email,
      role: inv.role,
      token: inv.token,
      invitedBy: inv.invitedBy
        ? {
            id: inv.invitedBy._id.toString(),
            name: inv.invitedBy.name,
            email: inv.invitedBy.email,
          }
        : null,
      acceptedBy: inv.acceptedBy
        ? {
            id: inv.acceptedBy._id.toString(),
            name: inv.acceptedBy.name,
            email: inv.acceptedBy.email,
          }
        : null,
      acceptedAt: inv.acceptedAt?.toISOString(),
      expiresAt: inv.expiresAt.toISOString(),
      isRevoked: inv.isRevoked,
      createdAt: inv.createdAt.toISOString(),
    }));

    return NextResponse.json({
      invitations: formattedInvitations,
      pagination: {
        limit: pagination.limit,
        hasMore,
        nextCursor,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch invitations" },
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
    await getWorkspaceInvitationContext(workspaceId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canInviteMembers(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to create invitations" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createInvitationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  if (parsed.data.role === "admin" && membership.role !== "owner") {
    return NextResponse.json(
      { error: "Only the workspace owner can invite administrators" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    const existingUser = await UserModel.findOne({
      email: parsed.data.email,
    }).lean();

    if (existingUser) {
      const existingMembership = await MembershipModel.findOne({
        userId: existingUser._id,
        workspaceId,
      }).lean();

      if (existingMembership) {
        return NextResponse.json(
          { error: "User is already a member of this workspace" },
          { status: 409 }
        );
      }
    }

    const existingInvitation = await InvitationModel.findOne({
      workspaceId,
      email: parsed.data.email,
      isRevoked: false,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (existingInvitation) {
      return NextResponse.json(
        { error: "Active invitation already exists for this email" },
        { status: 409 }
      );
    }

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + parsed.data.expiresInDays);

    const invitation = await InvitationModel.create({
      workspaceId,
      scope: parsed.data.scope,
      email: parsed.data.email,
      role: parsed.data.role,
      token: generateToken(),
      invitedBy: user.id,
      expiresAt,
    });

    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") || new URL(request.url).origin;
    const inviteUrl = `${appUrl}/invite/${invitation.token}`;

    return NextResponse.json(
      {
        invitation: {
          id: invitation._id.toString(),
          workspaceId: invitation.workspaceId.toString(),
          scope: invitation.scope,
          email: invitation.email,
          role: invitation.role,
          token: invitation.token,
          inviteUrl,
          expiresAt: invitation.expiresAt.toISOString(),
          createdAt: invitation.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to create invitation" },
      { status: 500 }
    );
  }
}