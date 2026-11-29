import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { WorkspaceModel } from "@/models/workspace.model";
import { ProjectModel } from "@/models/project.model";
import { MembershipModel } from "@/models/membership.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { canReadFiles, canManageFiles } from "@/lib/rbac";
import { ensureProjectStarterFiles } from "@/lib/project-starter-files";
import { z } from "zod";
import { WorkspaceRole } from "@/types/domain";

const initializeFilesSchema = z.object({
  initializeStarterFiles: z.literal(true),
});

const createFileSchema = z.object({
  parentId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  name: z.string().trim().min(1).max(255).refine(
    (name) => name !== "." && name !== ".." && !/[\\/]/.test(name),
    "Name cannot contain path separators"
  ),
  type: z.enum(["file", "folder"]),
  language: z.string().max(30).optional(),
  content: z.string().optional(),
});


interface ProjectFileContext {
  workspace: { _id: any; name: string; slug: string } | null;
  project: { _id: any; workspaceId: any; name: string; slug: string } | null;
  membership: { role: string; userId: any; workspaceId: any } | null;
  errorResponse?: NextResponse;
}

async function getProjectFileContext(
  workspaceId: string,
  projectId: string,
  userId: string
): Promise<ProjectFileContext> {
  try {
    await connectToDatabase();

    const workspace = await WorkspaceModel.findById(workspaceId).lean();
    if (!workspace) {
      return {
        workspace: null,
        project: null,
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
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Project not found" },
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
        membership: null,
        errorResponse: NextResponse.json(
          { error: "Not a member of this workspace" },
          { status: 403 }
        ),
      };
    }

    return { workspace, project, membership };
  } catch (error) {
    return {
      workspace: null,
      project: null,
      membership: null,
      errorResponse: NextResponse.json(
        { error: "Failed to fetch project" },
        { status: 500 }
      ),
    };
  }
}

interface FileNode {
  _id: any;
  projectId: any;
  parentId?: any;
  name: string;
  path: string;
  type: string;
  language?: string;
  sizeBytes: number;
  yjsDocId?: string;
  createdAt: Date;
  updatedAt: Date;
}

interface FileTreeNode {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
  path: string;
  type: string;
  language?: string;
  sizeBytes: number;
  yjsDocId?: string;
  children: FileTreeNode[];
  createdAt: string;
  updatedAt: string;
}

function buildFileTree(files: FileNode[], parentId: string | null = null): FileTreeNode[] {
  return files
    .filter((f) => (f.parentId?.toString() ?? null) === parentId)
    .map((f) => ({
      id: f._id.toString(),
      projectId: f.projectId.toString(),
      parentId: f.parentId?.toString() ?? null,
      name: f.name,
      path: f.path,
      type: f.type,
      language: f.language,
      sizeBytes: f.sizeBytes ?? 0,
      yjsDocId: f.yjsDocId,
      children: buildFileTree(files, f._id.toString()),
      createdAt: f.createdAt.toISOString(),
      updatedAt: f.updatedAt.toISOString(),
    }));
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { workspaceId, projectId } = await params;
  const { workspace, project, membership, errorResponse: ctxError } =
    await getProjectFileContext(workspaceId, projectId, user.id);

  if (ctxError) return ctxError;

  if (!membership || !canReadFiles(membership.role as WorkspaceRole)) {
    return NextResponse.json(
      { error: "Insufficient permissions to view files" },
      { status: 403 }
    );
  }

  try {
    await connectToDatabase();

    const files = await ProjectFileModel.find({
      projectId,
      isDeleted: false,
    })
      .sort({ type: -1, name: 1 })
        .lean<FileNode[]>();

    const tree = buildFileTree(files);

    return NextResponse.json({ files: tree });
  } catch (error) {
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
  const { workspace, project, membership, errorResponse: ctxError } =
    await getProjectFileContext(workspaceId, projectId, user.id);

  if (ctxError) return ctxError;

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  if (!membership || !canManageFiles(membership.role as WorkspaceRole)) {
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
      await ensureProjectStarterFiles(project._id, project.name);
      return NextResponse.json({ initialized: true });
    } catch {
      return NextResponse.json(
        { error: "Failed to initialize project files" },
        { status: 500 }
      );
    }
  }

  const parsed = createFileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    let parentPath = "/";
    const rootFolder = await ensureProjectStarterFiles(
      project._id,
      project.name
    );
    let parentId: string | undefined = rootFolder._id.toString();

    if (parsed.data.parentId) {
      const parent = await ProjectFileModel.findById(parsed.data.parentId);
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
      parentPath = parent.path === "/" ? "/" : `${parent.path}/`;
      parentId = parent._id.toString();
    }

    const newPath = `${parentPath}${parsed.data.name}`;

    const existing = await ProjectFileModel.findOne({ projectId, path: newPath });
    if (existing) {
      return NextResponse.json(
        { error: "File or folder already exists at this path" },
        { status: 409 }
      );
    }

    const language =
      parsed.data.language ??
      (parsed.data.type === "file"
        ? detectLanguageFromFilename(parsed.data.name)
        : undefined);

    const file = await ProjectFileModel.create({
      projectId,
      parentId,
      name: parsed.data.name,
      path: newPath,
      type: parsed.data.type,
      language,
      content: parsed.data.content ?? "",
      sizeBytes: Buffer.byteLength(parsed.data.content ?? "", "utf8"),
      contentHash: await hashContent(parsed.data.content ?? ""),
    });

    return NextResponse.json(
      {
        file: {
          id: file._id.toString(),
          projectId: file.projectId.toString(),
          parentId: file.parentId?.toString(),
          name: file.name,
          path: file.path,
          type: file.type,
          language: file.language,
          sizeBytes: file.sizeBytes,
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
    return NextResponse.json(
      { error: "Failed to create file" },
      { status: 500 }
    );
  }
}

function detectLanguageFromFilename(filename: string): string {
  const parts = filename.toLowerCase().split(".");
  if (parts.length < 2) return "plaintext";
  const ext = parts[parts.length - 1];
  const LANGUAGE_BY_EXTENSION: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    json: "json",
    md: "markdown",
    mdx: "markdown",
    css: "css",
    scss: "scss",
    html: "html",
    py: "python",
    go: "go",
    rs: "rust",
    yml: "yaml",
    yaml: "yaml",
    sh: "shell",
    sql: "sql",
    env: "plaintext",
    txt: "plaintext",
  };
  return LANGUAGE_BY_EXTENSION[ext] ?? "plaintext";
}

async function hashContent(content: string): Promise<string> {
  const crypto = await import("node:crypto");
  return crypto.createHash("sha256").update(content).digest("hex");
}