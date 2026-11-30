import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { MembershipModel } from "@/models/membership.model";
import { InvitationModel } from "@/models/invitation.model";
import { canRevokeInvitations } from "@/lib/rbac";
import { WorkspaceRole } from "@/types/domain";
import type mongoose from "mongoose";

type LeanWorkspaceDoc = {
  _id: mongoose.Types.ObjectId;
  name: string;
  slug: string;
};

type LeanMembershipDoc = {
  role: string;
  userId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
};

type LeanInvitationDoc = {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  acceptedAt?: Date;
};

interface InvitationContext {
  workspace: LeanWorkspaceDoc | null;
  membership: LeanMembershipDoc | null;
  invitation: LeanInvitationDoc | null;
  errorResponse?: NextResponse;
}

async function getInvitationContext(
  workspaceId: string,
  invitationId: string,
  userId: string
): Promise<InvitationContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean<LeanWorkspaceDoc | null>();
    if (!workspace) {
      return {
        workspace: null,
        membership: null,
        invitation: null,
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
        invitation: null,
        errorResponse: NextResponse.json(
          { error: "Not a member of this workspace" },
          { status: 403 }
        ),
      };
    }

    const invitation = await InvitationModel.findById(invitationId).lean<LeanInvitationDoc | null>();
    if (!invitation || invitation.workspaceId.toString() !== workspaceId) {
      return {
        workspace,
        membership,
        invitation: null,
        errorResponse: NextResponse.json(
          { error: "Invitation not found" },
          { status: 404 }
        ),
      };
    }

    return { workspace, membership, invitation };
  } catch {
    return {
      workspace: null,
      membership: null,
      invitation: null,
      errorResponse: NextResponse.json(
        { error: "Failed to fetch invitation" },
        { status: 500 }
      ),
    };
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; invitationId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, invitationId } = await params;
  const { membership, invitation, errorResponse: ctxError } =
    await getInvitationContext(workspaceId, invitationId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canRevokeInvitations(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to revoke invitations" },
      { status: 403 }
    );
  }

    if (!invitation || invitation.acceptedAt) {
    return NextResponse.json(
      { error: "Cannot revoke accepted invitation" },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    await InvitationModel.findByIdAndUpdate(invitationId, {
      $set: { isRevoked: true },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to revoke invitation" },
      { status: 500 }
    );
  }
}