import mongoose from "mongoose";
import { detectLanguageFromFilename, isIgnoredRuntimePath } from "@/lib/constants";
import { hashFileContent } from "@/lib/server-context";
import {
  batchEnsureFolders,
  ensureProjectRootFolder,
} from "@/lib/project-starter-files";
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
    .select("name rootFolderId")
    .lean<{ name: string; rootFolderId?: mongoose.Types.ObjectId } | null>();
  const rootFolderId =
    project?.rootFolderId ??
    (await ensureProjectRootFolder(projectId, project?.name ?? "project"))._id;

  if (folderPath === "/" || !folderPath) {
    return rootFolderId;
  }

  const normalized = normalizeVirtualPath(folderPath);
  const folderMap = await batchEnsureFolders(projectId, rootFolderId, [
    normalized,
  ]);
  return folderMap.get(normalized) ?? rootFolderId;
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
    if (existing.contentHash === contentHash && existing.language === language) {
      return { file: existing, action: "updated" };
    }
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

export interface BatchSyncUpsertInput {
  path: string;
  content: string;
  language?: string;
}

export interface BatchSyncResult {
  changedFiles: Array<{
    id: string;
    path: string;
    action: "created" | "updated";
    isDependencyManifest: boolean;
  }>;
  skippedUnchanged: number;
  deletedPaths: string[];
}

/**
 * High-throughput batch file synchronization:
 * - Deduplicates paths
 * - Compares contentHash in a single query to skip unchanged files
 * - Resolves parent folders in a single batch
 * - Applies inserts/updates in one bulkWrite
 */
