import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { InvitationModel } from "@/models/invitation.model";
import { MembershipModel } from "@/models/membership.model";
import { WorkspaceModel } from "@/models/workspace.model";
import type { WorkspaceRole } from "@/types/domain";

interface PopulatedInvitation {
  _id: string;
  workspaceId: { _id: string; name: string; slug: string } | null;
  groupId: { _id: string; name: string } | null;
  projectId: { _id: string; name: string; slug: string } | null;
  invitedBy: { _id: string; name: string; email: string } | null;
  scope: string;
  email: string;
  role: string;
  expiresAt: Date;
  acceptedAt?: Date;
  isRevoked: boolean;
}

interface InvitationRecord {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  email: string;
  role: WorkspaceRole;
  scope: string;
  expiresAt: Date;
  acceptedAt?: Date;
  isRevoked: boolean;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  try {
    await connectToDatabase();

    const invitation = await InvitationModel.findOne({ token })
      .populate("workspaceId", "name slug")
      .populate("groupId", "name")
      .populate("projectId", "name slug")
      .populate("invitedBy", "name email")
      .lean<PopulatedInvitation>();

    if (!invitation) {
      return NextResponse.json(
        { error: "Invitation not found" },
        { status: 404 }
      );
    }

    if (invitation.isRevoked) {
      return NextResponse.json(
        { error: "Invitation has been revoked" },
        { status: 410 }
      );
    }

    if (invitation.expiresAt < new Date()) {
      return NextResponse.json(
        { error: "Invitation has expired" },
        { status: 410 }
      );
    }

    if (invitation.acceptedAt) {
      return NextResponse.json(
        { error: "Invitation has already been accepted" },
        { status: 410 }
      );
    }

    return NextResponse.json({
      invitation: {
        id: invitation._id.toString(),
        workspace: invitation.workspaceId
          ? {
              id: invitation.workspaceId._id.toString(),
              name: invitation.workspaceId.name,
              slug: invitation.workspaceId.slug,
            }
          : null,
        group: invitation.groupId
          ? {
              id: invitation.groupId._id.toString(),
              name: invitation.groupId.name,
            }
          : null,
        project: invitation.projectId
          ? {
              id: invitation.projectId._id.toString(),
              name: invitation.projectId.name,
              slug: invitation.projectId.slug,
            }
          : null,
        scope: invitation.scope,
        email: invitation.email,
        role: invitation.role,
        invitedBy: invitation.invitedBy
          ? {
              id: invitation.invitedBy._id.toString(),
              name: invitation.invitedBy.name,
              email: invitation.invitedBy.email,
            }
          : null,
        expiresAt: invitation.expiresAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to validate invitation" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { token } = await params;

  try {
    await connectToDatabase();

    const invitation = await InvitationModel.findOne({ token }).lean<InvitationRecord>();

    if (!invitation) {
      return NextResponse.json(
        { error: "Invitation not found" },
        { status: 404 }
      );
    }

    if (invitation.isRevoked) {
      return NextResponse.json(
        { error: "Invitation has been revoked" },
        { status: 410 }
      );
    }

    if (invitation.expiresAt < new Date()) {
      return NextResponse.json(
        { error: "Invitation has expired" },
        { status: 410 }
      );
    }

    if (invitation.acceptedAt) {
      return NextResponse.json(
        { error: "Invitation has already been accepted" },
        { status: 410 }
      );
    }

    if (invitation.email !== user.email.toLowerCase()) {
      return NextResponse.json(
        { error: "This invitation is for a different email address" },
        { status: 403 }
      );
    }

    if (invitation.scope !== "workspace" || invitation.role === "owner") {
      return NextResponse.json(
        { error: "This invitation has an unsupported role or scope" },
        { status: 400 }
      );
    }

    const existingMembership = await MembershipModel.findOne({
      userId: user.id,
      workspaceId: invitation.workspaceId,
    }).lean();

    if (existingMembership) {
      return NextResponse.json(
        { error: "You are already a member of this workspace" },
        { status: 409 }
      );
    }

    const acceptedAt = new Date();
    const claimedInvitation = await InvitationModel.findOneAndUpdate(
      {
        _id: invitation._id,
        isRevoked: false,
        acceptedAt: { $exists: false },
        expiresAt: { $gt: acceptedAt },
      },
      { $set: { acceptedBy: user.id, acceptedAt } },
      { returnDocument: "after" }
    ).lean();
    if (!claimedInvitation) {
      return NextResponse.json(
        { error: "Invitation is no longer available" },
        { status: 410 }
      );
    }

    let membershipId: mongoose.Types.ObjectId | undefined;
    try {
      const membership = await MembershipModel.create({
        userId: user.id,
        workspaceId: invitation.workspaceId,
        role: invitation.role,
      });
      membershipId = membership._id;

      const workspace = await WorkspaceModel.findByIdAndUpdate(
        invitation.workspaceId,
        { $addToSet: { memberIds: new mongoose.Types.ObjectId(user.id) } },
        { returnDocument: "after" }
      );
      if (!workspace) {
        throw new Error("Invitation workspace no longer exists");
      }

      return NextResponse.json({
        membership: {
          id: membership._id.toString(),
          userId: membership.userId.toString(),
          workspaceId: membership.workspaceId.toString(),
          groupId: membership.groupId?.toString(),
          role: membership.role,
          joinedAt: membership.joinedAt.toISOString(),
        },
      });
    } catch (error) {
      if (membershipId) {
        await MembershipModel.findByIdAndDelete(membershipId);
        await WorkspaceModel.findByIdAndUpdate(invitation.workspaceId, {
          $pull: { memberIds: new mongoose.Types.ObjectId(user.id) },
        });
      }
      await InvitationModel.findOneAndUpdate(
        { _id: invitation._id, acceptedBy: user.id, acceptedAt },
        { $unset: { acceptedBy: 1, acceptedAt: 1 } }
      );
      throw error;
    }
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to accept invitation" },
      { status: 500 }
    );
  }
}