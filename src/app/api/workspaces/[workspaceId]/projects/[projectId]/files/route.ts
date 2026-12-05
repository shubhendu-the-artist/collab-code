import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import {
  detectLanguageFromFilename,
  isIgnoredRuntimePath,
} from "@/lib/constants";
import { connectToDatabase } from "@/lib/db";
import { parsePaginationParams } from "@/lib/pagination";
import { ensureProjectRootFolder, ensureProjectStarterFiles } from "@/lib/project-starter-files";
import { ensureParentFolders, normalizeVirtualPath } from "@/lib/project-fs";
import { canManageFiles, canReadFiles } from "@/lib/rbac";
import {
  hashFileContent,
  recordActivity,
  resolveProjectAccess,
} from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { ProjectFileModel } from "@/models/project-file.model";
import type { FileNode } from "@/types/domain";

const initializeFilesSchema = z.object({
  initializeStarterFiles: z.literal(true),
});

const createFileSchema = z.object({
  parentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  path: z.string().trim().min(1).max(1024).optional(),
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine(
      (name) => name !== "." && name !== ".." && !/[\\/]/.test(name),
      "Name cannot contain path separators"
    )
    .optional(),
  type: z.enum(["file", "folder"]),
  language: z.string().max(30).optional(),
  content: z.string().max(500_000).optional(),
});

interface LeanFileDoc {
  _id: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  parentId?: mongoose.Types.ObjectId;
  name: string;
  path: string;
  type: "file" | "folder";
  language?: string;
  content?: string;
  sizeBytes?: number;
  contentHash?: string;
  yjsDocId?: string;
  createdAt: Date;
  updatedAt: Date;
}

