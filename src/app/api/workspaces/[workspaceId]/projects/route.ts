import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { AiServiceError } from "@/lib/ai";
import { generateProjectWithAi } from "@/lib/ai-project-generator";
import { connectToDatabase } from "@/lib/db";
import { computeDependenciesHash } from "@/lib/deps-hash";
import { decodeDateCursor, parsePaginationParams } from "@/lib/pagination";
import {
  buildStarterFilesWithLockfile,
  ensureProjectStarterFiles,
} from "@/lib/project-starter-files";
import {
  getTemplateMetadata,
  type TemplateFileSpec,
} from "@/lib/project-templates";
import { canCreateProject, canReadProject } from "@/lib/rbac";
import { recordActivity, resolveWorkspaceAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { GroupModel } from "@/models/group.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { ProjectModel } from "@/models/project.model";
import {
  PROJECT_TEMPLATE_IDS,
  type ProjectRuntimeConfig,
  type ProjectTemplateId,
} from "@/types/domain";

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
  template: z.enum(PROJECT_TEMPLATE_IDS).default("static-html"),
  languageVariant: z.enum(["js", "ts"]).optional(),
  isEmpty: z.boolean().default(false),
  aiPrompt: z.string().trim().max(4000).optional(),
});

interface LeanPopulatedProject {
  _id: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  groupId?: { _id: mongoose.Types.ObjectId; name: string } | mongoose.Types.ObjectId | null;
  name: string;
  slug: string;
  description?: string;
  template?: ProjectTemplateId;
  languageVariant?: "js" | "ts";
  framework?: "static" | "react" | "vue" | "nextjs" | "express";
  isEmpty?: boolean;
  aiGenerated?: boolean;
  runtimeConfig?: ProjectRuntimeConfig;
  settings: Record<string, unknown>;
  updatedAt: Date;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId } = await params;
  const access = await resolveWorkspaceAccess(workspaceId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canReadProject(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to view projects" },
      { status: 403 }
    );
  }

  const pagination = parsePaginationParams(request.url, 50, 100);
  const cursorDate = decodeDateCursor(pagination.cursor);

  try {
    await connectToDatabase();
    const filter: Record<string, unknown> = { workspaceId };
    if (cursorDate) {
      filter.updatedAt = { $lt: cursorDate };
    }

    const rows = await ProjectModel.find(filter)
      .populate("groupId", "name")
      .sort({ updatedAt: -1 })
      .skip(cursorDate ? 0 : pagination.offset)
      .limit(pagination.limit + 1)
      .lean<LeanPopulatedProject[]>();

    const hasMore = rows.length > pagination.limit;
    const projects = hasMore ? rows.slice(0, pagination.limit) : rows;
    const nextCursor = hasMore
      ? projects[projects.length - 1]?.updatedAt.toISOString() ?? null
      : null;

    const formattedProjects = projects.map((project) => {
      const populatedGroup =
        project.groupId &&
        typeof project.groupId === "object" &&
        "name" in project.groupId
          ? project.groupId
          : null;
      return {
        id: project._id.toString(),
        workspaceId: project.workspaceId.toString(),
        groupId: populatedGroup
          ? populatedGroup._id.toString()
          : project.groupId?.toString(),
        groupName: populatedGroup?.name,
        name: project.name,
        slug: project.slug,
        description: project.description,
        template: project.template ?? "static-html",
        languageVariant: project.languageVariant ?? "js",
        framework: project.framework ?? "static",
        isEmpty: Boolean(project.isEmpty),
        aiGenerated: Boolean(project.aiGenerated),
        runtimeConfig: project.runtimeConfig,
        settings: project.settings,
        updatedAt: project.updatedAt.toISOString(),
      };
    });

    return NextResponse.json({
      projects: formattedProjects,
      pagination: {
        limit: pagination.limit,
        hasMore,
        nextCursor,
      },
    });
  } catch {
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
  const access = await resolveWorkspaceAccess(workspaceId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canCreateProject(access.role)) {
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

  const {
    name,
    description,
    groupId: rawGroupId,
    template,
    isEmpty,
    aiPrompt,
  } = parsed.data;

  const templateMeta = getTemplateMetadata(template);
  const languageVariant = templateMeta.supportsVariantToggle
    ? parsed.data.languageVariant ?? templateMeta.defaultVariant
    : templateMeta.defaultVariant;

  try {
    await connectToDatabase();

    const slug = parsed.data.slug || toSlug(name);
    if (slug.length < 2) {
      return NextResponse.json(
        { error: "Project name must contain at least 2 alphanumeric characters" },
        { status: 400 }
      );
    }

    const existing = await ProjectModel.findOne({ workspaceId, slug })
      .select("_id")
      .lean();
    if (existing) {
      return NextResponse.json(
        { error: "Project slug already taken in this workspace" },
        { status: 409 }
      );
    }

    let groupId: string | undefined;
    if (rawGroupId) {
      if (!mongoose.Types.ObjectId.isValid(rawGroupId)) {
        return NextResponse.json({ error: "Invalid group ID" }, { status: 400 });
      }
      const group = await GroupModel.findById(rawGroupId)
        .select("workspaceId")
        .lean<{ _id: mongoose.Types.ObjectId; workspaceId: mongoose.Types.ObjectId } | null>();
      if (!group || group.workspaceId.toString() !== workspaceId) {
        return NextResponse.json(
          { error: "Group not found in this workspace" },
          { status: 404 }
        );
      }
      groupId = group._id.toString();
    }

    let customFiles: TemplateFileSpec[] | undefined;
    let runtimeConfig = templateMeta.runtimeConfig;
    let resolvedDescription = description?.trim() || undefined;
    let aiGenerated = false;

    if (aiPrompt && !isEmpty) {
      const generated = await generateProjectWithAi({
        name,
        template,
        languageVariant,
        prompt: aiPrompt,
        signal: request.signal,
      });
      customFiles = generated.files;
      runtimeConfig = generated.runtimeConfig;
      aiGenerated = true;
      if (!resolvedDescription && generated.description) {
        resolvedDescription = generated.description.slice(0, 500);
      }
    }

    const projectId = new mongoose.Types.ObjectId();
    let project;
    try {
      const starterSpecs = isEmpty
        ? []
        : customFiles && customFiles.length > 0
          ? customFiles
          : buildStarterFilesWithLockfile(template, name, languageVariant);
      const pkgSpec = starterSpecs.find((f) => f.path === "/package.json");
      const lockSpec = starterSpecs.find(
        (f) => f.path === "/package-lock.json"
      );
      const depsHash =
        computeDependenciesHash(pkgSpec?.content, lockSpec?.content) ??
        undefined;

      const rootFolder = await ensureProjectStarterFiles(projectId, name, {
        template,
        languageVariant,
        isEmpty,
        customFiles: starterSpecs,
      });

      project = await ProjectModel.create({
        _id: projectId,
        name,
        slug,
        description: resolvedDescription,
        workspaceId,
        groupId,
        template,
        languageVariant,
        framework: templateMeta.framework,
        isEmpty,
        aiGenerated,
        runtimeConfig,
        depsHash,
        rootFolderId: rootFolder._id,
      });
    } catch (error) {
      await ProjectFileModel.deleteMany({ projectId });
      await ProjectModel.findByIdAndDelete(projectId);
      throw error;
    }

    await recordActivity({
      workspaceId,
      projectId: project._id,
      actorId: user.id,
      action: aiGenerated ? "project.generated_ai" : "project.created",
      targetType: "project",
      targetId: project._id.toString(),
      summary: `Created ${templateMeta.name} project "${project.name}"`,
    });

    return NextResponse.json(
      {
        project: {
          id: project._id.toString(),
          workspaceId: project.workspaceId.toString(),
          groupId: project.groupId?.toString(),
          name: project.name,
          slug: project.slug,
          description: project.description,
          template: project.template,
          languageVariant: project.languageVariant,
          framework: project.framework,
          isEmpty: project.isEmpty,
          aiGenerated: project.aiGenerated,
          runtimeConfig: project.runtimeConfig,
          settings: project.settings,
          updatedAt: project.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof AiServiceError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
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
    console.error("Failed to create project:", error);
    return NextResponse.json(
      { error: "Failed to create project" },
      { status: 500 }
    );
  }
}
