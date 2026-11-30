import mongoose from "mongoose";
import { detectLanguageFromFilename, isIgnoredRuntimePath } from "@/lib/constants";
import { hashFileContent } from "@/lib/server-context";
import { ensureProjectRootFolder } from "@/lib/project-starter-files";
import { ProjectFileModel, type IProjectFile } from "@/models/project-file.model";
import { ProjectModel } from "@/models/project.model";
import { YjsDocumentModel } from "@/models/yjs-document.model";

export function normalizeVirtualPath(rawPath: string): string {
  if (!rawPath || rawPath.includes("\\") || rawPath.includes("\0")) {
    throw new Error("Invalid file path: forward slashes only.");
  }
  const trimmed = rawPath.trim();
  const normalized = `/${trimmed.replace(/^\/+/, "").replace(/\/+$/, "")}`;
  const segments = normalized.slice(1).split("/").filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment === "." || segment === ".." || segment.length > 255
    )
  ) {
    throw new Error("Invalid file path segments.");
  }
  if (isIgnoredRuntimePath(normalized)) {
    throw new Error("Runtime and build directories are excluded from project storage.");
  }
  return normalized;
}

export async function ensureParentFolders(
  projectId: mongoose.Types.ObjectId,
  folderPath: string
): Promise<mongoose.Types.ObjectId> {
  const project = await ProjectModel.findById(projectId)
    .select("name")
    .lean<{ name: string } | null>();
  const rootFolder = await ensureProjectRootFolder(
    projectId,
    project?.name ?? "project"
  );

  if (folderPath === "/" || !folderPath) {
    return rootFolder._id;
  }

  const normalized = normalizeVirtualPath(folderPath);
  const segments = normalized.slice(1).split("/").filter(Boolean);
  let parentId = rootFolder._id;
  let currentPath = "";

  for (const name of segments) {
    currentPath += `/${name}`;
    await ProjectFileModel.deleteMany({
      projectId,
      path: currentPath,
      isDeleted: true,
    });
    let folder = await ProjectFileModel.findOne({
      projectId,
      path: currentPath,
    });
    if (folder && folder.type !== "folder") {
      throw new Error(`Parent path "${currentPath}" is an existing file.`);
    }
    if (!folder) {
      folder = await ProjectFileModel.create({
        projectId,
        parentId,
        name,
        path: currentPath,
        type: "folder",
        content: "",
        sizeBytes: 0,
      });
    }
    parentId = folder._id;
  }

  return parentId;
}

export async function upsertProjectFileByPath(input: {
  projectId: mongoose.Types.ObjectId;
  path: string;
  content: string;
  language?: string;
}): Promise<{ file: IProjectFile; action: "created" | "updated" }> {
  const normalized = normalizeVirtualPath(input.path);
  const segments = normalized.slice(1).split("/");
  const name = segments.pop();
  if (!name) {
    throw new Error("File name is required.");
  }

  const parentFolderPath =
    segments.length === 0 ? "/" : `/${segments.join("/")}`;
  const parentId = await ensureParentFolders(input.projectId, parentFolderPath);

  await ProjectFileModel.deleteMany({
    projectId: input.projectId,
    path: normalized,
    isDeleted: true,
  });

  const existing = await ProjectFileModel.findOne({
    projectId: input.projectId,
    path: normalized,
  });

  if (existing && existing.type === "folder") {
    throw new Error(`A folder already exists at "${normalized}".`);
  }

  const sizeBytes = Buffer.byteLength(input.content, "utf8");
  const contentHash = hashFileContent(input.content);
  const language = input.language ?? detectLanguageFromFilename(name);

  if (existing) {
    existing.content = input.content;
    existing.sizeBytes = sizeBytes;
    existing.contentHash = contentHash;
    existing.language = language;
    await existing.save();
    return { file: existing, action: "updated" };
  }

  const created = await ProjectFileModel.create({
    projectId: input.projectId,
    parentId,
    name,
    path: normalized,
    type: "file",
    language,
    content: input.content,
    sizeBytes,
    contentHash,
  });

  return { file: created, action: "created" };
}

export async function deleteProjectEntryByPath(
  projectId: mongoose.Types.ObjectId,
  rawPath: string
): Promise<{ deletedCount: number; deletedPaths: string[] }> {
  const normalized = normalizeVirtualPath(rawPath);
  const target = await ProjectFileModel.findOne({
    projectId,
    path: normalized,
    isDeleted: false,
  }).lean<{ _id: mongoose.Types.ObjectId; type: "file" | "folder"; path: string } | null>();

  if (!target) {
    return { deletedCount: 0, deletedPaths: [] };
  }

  const escapedPrefix = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter =
    target.type === "folder"
      ? {
          projectId,
          $or: [{ _id: target._id }, { path: new RegExp(`^${escapedPrefix}/`) }],
        }
      : { _id: target._id, projectId };

  const matching = await ProjectFileModel.find(filter)
    .select("_id path")
    .lean<Array<{ _id: mongoose.Types.ObjectId; path: string }>>();

  const ids = matching.map((item) => item._id);
  if (ids.length > 0) {
    await Promise.all([
      ProjectFileModel.deleteMany({ _id: { $in: ids }, projectId }),
      YjsDocumentModel.deleteMany({ projectId, fileId: { $in: ids } }),
    ]);
  }

  return {
    deletedCount: matching.length,
    deletedPaths: matching.map((item) => item.path),
  };
}
