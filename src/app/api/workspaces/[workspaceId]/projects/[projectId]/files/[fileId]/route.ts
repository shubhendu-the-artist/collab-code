import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { ProjectModel } from "@/models/project.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { canReadFiles, canManageFiles } from "@/lib/rbac";
import { z } from "zod";
import { WorkspaceRole } from "@/types/domain";

const updateFileSchema = z.object({
  name: z.string().trim().min(1).max(255).refine(
    (name) => name !== "." && name !== ".." && !/[\\/]/.test(name),
    "Name cannot contain path separators"
  ).optional(),
  content: z.string().optional(),
  language: z.string().max(30).optional(),
});

interface FileContext {
  workspace: { _id: any; name: string; slug: string } | null;
  project: { _id: any; workspaceId: any; name: string; slug: string } | null;
  file: any | null;
  membership: { role: string; userId: any; workspaceId: any } | null;
  errorResponse?: NextResponse;
}

async function getFileContext(
  workspaceId: string,
  projectId: string,
  fileId: string,
  userId: string
): Promise<FileContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean();
    if (!workspace) {
      return {
        workspace: null,
        project: null,
        file: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Workspace not found" },
          { status: 404 }
        ),
      };
    }

    const project = await ProjectModel.findById(projectId).lean();
    if (!project || project.workspaceId.toString() !== workspaceId) {
      return {
        workspace,
        project: null,
        file: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Project not found" },
          { status: 404 }
        ),
      };
    }

    const file = await ProjectFileModel.findById(fileId).lean();
    if (!file || file.projectId.toString() !== projectId) {
      return {
        workspace,
        project,
        file: null,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "File not found" },
          { status: 404 }
        ),
      };
    }

    if (file.isDeleted) {
      return {
        workspace,
        project,
        file,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "File has been deleted" },
          { status: 404 }
        ),
      };
    }

    const membership = await MembershipModel.findOne({
      userId,
      workspaceId: workspace._id,
    }).lean();

    if (!membership) {
      return {
        workspace,
        project,
        file,
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Not a member of this workspace" },
          { status: 403 }
        ),
      };
    }

    return { workspace, project, file, membership };
  } catch (error) {
    return {
      workspace: null,
      project: null,
      file: null,
      membership: null,
      errorResponse: NextResponse.json(
        { error: "Failed to fetch file" },
        { status: 500 }
      ),
    };
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string; fileId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId, fileId } = await params;
  const { workspace, project, file, membership, errorResponse: ctxError } =
    await getFileContext(workspaceId, projectId, fileId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canReadFiles(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to read file" },
      { status: 403 }
    );
  }

  return NextResponse.json({
    file: {
      id: file._id.toString(),
      projectId: file.projectId.toString(),
      parentId: file.parentId?.toString(),
      name: file.name,
      path: file.path,
      type: file.type,
      language: file.language,
      content: file.content ?? "",
      sizeBytes: file.sizeBytes,
      contentHash: file.contentHash,
      yjsDocId: file.yjsDocId,
      createdAt: file.createdAt.toISOString(),
      updatedAt: file.updatedAt.toISOString(),
    },
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string; fileId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId, fileId } = await params;
  const { workspace, project, file, membership, errorResponse: ctxError } =
    await getFileContext(workspaceId, projectId, fileId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageFiles(membership.role as WorkspaceRole)) {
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
        }).lean();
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

      const existing = await ProjectFileModel.findOne({
        projectId,
        path: updatedPath,
        _id: { $ne: fileId },
      });
      if (existing) {
        return NextResponse.json(
          { error: "File or folder already exists at this path" },
          { status: 409 }
        );
      }

      updateData.name = parsed.data.name;
      updateData.path = updatedPath;
    }
    if (parsed.data.language !== undefined) updateData.language = parsed.data.language;
    if (parsed.data.content !== undefined) {
      updateData.content = parsed.data.content;
      updateData.sizeBytes = Buffer.byteLength(parsed.data.content, "utf8");
      updateData.contentHash = await hashContent(parsed.data.content);
    }

    if (updatedPath !== file.path && file.type === "folder") {
      const descendants = await ProjectFileModel.find({
        projectId,
        path: new RegExp(`^${escapeRegExp(file.path)}/`),
      }).lean();
      await ProjectFileModel.bulkWrite(
        descendants.map((descendant) => ({
          updateOne: {
            filter: { _id: descendant._id },
            update: {
              $set: { path: `${updatedPath}${descendant.path.slice(file.path.length)}` },
            },
          },
        }))
      );
    }

    const updated = await ProjectFileModel.findByIdAndUpdate(
      fileId,
      { $set: updateData },
      { new: true, runValidators: true }
    ).lean();

    return NextResponse.json({
      file: {
        id: updated!._id.toString(),
        projectId: updated!.projectId.toString(),
        parentId: updated!.parentId?.toString(),
        name: updated!.name,
        path: updated!.path,
        type: updated!.type,
        language: updated!.language,
        content: updated!.content ?? "",
        sizeBytes: updated!.sizeBytes,
        contentHash: updated!.contentHash,
        yjsDocId: updated!.yjsDocId,
        createdAt: updated!.createdAt.toISOString(),
        updatedAt: updated!.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to update file" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string; fileId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId, fileId } = await params;
  const { workspace, project, file, membership, errorResponse: ctxError } =
    await getFileContext(workspaceId, projectId, fileId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canManageFiles(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to delete file" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    if (file.path === "/") {
      return NextResponse.json(
        { error: "The project root folder cannot be deleted" },
        { status: 400 }
      );
    }

    if (file.type === "folder") {
      const children = await ProjectFileModel.find({
        projectId,
        parentId: fileId,
        isDeleted: false,
      });
      if (children.length > 0) {
        return NextResponse.json(
          { error: "Cannot delete non-empty folder" },
          { status: 400 }
        );
      }
    }

    await ProjectFileModel.findByIdAndUpdate(fileId, {
      $set: { isDeleted: true, deletedAt: new Date() },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to delete file" },
      { status: 500 }
    );
  }
}

async function hashContent(content: string): Promise<string> {
  const crypto = await import("node:crypto");
  return crypto.createHash("sha256").update(content).digest("hex");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}