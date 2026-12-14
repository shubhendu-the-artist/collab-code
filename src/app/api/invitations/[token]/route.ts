import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/db";
import { cacheDelete } from "@/lib/redis";
import { requireApiUser } from "@/lib/session";
import { InvitationModel } from "@/models/invitation.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectModel } from "@/models/project.model";
import type { ProjectRole } from "@/types/domain";

interface InvitationRecord {
  _id: mongoose.Types.ObjectId;
  projectIds: mongoose.Types.ObjectId[];
  email: string;
  role: ProjectRole;
  expiresAt: Date;
  acceptedAt?: Date;
  isRevoked: boolean;
}

function invitationError(
  invitation: Pick<InvitationRecord, "isRevoked" | "expiresAt" | "acceptedAt">
) {
  if (!invitation) return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
  if (invitation.isRevoked) return NextResponse.json({ error: "Invitation has been revoked" }, { status: 410 });
  if (invitation.expiresAt < new Date()) return NextResponse.json({ error: "Invitation has expired" }, { status: 410 });
  if (invitation.acceptedAt) return NextResponse.json({ error: "Invitation has already been accepted" }, { status: 410 });
  return null;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  try {
    await connectToDatabase();
    const invitation = await InvitationModel.findOne({ token })
      .populate("projectIds", "name slug")
      .populate("invitedBy", "name email")
      .lean<{
        _id: mongoose.Types.ObjectId;
        projectIds: Array<{ _id: mongoose.Types.ObjectId; name: string; slug: string }>;
        email: string;
        role: ProjectRole;
        expiresAt: Date;
        acceptedAt?: Date;
        isRevoked: boolean;
        invitedBy?: { name: string; email: string } | null;
      } | null>();
    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
    }
    const error = invitationError(invitation);
    if (error) return error;
    return NextResponse.json({
      invitation: {
        id: invitation._id.toString(),
        projects: invitation.projectIds.map((project) => ({
          id: project._id.toString(),
          name: project.name,
          slug: project.slug,
        })),
        email: invitation.email,
        role: invitation.role,
        invitedBy: invitation.invitedBy
          ? {
              name: invitation.invitedBy.name,
              email: invitation.invitedBy.email,
            }
          : null,
        expiresAt: invitation.expiresAt.toISOString(),
      },
    });
  } catch (error) {
    console.error("Failed to validate project invitation:", error);
    return NextResponse.json({ error: "Failed to validate invitation" }, { status: 500 });
  }
}

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;
  const { token } = await params;
  const createdMemberships: mongoose.Types.ObjectId[] = [];

  try {
    await connectToDatabase();
    const invitation = await InvitationModel.findOne({ token }).lean<InvitationRecord | null>();
    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
    }
    const error = invitationError(invitation);
    if (error) return error;
    if (invitation.email !== user.email.toLowerCase()) {
      return NextResponse.json({ error: "This invitation is for a different email address" }, { status: 403 });
    }

    const projects = await ProjectModel.find({ _id: { $in: invitation.projectIds } })
      .select("_id ownerId")
      .lean<Array<{ _id: mongoose.Types.ObjectId; ownerId: mongoose.Types.ObjectId }>>();
    const eligibleProjects = projects.filter(
      (project) => project.ownerId.toString() !== user.id
    );
    if (eligibleProjects.length === 0) {
      return NextResponse.json({ error: "Invitation projects are no longer available" }, { status: 404 });
    }
    const existingMemberships = await MembershipModel.find({
      userId: user.id,
      projectId: { $in: eligibleProjects.map((project) => project._id) },
    })
      .select("projectId")
      .lean<Array<{ projectId: mongoose.Types.ObjectId }>>();
    const existingIds = new Set(existingMemberships.map((member) => member.projectId.toString()));
    const newProjects = eligibleProjects.filter(
      (project) => !existingIds.has(project._id.toString())
    );
    if (newProjects.length === 0) {
      return NextResponse.json({ error: "You are already a member of these projects" }, { status: 409 });
    }

    const acceptedAt = new Date();
    const claimed = await InvitationModel.findOneAndUpdate(
      {
        _id: invitation._id,
        isRevoked: false,
        acceptedAt: { $exists: false },
        expiresAt: { $gt: acceptedAt },
      },
      { $set: { acceptedBy: user.id, acceptedAt } },
      { returnDocument: "after" }
    ).lean();
    if (!claimed) {
      return NextResponse.json({ error: "Invitation is no longer available" }, { status: 410 });
    }

    for (const project of newProjects) {
      const membership = await MembershipModel.create({
        userId: user.id,
        projectId: project._id,
        role: invitation.role,
      });
      createdMemberships.push(membership._id);
      await cacheDelete(`access:project:${project._id.toString()}:${user.id}`);
    }

    return NextResponse.json({
      memberships: newProjects.map((project) => ({
        projectId: project._id.toString(),
        userId: user.id,
        role: invitation.role,
      })),
    });
  } catch (error) {
    if (createdMemberships.length > 0) {
      await MembershipModel.deleteMany({ _id: { $in: createdMemberships } });
    }
    await InvitationModel.updateOne(
      { token, acceptedBy: user.id },
      { $unset: { acceptedBy: 1, acceptedAt: 1 } }
    );
    console.error("Failed to accept project invitation:", error);
    return NextResponse.json({ error: "Failed to accept invitation" }, { status: 500 });
  }
}
