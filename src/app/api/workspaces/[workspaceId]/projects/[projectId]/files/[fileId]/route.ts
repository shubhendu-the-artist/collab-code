import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { detectLanguageFromFilename } from "@/lib/constants";
import { connectToDatabase } from "@/lib/db";
import { canManageFiles, canReadFiles } from "@/lib/rbac";
import {
  hashFileContent,
  isValidObjectId,
  recordActivity,
  resolveProjectAccess,
} from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { ProjectFileModel } from "@/models/project-file.model";
import { YjsDocumentModel } from "@/models/yjs-document.model";

const updateFileSchema = z.object({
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
  content: z.string().max(1_000_000).optional(),
  language: z.string().max(30).optional(),
});

interface LeanFileRecord {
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
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function serializeFile(file: LeanFileRecord) {
  return {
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
  };
}

async function loadTargetFile(
  projectId: string,
  fileId: string
): Promise<LeanFileRecord | null> {
  if (!isValidObjectId(fileId)) return null;
  const file = await ProjectFileModel.findById(
    fileId
  ).lean<LeanFileRecord | null>();
  if (!file || file.projectId.toString() !== projectId || file.isDeleted) {
    return null;
  }
  return file;
}

export async function GET(
  _request: Request,
  {
    params,
  }: {
    params: Promise<{ workspaceId: string; projectId: string; fileId: string }>;
  }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId, fileId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canReadFiles(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to read file" },
      { status: 403 }
    );
  }

  await connectToDatabase();
  const file = await loadTargetFile(projectId, fileId);
  if (!file) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  return NextResponse.json({ file: serializeFile(file) });
}

export async function PATCH(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ workspaceId: string; projectId: string; fileId: string }>;
  }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId, fileId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canManageFiles(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to update file" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = updateFileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();
    const file = await loadTargetFile(projectId, fileId);
    if (!file) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    if (file.path === "/" && parsed.data.name !== undefined) {
      return NextResponse.json(
        { error: "The project root folder cannot be renamed" },
        { status: 400 }
      );
    }

    const updateData: Record<string, unknown> = {};
    let updatedPath = file.path;

    if (parsed.data.name !== undefined && parsed.data.name !== file.name) {
      if (file.parentId) {
        const parent = await ProjectFileModel.findOne({
          _id: file.parentId,
          projectId,
          isDeleted: false,
        }).lean<{ path: string; type: string } | null>();
        if (!parent || parent.type !== "folder") {
          return NextResponse.json(
            { error: "Parent folder not found" },
            { status: 404 }
          );
        }
        updatedPath = `${parent.path.replace(/\/$/, "")}/${parsed.data.name}`;
      } else {
        updatedPath = `/${parsed.data.name}`;
      }

      await ProjectFileModel.deleteMany({
        projectId,
        path: updatedPath,
        isDeleted: true,
        _id: { $ne: fileId },
      });

      const existing = await ProjectFileModel.findOne({
        projectId,
        path: updatedPath,
        _id: { $ne: fileId },
      })
        .select("_id")
        .lean();
      if (existing) {
        return NextResponse.json(
          { error: "File or folder already exists at this path" },
          { status: 409 }
        );
      }

      updateData.name = parsed.data.name;
      updateData.path = updatedPath;
      if (file.type === "file" && parsed.data.language === undefined) {
        updateData.language = detectLanguageFromFilename(parsed.data.name);
      }
    }

    if (parsed.data.language !== undefined) {
      updateData.language = parsed.data.language;
    }

    if (parsed.data.content !== undefined) {
      updateData.content = parsed.data.content;
      updateData.sizeBytes = Buffer.byteLength(parsed.data.content, "utf8");
      updateData.contentHash = hashFileContent(parsed.data.content);
    }

    if (updatedPath !== file.path && file.type === "folder") {
      const descendants = await ProjectFileModel.find({
        projectId,
        path: new RegExp(`^${escapeRegExp(file.path)}/`),
        isDeleted: false,
      })
        .select("_id path")
        .lean<Array<{ _id: mongoose.Types.ObjectId; path: string }>>();

      if (descendants.length > 0) {
        await ProjectFileModel.bulkWrite(
          descendants.map((descendant) => ({
            updateOne: {
              filter: { _id: descendant._id },
              update: {
                $set: {
                  path: `${updatedPath}${descendant.path.slice(file.path.length)}`,
                },
              },
            },
          }))
        );
      }
    }

    const updated = await ProjectFileModel.findByIdAndUpdate(
      fileId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean<LeanFileRecord | null>();

    if (!updated) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    return NextResponse.json({ file: serializeFile(updated) });
  } catch {
    return NextResponse.json(
      { error: "Failed to update file" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  {
    params,
  }: {
    params: Promise<{ workspaceId: string; projectId: string; fileId: string }>;
  }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId, fileId } = await params;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canManageFiles(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to delete file" },
      { status: 403 }
    );
  }

  const { searchParams } = new URL(request.url);
  const recursive = searchParams.get("recursive") !== "false";

  try {
    await connectToDatabase();
    const file = await loadTargetFile(projectId, fileId);
    if (!file) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    if (file.path === "/") {
      return NextResponse.json(
        { error: "The project root folder cannot be deleted" },
        { status: 400 }
      );
    }

    let idsToDelete = [file._id];
    if (file.type === "folder") {
      const descendants = await ProjectFileModel.find({
        projectId,
        path: new RegExp(`^${escapeRegExp(file.path)}/`),
      })
        .select("_id isDeleted")
        .lean<Array<{ _id: mongoose.Types.ObjectId; isDeleted: boolean }>>();

      const activeChildren = descendants.filter((item) => !item.isDeleted);
      if (activeChildren.length > 0 && !recursive) {
        return NextResponse.json(
          { error: "Cannot delete non-empty folder" },
          { status: 400 }
        );
      }
      idsToDelete = [file._id, ...descendants.map((item) => item._id)];
    }

    await Promise.all([
      ProjectFileModel.deleteMany({ _id: { $in: idsToDelete }, projectId }),
      YjsDocumentModel.deleteMany({ projectId, fileId: { $in: idsToDelete } }),
    ]);

    await recordActivity({
      workspaceId,
      projectId: access.project._id,
      actorId: user.id,
      action: file.type === "folder" ? "folder.deleted" : "file.deleted",
      targetType: "file",
      targetId: file._id.toString(),
      summary: `Deleted ${file.type} ${file.path}`,
    });

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json(
      { error: "Failed to delete file" },
      { status: 500 }
    );
  }
}
