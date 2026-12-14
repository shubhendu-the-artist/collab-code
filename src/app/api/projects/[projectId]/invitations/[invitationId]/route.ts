import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/db";
import { canManageMembers } from "@/lib/rbac";
import { resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { InvitationModel } from "@/models/invitation.model";

export async function DELETE(
  _request: Request,
  {
    params,
  }: { params: Promise<{ projectId: string; invitationId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;
  const { projectId, invitationId } = await params;
  const access = await resolveProjectAccess(projectId, user.id);
  if (access.errorResponse) return access.errorResponse;
  if (!canManageMembers(access.role)) {
    return NextResponse.json({ error: "Insufficient permissions to revoke invitations" }, { status: 403 });
  }
  if (!mongoose.Types.ObjectId.isValid(invitationId)) {
    return NextResponse.json({ error: "Invalid invitation ID" }, { status: 400 });
  }

  try {
    await connectToDatabase();
    const invitation = await InvitationModel.findOne({
      _id: invitationId,
      projectIds: projectId,
      acceptedAt: { $exists: false },
      isRevoked: false,
    });
    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
    }

    const remainingProjectIds = invitation.projectIds.filter(
      (id) => id.toString() !== projectId
    );
    if (remainingProjectIds.length === 0) {
      await InvitationModel.deleteOne({ _id: invitation._id });
    } else {
      invitation.projectIds = remainingProjectIds;
      await invitation.save();
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to revoke project invitation:", error);
    return NextResponse.json({ error: "Failed to revoke invitation" }, { status: 500 });
  }
}
