import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { canManageMembers, canReadProject } from "@/lib/rbac";
import { cacheDelete } from "@/lib/redis";
import { recordActivity, resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { MembershipModel } from "@/models/membership.model";
import { ProjectModel } from "@/models/project.model";
import type { ProjectRole } from "@/types/domain";

const updateMemberSchema = z.object({
  userId: z.string().regex(/^[a-f\d]{24}$/i),
  role: z.enum(["admin", "editor", "viewer"]),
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
  if (!canReadProject(access.role)) {
    return NextResponse.json({ error: "Project access denied" }, { status: 403 });
  }

  try {
    await connectToDatabase();
    const memberships = await MembershipModel.find({ projectId })
      .populate("userId", "name username email avatarColor")
      .sort({ joinedAt: 1 })
      .lean<
        Array<{
          _id: mongoose.Types.ObjectId;
          userId:
            | {
                _id: mongoose.Types.ObjectId;
                name: string;
                username: string;
                email: string;
                avatarColor: string;
              }
            | mongoose.Types.ObjectId;
          role: ProjectRole;
          joinedAt: Date;
        }>
      >();
    const members = memberships
      .filter((member) => typeof member.userId === "object" && "name" in member.userId)
      .map((member) => {
        const memberUser = member.userId as {
          _id: mongoose.Types.ObjectId;
          name: string;
          username: string;
          email: string;
          avatarColor: string;
        };
        return {
          id: memberUser._id.toString(),
          name: memberUser.name,
          username: memberUser.username,
          email: memberUser.email,
          avatarColor: memberUser.avatarColor,
          role: member.role,
          joinedAt: member.joinedAt.toISOString(),
        };
      });
    return NextResponse.json({ members });
  } catch (error) {
    console.error("Failed to fetch project members:", error);
    return NextResponse.json({ error: "Failed to fetch project members" }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;
  const { projectId } = await params;
  const access = await resolveProjectAccess(projectId, user.id);
  if (access.errorResponse) return access.errorResponse;
  if (!canManageMembers(access.role)) {
    return NextResponse.json({ error: "Insufficient permissions to manage members" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = updateMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }
  if (parsed.data.role === "admin" && access.role !== "owner") {
    return NextResponse.json({ error: "Only the project owner can assign Admin" }, { status: 403 });
  }

  try {
    const project = await ProjectModel.findById(projectId).select("ownerId").lean();
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (project.ownerId.toString() === parsed.data.userId) {
      return NextResponse.json({ error: "The project owner role cannot be changed" }, { status: 409 });
    }
    const currentMember = await MembershipModel.findOne({
      projectId,
      userId: parsed.data.userId,
    })
      .select("role")
      .lean();
    if (!currentMember) {
      return NextResponse.json({ error: "Project member not found" }, { status: 404 });
    }
    if (currentMember.role === "admin" && access.role !== "owner") {
      return NextResponse.json({ error: "Only the project owner can change an Admin's role" }, { status: 403 });
    }
    const member = await MembershipModel.findOneAndUpdate(
      { projectId, userId: parsed.data.userId, role: { $ne: "owner" } },
      { $set: { role: parsed.data.role } },
      { new: true, runValidators: true }
    ).lean();
    if (!member) return NextResponse.json({ error: "Project member not found" }, { status: 404 });
    await cacheDelete(`access:project:${projectId}:${parsed.data.userId}`);
    await recordActivity({
      projectId,
      actorId: user.id,
      action: "member.role_changed",
      targetType: "member",
      targetId: parsed.data.userId,
      summary: `Changed project member role to ${parsed.data.role}`,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to update project member:", error);
    return NextResponse.json({ error: "Failed to update project member" }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;
  const { projectId } = await params;
  const access = await resolveProjectAccess(projectId, user.id);
  if (access.errorResponse) return access.errorResponse;
  if (!canManageMembers(access.role)) {
    return NextResponse.json({ error: "Insufficient permissions to manage members" }, { status: 403 });
  }
  const userId = new URL(request.url).searchParams.get("userId") ?? "";
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
  }

  try {
    const project = await ProjectModel.findById(projectId).select("ownerId").lean();
    if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
    if (project.ownerId.toString() === userId) {
      return NextResponse.json({ error: "The project owner cannot be removed" }, { status: 409 });
    }
    const member = await MembershipModel.findOne({ projectId, userId }).select("role").lean();
    if (!member) return NextResponse.json({ error: "Project member not found" }, { status: 404 });
    if (member.role === "admin" && access.role !== "owner") {
      return NextResponse.json({ error: "Only the project owner can remove an Admin" }, { status: 403 });
    }
    await MembershipModel.deleteOne({ projectId, userId });
    await cacheDelete(`access:project:${projectId}:${userId}`);
    await recordActivity({
      projectId,
      actorId: user.id,
      action: "member.removed",
      targetType: "member",
      targetId: userId,
      summary: "Removed a project member",
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to remove project member:", error);
    return NextResponse.json({ error: "Failed to remove project member" }, { status: 500 });
  }
}
