import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectModel } from "@/models/project.model";
import { z } from "zod";
import type mongoose from "mongoose";

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().min(2).max(50).regex(/^[a-z0-9-]+$/),
  description: z.string().max(500).optional(),
});


export async function GET() {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  try {
    await connectToDatabase();

    type LeanWorkspaceDoc = {
      _id: mongoose.Types.ObjectId;
      name: string;
      slug: string;
      description?: string;
      memberIds?: mongoose.Types.ObjectId[];
      updatedAt: Date;
    };
    type LeanMembershipWithWorkspace = {
      _id: mongoose.Types.ObjectId;
      role: string;
      userId: mongoose.Types.ObjectId;
      workspaceId: LeanWorkspaceDoc | null;
    };
    const memberships = await MembershipModel.find({
      userId: user.id,
      groupId: { $exists: false },
    })
      .populate("workspaceId")
      .lean<LeanMembershipWithWorkspace[]>();

    type WorkspaceMembership = LeanMembershipWithWorkspace & {
      workspaceId: NonNullable<LeanMembershipWithWorkspace["workspaceId"]>;
    };
    const validMemberships = memberships.filter(
      (membership): membership is WorkspaceMembership =>
        membership.workspaceId !== null
    );
    const projectCounts = await ProjectModel.aggregate<{
      _id: mongoose.Types.ObjectId;
      count: number;
    }>([
      {
        $match: {
          workspaceId: {
            $in: validMemberships.map((membership) => membership.workspaceId._id),
          },
        },
      },
      { $group: { _id: "$workspaceId", count: { $sum: 1 } } },
    ]);
    const projectCountByWorkspace = new Map(
      projectCounts.map((entry) => [entry._id.toString(), entry.count])
    );

    const workspaces = validMemberships.map((m) => ({
            id: m.workspaceId._id.toString(),
            name: m.workspaceId.name,
            slug: m.workspaceId.slug,
            description: m.workspaceId.description,
        role: m.role,
            memberCount: m.workspaceId.memberIds?.length ?? 0,
        projectCount: projectCountByWorkspace.get(m.workspaceId._id.toString()) ?? 0,
            updatedAt: m.workspaceId.updatedAt.toISOString(),
      }));

    return NextResponse.json({ workspaces });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch workspaces" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createWorkspaceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const existing = await WorkspaceModel.findOne({ slug: parsed.data.slug });
    if (existing) {
      return NextResponse.json(
        { error: "Workspace slug already taken" },
        { status: 409 }
      );
    }

    const workspace = await WorkspaceModel.create({
      ...parsed.data,
      ownerId: user.id,
      memberIds: [user.id],
    });

    try {
      await MembershipModel.create({
        userId: user.id,
        workspaceId: workspace._id,
        role: "owner",
      });
    } catch (error) {
      await WorkspaceModel.findByIdAndDelete(workspace._id);
      throw error;
    }

    return NextResponse.json(
      {
        workspace: {
          id: workspace._id.toString(),
          name: workspace.name,
          slug: workspace.slug,
          description: workspace.description,
          role: "owner",
          memberCount: 1,
          projectCount: 0,
          updatedAt: workspace.updatedAt.toISOString(),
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
        { error: "Workspace slug already taken" },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Failed to create workspace" },
      { status: 500 }
    );
  }
}