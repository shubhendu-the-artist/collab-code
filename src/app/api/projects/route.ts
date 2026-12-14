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
import { recordActivity } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { MembershipModel } from "@/models/membership.model";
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

async function findAvailableSlug(
  ownerId: mongoose.Types.ObjectId,
  baseSlug: string,
  globallyUnique = false
): Promise<string> {
  let slug = baseSlug;
  let suffix = 2;
  while (
    await ProjectModel.exists(globallyUnique ? { slug } : { ownerId, slug })
  ) {
    const tail = `-${suffix++}`;
    slug = `${baseSlug.slice(0, 50 - tail.length)}${tail}`;
  }
  return slug;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

function isDuplicateSlugError(error: unknown): boolean {
  if (!isDuplicateKeyError(error) || typeof error !== "object" || error === null) {
    return false;
  }
  if (!("keyPattern" in error)) return false;
  const keyPattern = error.keyPattern;
  return (
    typeof keyPattern === "object" &&
    keyPattern !== null &&
    "slug" in keyPattern
  );
}

const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/).optional(),
  description: z.string().max(500).optional(),
  template: z.enum(PROJECT_TEMPLATE_IDS).default("static-html"),
  languageVariant: z.enum(["js", "ts"]).optional(),
  isEmpty: z.boolean().default(false),
  aiPrompt: z.string().trim().max(4000).optional(),
});

interface LeanPopulatedProject {
  _id: mongoose.Types.ObjectId;
  ownerId: mongoose.Types.ObjectId;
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

export async function GET(request: Request) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const pagination = parsePaginationParams(request.url, 50, 100);
  const cursorDate = decodeDateCursor(pagination.cursor);

  try {
    await connectToDatabase();
    const memberships = await MembershipModel.find({ userId: user.id })
      .select("projectId role")
      .lean<{ projectId: mongoose.Types.ObjectId; role: string }[]>();
    const rolesByProject = new Map(
      memberships.map((membership) => [
        membership.projectId.toString(),
        membership.role,
      ])
    );
    const filter: Record<string, unknown> = {
      $or: [
        { ownerId: user.id },
        { _id: { $in: memberships.map((membership) => membership.projectId) } },
      ],
    };
    if (cursorDate) {
      filter.updatedAt = { $lt: cursorDate };
    }

    const rows = await ProjectModel.find(filter)
      .sort({ updatedAt: -1 })
      .skip(cursorDate ? 0 : pagination.offset)
      .limit(pagination.limit + 1)
      .lean<LeanPopulatedProject[]>();

    const hasMore = rows.length > pagination.limit;
    const projects = hasMore ? rows.slice(0, pagination.limit) : rows;
    const nextCursor = hasMore
      ? projects[projects.length - 1]?.updatedAt.toISOString() ?? null
      : null;

    const formattedProjects = projects.map((project) => ({
        id: project._id.toString(),
        role:
          project.ownerId.toString() === user.id
            ? "owner"
            : rolesByProject.get(project._id.toString()) ?? "viewer",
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
      }));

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

export async function POST(request: Request) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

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
    template,
    isEmpty,
    aiPrompt,
  } = parsed.data;

  const templateMeta = getTemplateMetadata(template);
  const languageVariant = templateMeta.supportsVariantToggle
    ? parsed.data.languageVariant ?? templateMeta.defaultVariant
    : templateMeta.defaultVariant;
  const requestedSlug = parsed.data.slug;
  const baseSlug = requestedSlug || toSlug(name);

  try {
    await connectToDatabase();

    const slug = await findAvailableSlug(
      new mongoose.Types.ObjectId(user.id),
      baseSlug
    );
    if (slug.length < 2) {
      return NextResponse.json(
        { error: "Project name must contain at least 2 alphanumeric characters" },
        { status: 400 }
      );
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

      const projectData = {
        _id: projectId,
        name,
        description: resolvedDescription,
        ownerId: user.id,
        template,
        languageVariant,
        framework: templateMeta.framework,
        isEmpty,
        aiGenerated,
        runtimeConfig,
        depsHash,
        rootFolderId: rootFolder._id,
      };
      let candidateSlug = slug;
      for (let attempt = 0; ; attempt += 1) {
        try {
          project = await ProjectModel.create({
            ...projectData,
            slug: candidateSlug,
          });
          break;
        } catch (error) {
          if (!isDuplicateSlugError(error) || attempt >= 4) {
            throw error;
          }
          candidateSlug = await findAvailableSlug(
            new mongoose.Types.ObjectId(user.id),
            baseSlug,
            true
          );
        }
      }
      await MembershipModel.create({
        userId: user.id,
        projectId: project._id,
        role: "owner",
      });
    } catch (error) {
      await MembershipModel.deleteMany({ projectId });
      await ProjectFileModel.deleteMany({ projectId });
      await ProjectModel.findByIdAndDelete(projectId);
      throw error;
    }

    await recordActivity({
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
          role: "owner",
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
    if (isDuplicateKeyError(error)) {
      console.error("Project creation hit a database unique-index conflict", {
        keyPattern:
          typeof error === "object" &&
          error !== null &&
          "keyPattern" in error
            ? error.keyPattern
            : undefined,
      });
      return NextResponse.json(
        {
          error:
            "A database unique index is blocking project creation. Back up the database, run npm run migrate:projects, and retry.",
        },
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