function buildFileTree(
  files: LeanFileDoc[],
  parentId: string | null = null
): FileNode[] {
  return files
    .filter((file) => (file.parentId?.toString() ?? null) === parentId)
    .map((file) => ({
      id: file._id.toString(),
      projectId: file.projectId.toString(),
      parentId: file.parentId?.toString() ?? null,
      name: file.name,
      path: file.path,
      type: file.type,
      language: file.language,
      sizeBytes: file.sizeBytes ?? 0,
      contentHash: file.contentHash,
      yjsDocId: file.yjsDocId,
      children: buildFileTree(files, file._id.toString()),
      createdAt: file.createdAt.toISOString(),
      updatedAt: file.updatedAt.toISOString(),
    }));
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canReadFiles(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to view files" },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const includeContent = searchParams.get("includeContent") === "true";
  const pathPrefix = searchParams.get("pathPrefix")?.trim();
  const pagination = parsePaginationParams(request.url, 200, 500);

  try {
    await connectToDatabase();

    const baseFilter: Record<string, unknown> = {
      projectId,
      isDeleted: false,
    };
    if (pathPrefix) {
      const escaped = pathPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      baseFilter.path = new RegExp(`^${escaped}`);
    }

    let query = ProjectFileModel.find(baseFilter)
      .select(includeContent ? {} : { content: 0 })
      .sort({ type: -1, name: 1 });
    if (pagination.isPaginatedRequest) {
      query = query.skip(pagination.offset).limit(pagination.limit + 1);
    }

    let files = await query.lean<LeanFileDoc[]>();

    if (files.length === 0 && !pagination.isPaginatedRequest && !pathPrefix) {
      await ensureProjectRootFolder(access.project._id, access.project.name);
      files = await ProjectFileModel.find({
        projectId,
        isDeleted: false,
      })
        .select(includeContent ? {} : { content: 0 })
        .sort({ type: -1, name: 1 })
        .lean<LeanFileDoc[]>();
    }

    let hasMore = false;
    if (pagination.isPaginatedRequest && files.length > pagination.limit) {
      hasMore = true;
      files = files.slice(0, pagination.limit);
    }

    const visibleFiles = files.filter((file) => !isIgnoredRuntimePath(file.path));
    const tree = pagination.isPaginatedRequest ? [] : buildFileTree(visibleFiles);

    if (includeContent) {
      const flatFiles = visibleFiles.map((file) => ({
        id: file._id.toString(),
        projectId: file.projectId.toString(),
        parentId: file.parentId?.toString() ?? null,
        name: file.name,
        path: file.path,
        type: file.type,
        language: file.language,
        content: file.content ?? "",
        sizeBytes: file.sizeBytes ?? 0,
        contentHash: file.contentHash,
        yjsDocId: file.yjsDocId,
        createdAt: file.createdAt.toISOString(),
        updatedAt: file.updatedAt.toISOString(),
      }));
      return NextResponse.json({
        files: tree,
        flatFiles,
        ...(pagination.isPaginatedRequest
          ? {
              pagination: {
                offset: pagination.offset,
                limit: pagination.limit,
                hasMore,
                nextOffset: hasMore ? pagination.offset + pagination.limit : null,
              },
            }
          : {}),
      });
    }

    return NextResponse.json({
      files: tree,
      ...(pagination.isPaginatedRequest
        ? {
            items: visibleFiles.map((file) => ({
              id: file._id.toString(),
              projectId: file.projectId.toString(),
              parentId: file.parentId?.toString() ?? null,
              name: file.name,
              path: file.path,
              type: file.type,
              language: file.language,
              sizeBytes: file.sizeBytes ?? 0,
              contentHash: file.contentHash,
              yjsDocId: file.yjsDocId,
              createdAt: file.createdAt.toISOString(),
              updatedAt: file.updatedAt.toISOString(),
            })),
            pagination: {
              offset: pagination.offset,
              limit: pagination.limit,
              hasMore,
              nextOffset: hasMore ? pagination.offset + pagination.limit : null,
            },
          }
        : {}),
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to fetch file tree" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canManageFiles(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to create files" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const initialize = initializeFilesSchema.safeParse(body);
  if (initialize.success) {
    try {
      await connectToDatabase();
      await ensureProjectStarterFiles(access.project._id, access.project.name, {
        template: access.project.template,
        languageVariant: access.project.languageVariant,
        isEmpty: false,
      });
      return NextResponse.json({ initialized: true });
    } catch {
      return NextResponse.json(
        { error: "Failed to initialize project files" },
        { status: 500 }
      );
    }
  }

  const parsed = createFileSchema.safeParse(body);
  if (!parsed.success || (!parsed.data.name && !parsed.data.path)) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: parsed.success
          ? { name: ["Either name or path is required"] }
          : parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const rootFolder = await ensureProjectRootFolder(
      access.project._id,
      access.project.name
    );

    let resolvedPath: string;
    let resolvedName: string;
    let parentId: mongoose.Types.ObjectId;

    if (parsed.data.path) {
      resolvedPath = normalizeVirtualPath(parsed.data.path);
      const segments = resolvedPath.slice(1).split("/");
      resolvedName = segments.pop()!;
      const parentPath = segments.length === 0 ? "/" : `/${segments.join("/")}`;
      parentId = await ensureParentFolders(access.project._id, parentPath);
    } else {
      resolvedName = parsed.data.name!;
      let parentPathPrefix = "/";
      parentId = rootFolder._id;

      if (parsed.data.parentId) {
        const parent = await ProjectFileModel.findById(parsed.data.parentId).lean<{
          _id: mongoose.Types.ObjectId;
          projectId: mongoose.Types.ObjectId;
          path: string;
          type: "file" | "folder";
          isDeleted: boolean;
        } | null>();
        if (
          !parent ||
          parent.projectId.toString() !== projectId ||
          parent.isDeleted
        ) {
          return NextResponse.json(
            { error: "Parent folder not found" },
            { status: 404 }
          );
        }
        if (parent.type !== "folder") {
          return NextResponse.json(
            { error: "Parent must be a folder" },
            { status: 400 }
          );
        }
        parentPathPrefix = parent.path === "/" ? "/" : `${parent.path}/`;
        parentId = parent._id;
      }

      resolvedPath = `${parentPathPrefix}${resolvedName}`;
      if (isIgnoredRuntimePath(resolvedPath)) {
        return NextResponse.json(
          { error: "Runtime directories are excluded from project storage" },
          { status: 400 }
        );
      }
    }

    await ProjectFileModel.deleteMany({
      projectId,
      path: resolvedPath,
      isDeleted: true,
    });

    const existing = await ProjectFileModel.findOne({
      projectId,
      path: resolvedPath,
    })
      .select("_id")
      .lean();
    if (existing) {
      return NextResponse.json(
        { error: "File or folder already exists at this path" },
        { status: 409 }
      );
    }

    const content = parsed.data.type === "file" ? parsed.data.content ?? "" : "";
    const language =
      parsed.data.type === "file"
        ? parsed.data.language ?? detectLanguageFromFilename(resolvedName)
        : undefined;

    const file = await ProjectFileModel.create({
      projectId,
      parentId,
      name: resolvedName,
      path: resolvedPath,
      type: parsed.data.type,
      language,
      content,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      contentHash: hashFileContent(content),
    });

    await recordActivity({
      workspaceId,
      projectId: access.project._id,
      actorId: user.id,
      action: parsed.data.type === "folder" ? "folder.created" : "file.created",
      targetType: "file",
      targetId: file._id.toString(),
      summary: `Created ${parsed.data.type} ${resolvedPath}`,
    });

    return NextResponse.json(
      {
        file: {
          id: file._id.toString(),
          projectId: file.projectId.toString(),
          parentId: file.parentId?.toString() ?? null,
          name: file.name,
          path: file.path,
          type: file.type,
          language: file.language,
          content: file.content,
          sizeBytes: file.sizeBytes,
          contentHash: file.contentHash,
          yjsDocId: file.yjsDocId,
          createdAt: file.createdAt.toISOString(),
          updatedAt: file.updatedAt.toISOString(),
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
        { error: "File or folder already exists at this path" },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message.startsWith("Invalid file path")) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { error: "Failed to create file" },
      { status: 500 }
    );
  }
}
