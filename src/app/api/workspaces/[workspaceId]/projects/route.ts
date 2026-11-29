import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { ProjectModel } from "@/models/project.model";
import { MembershipModel } from "@/models/membership.model";
import { GroupModel } from "@/models/group.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { canCreateProject, canReadProject } from "@/lib/rbac";
import { ensureProjectStarterFiles } from "@/lib/project-starter-files";
// import { updateProjectSchema } from "@/lib/rbac"; // unused
import { z } from "zod";

function toSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().max(500).optional(),
  groupId: z.string().optional(),
});


interface WorkspaceContext {
  workspace: { _id: any; name: string; slug: string; memberIds?: any[] } | null;
  membership: { role: string; userId: any; workspaceId: any } | null;
  errorResponse?: NextResponse;
}

async function getWorkspaceContext(
  workspaceId: string,
  userId: string
): Promise<WorkspaceContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean<{ _id: any; name: string; slug: string; memberIds?: any[] } | null>();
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
    }).lean<{ role: string; userId: any; workspaceId: any } | null>();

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
  } catch (error) {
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
  const { workspace, membership, errorResponse: ctxError } =
    await getWorkspaceContext(workspaceId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canReadProject(membership.role as "owner" | "admin" | "developer" | "viewer")) {
    return NextResponse.json(
      { error: "Insufficient permissions to view projects" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    const projects = await ProjectModel.find({ workspaceId })
      .populate("groupId", "name")
        .lean<{ _id: any; workspaceId: any; groupId: { _id: any; name: string } | any; name: string; slug: string; description?: string; primaryLanguage?: string; settings: Record<string, unknown>; updatedAt: Date }[]>();

        const formattedProjects = projects.map((p) => ({
      id: p._id.toString(),
      workspaceId: p.workspaceId.toString(),
      groupId: p.groupId?._id?.toString(),
              groupName: p.groupId?.name ?? undefined,
      name: p.name,
      slug: p.slug,
      description: p.description,
      primaryLanguage: p.primaryLanguage,
      settings: p.settings,
      updatedAt: p.updatedAt.toISOString(),
    }));

    return NextResponse.json({ projects: formattedProjects });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch projects" },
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
  const { workspace, membership, errorResponse: ctxError } =
    await getWorkspaceContext(workspaceId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canCreateProject(membership.role as "owner" | "admin" | "developer" | "viewer")) {
    return NextResponse.json(
      { error: "Insufficient permissions to create projects" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createProjectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const slug = parsed.data.slug || toSlug(parsed.data.name);

    const existing = await ProjectModel.findOne({
      workspaceId,
      slug,
    });
    if (existing) {
      return NextResponse.json(
        { error: "Project slug already taken in this workspace" },
        { status: 409 }
      );
    }

    let groupId: string | undefined;
    if (parsed.data.groupId) {
      const group = await GroupModel.findById(parsed.data.groupId);
      if (!group || group.workspaceId.toString() !== workspaceId) {
        return NextResponse.json(
          { error: "Group not found in this workspace" },
          { status: 404 }
        );
      }
      groupId = group._id.toString();
    }

    const projectId = new mongoose.Types.ObjectId();
    let project;
    try {
      const rootFolder = await ensureProjectStarterFiles(
        projectId,
        parsed.data.name
      );
      project = await ProjectModel.create({
        name: parsed.data.name,
        slug,
        description: parsed.data.description,
        workspaceId,
        groupId,
        rootFolderId: rootFolder._id,
      });
    } catch (error) {
      await ProjectFileModel.deleteMany({ projectId });
      await ProjectModel.findByIdAndDelete(projectId);
      throw error;
    }

    return NextResponse.json(
      {
        project: {
          id: project._id.toString(),
          workspaceId: project.workspaceId.toString(),
          groupId: project.groupId?.toString(),
          name: project.name,
          slug: project.slug,
          description: project.description,
          settings: project.settings,
          updatedAt: project.updatedAt.toISOString(),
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
        { error: "Project slug already taken in this workspace" },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Failed to create project" },
      { status: 500 }
    );
  }
}