import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { canManageMembers } from "@/lib/rbac";
import { resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { InvitationModel } from "@/models/invitation.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectModel } from "@/models/project.model";
import { UserModel } from "@/models/user.model";

const createInvitationSchema = z.object({
  emailOrUsername: z.string().trim().min(3).max(254),
  role: z.enum(["admin", "editor", "viewer"]).default("editor"),
});

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;
  const { projectId } = await params;
  const access = await resolveProjectAccess(projectId, user.id);
  if (access.errorResponse) return access.errorResponse;
  if (!canManageMembers(access.role)) {
    return NextResponse.json({ error: "Insufficient permissions to manage invitations" }, { status: 403 });
  }

  try {
    await connectToDatabase();
    const invitations = await InvitationModel.find({
      projectIds: projectId,
      isRevoked: false,
      acceptedAt: { $exists: false },
    })
      .populate("invitedBy", "name email")
      .sort({ createdAt: -1 })
      .lean();
    return NextResponse.json({
      invitations: invitations.map((invitation) => ({
        id: invitation._id.toString(),
        email: invitation.email,
        role: invitation.role,
        token: invitation.token,
        expiresAt: invitation.expiresAt.toISOString(),
        invitedBy:
          invitation.invitedBy && typeof invitation.invitedBy === "object"
            ? {
                name: "name" in invitation.invitedBy ? invitation.invitedBy.name : "",
                email: "email" in invitation.invitedBy ? invitation.invitedBy.email : "",
              }
            : null,
      })),
    });
  } catch (error) {
    console.error("Failed to fetch project invitations:", error);
    return NextResponse.json({ error: "Failed to fetch project invitations" }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;
  const { projectId } = await params;
  const access = await resolveProjectAccess(projectId, user.id);
  if (access.errorResponse) return access.errorResponse;
  if (!canManageMembers(access.role)) {
    return NextResponse.json({ error: "Insufficient permissions to invite members" }, { status: 403 });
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
  if (parsed.data.role === "admin" && access.role !== "owner") {
    return NextResponse.json({ error: "Only the project owner can invite an Admin" }, { status: 403 });
  }

  try {
    await connectToDatabase();
    const target = await UserModel.findOne({
      $or: [
        { email: parsed.data.emailOrUsername.toLowerCase() },
        { username: parsed.data.emailOrUsername.toLowerCase() },
      ],
    })
      .select("_id email")
      .lean<{ _id: mongoose.Types.ObjectId; email: string } | null>();
    if (!target) {
      const emailValidation = z.string().email().safeParse(parsed.data.emailOrUsername);
      if (!emailValidation.success) {
        return NextResponse.json(
          { error: "No account matches that username; provide a valid email address instead" },
          { status: 404 }
        );
      }
    }
    const email = target?.email ?? parsed.data.emailOrUsername.toLowerCase();
    const project = await ProjectModel.findById(projectId).select("ownerId").lean();
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (target && project.ownerId.toString() === target._id.toString()) {
      return NextResponse.json({ error: "The project owner is already a member" }, { status: 409 });
    }
    if (
      target &&
      (await MembershipModel.exists({ projectId, userId: target._id }))
    ) {
      return NextResponse.json({ error: "This user is already a project member" }, { status: 409 });
    }
    const existing = await InvitationModel.exists({
      projectIds: projectId,
      email,
      isRevoked: false,
      acceptedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    });
    if (existing) {
      return NextResponse.json({ error: "An active invitation already exists for this user" }, { status: 409 });
    }
    const invitation = await InvitationModel.create({
      projectIds: [new mongoose.Types.ObjectId(projectId)],
      email,
      role: parsed.data.role,
      token: randomBytes(32).toString("base64url"),
      invitedBy: user.id,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    return NextResponse.json(
      {
        invitation: {
          id: invitation._id.toString(),
          email: invitation.email,
          role: invitation.role,
          token: invitation.token,
          expiresAt: invitation.expiresAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Failed to create project invitation:", error);
    return NextResponse.json({ error: "Failed to create project invitation" }, { status: 500 });
  }
}