export async function batchSyncProjectFiles(input: {
  projectId: mongoose.Types.ObjectId;
  projectName: string;
  rootFolderId?: mongoose.Types.ObjectId;
  upserts: BatchSyncUpsertInput[];
  deletes: string[];
}): Promise<BatchSyncResult> {
  const dedupedUpserts = new Map<
    string,
    {
      path: string;
      parentPath: string;
      name: string;
      content: string;
      language: string;
      sizeBytes: number;
      contentHash: string;
    }
  >();

  for (const item of input.upserts) {
    const normalized = normalizeVirtualPath(item.path);
    const segments = normalized.slice(1).split("/");
    const name = segments.pop();
    if (!name) continue;
    const parentPath = segments.length === 0 ? "/" : `/${segments.join("/")}`;
    const content = item.content ?? "";
    dedupedUpserts.set(normalized, {
      path: normalized,
      parentPath,
      name,
      content,
      language: item.language ?? detectLanguageFromFilename(name),
      sizeBytes: Buffer.byteLength(content, "utf8"),
      contentHash: hashFileContent(content),
    });
  }

  const changedFiles: BatchSyncResult["changedFiles"] = [];
  let skippedUnchanged = 0;

  if (dedupedUpserts.size > 0) {
    const paths = Array.from(dedupedUpserts.keys());
    const existingDocs = await ProjectFileModel.find({
      projectId: input.projectId,
      path: { $in: paths },
    })
      .select("_id path type contentHash isDeleted")
      .lean<
        Array<{
          _id: mongoose.Types.ObjectId;
          path: string;
          type: "file" | "folder";
          contentHash?: string;
          isDeleted: boolean;
        }>
      >();

    const existingByPath = new Map(existingDocs.map((doc) => [doc.path, doc]));
    const softDeletedIds: mongoose.Types.ObjectId[] = [];
    const toWrite: Array<{
      entry: NonNullable<ReturnType<typeof dedupedUpserts.get>>;
      existingId?: mongoose.Types.ObjectId;
    }> = [];

    for (const entry of dedupedUpserts.values()) {
      const existing = existingByPath.get(entry.path);
      if (existing?.isDeleted) {
        softDeletedIds.push(existing._id);
        toWrite.push({ entry });
        continue;
      }
      if (existing) {
        if (existing.type === "folder") {
          throw new Error(`A folder already exists at "${entry.path}".`);
        }
        if (existing.contentHash === entry.contentHash) {
          skippedUnchanged += 1;
          continue;
        }
        toWrite.push({ entry, existingId: existing._id });
      } else {
        toWrite.push({ entry });
      }
    }

    if (softDeletedIds.length > 0) {
      await ProjectFileModel.deleteMany({
        _id: { $in: softDeletedIds },
        projectId: input.projectId,
      });
    }

    if (toWrite.length > 0) {
      const rootFolderId =
        input.rootFolderId ??
        (
          await ensureProjectRootFolder(
            input.projectId,
            input.projectName || "project"
          )
        )._id;
      const folderMap = await batchEnsureFolders(
        input.projectId,
        rootFolderId,
        toWrite.map((item) => item.entry.parentPath)
      );

      const bulkOps = toWrite.map(({ entry, existingId }) => {
        if (existingId) {
          return {
            updateOne: {
              filter: { _id: existingId, projectId: input.projectId },
              update: {
                $set: {
                  content: entry.content,
                  sizeBytes: entry.sizeBytes,
                  contentHash: entry.contentHash,
                  language: entry.language,
                },
              },
            },
          };
        }
        return {
          insertOne: {
            document: {
              projectId: input.projectId,
              parentId: folderMap.get(entry.parentPath) ?? rootFolderId,
              name: entry.name,
              path: entry.path,
              type: "file" as const,
              language: entry.language,
              content: entry.content,
              sizeBytes: entry.sizeBytes,
              contentHash: entry.contentHash,
            },
          },
        };
      });

      await ProjectFileModel.bulkWrite(bulkOps, { ordered: false });

      const writtenPaths = toWrite.map((item) => item.entry.path);
      const savedDocs = await ProjectFileModel.find({
        projectId: input.projectId,
        path: { $in: writtenPaths },
        isDeleted: false,
      })
        .select("_id path")
        .lean<Array<{ _id: mongoose.Types.ObjectId; path: string }>>();
      const idByPath = new Map(
        savedDocs.map((doc) => [doc.path, doc._id.toString()])
      );

      for (const { entry, existingId } of toWrite) {
        const baseName = entry.name;
        changedFiles.push({
          id: existingId?.toString() ?? idByPath.get(entry.path) ?? "",
          path: entry.path,
          action: existingId ? "updated" : "created",
          isDependencyManifest:
            baseName === "package.json" || baseName === "package-lock.json",
        });
      }
    }
  }

  const deletedPaths: string[] = [];
  if (input.deletes.length > 0) {
    const normalizedDeletes = Array.from(
      new Set(input.deletes.map((raw) => normalizeVirtualPath(raw)))
    );
    const targets = await ProjectFileModel.find({
      projectId: input.projectId,
      path: { $in: normalizedDeletes },
      isDeleted: false,
    })
      .select("_id type path")
      .lean<
        Array<{
          _id: mongoose.Types.ObjectId;
          type: "file" | "folder";
          path: string;
        }>
      >();

    if (targets.length > 0) {
      const folderConditions = targets
        .filter((t) => t.type === "folder")
        .map((t) => ({
          path: new RegExp(
            `^${t.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`
          ),
        }));
      const targetIds = targets.map((t) => t._id);

      const allMatching =
        folderConditions.length > 0
          ? await ProjectFileModel.find({
              projectId: input.projectId,
              $or: [{ _id: { $in: targetIds } }, ...folderConditions],
            })
              .select("_id path")
              .lean<Array<{ _id: mongoose.Types.ObjectId; path: string }>>()
          : targets.map((t) => ({ _id: t._id, path: t.path }));

      const ids = allMatching.map((m) => m._id);
      if (ids.length > 0) {
        await Promise.all([
          ProjectFileModel.deleteMany({
            _id: { $in: ids },
            projectId: input.projectId,
          }),
          YjsDocumentModel.deleteMany({
            projectId: input.projectId,
            fileId: { $in: ids },
          }),
        ]);
        deletedPaths.push(...allMatching.map((m) => m.path));
      }
    }
  }

  return { changedFiles, skippedUnchanged, deletedPaths };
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
