import { Types } from "mongoose";
import { hashFileContent } from "@/lib/server-context";
import { detectLanguageFromFilename, isIgnoredRuntimePath } from "@/lib/constants";
import {
  buildTemplateFiles,
  getTemplateMetadata,
  type TemplateFileSpec,
} from "@/lib/project-templates";
import { ProjectFileModel } from "@/models/project-file.model";
import type {
  ProjectLanguageVariant,
  ProjectTemplateId,
} from "@/types/domain";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

export function getProjectStarterFiles(
  projectName: string,
  templateId: ProjectTemplateId = "static-html",
  variant?: ProjectLanguageVariant
): TemplateFileSpec[] {
  return buildTemplateFiles(templateId, projectName, variant);
}

export async function ensureProjectRootFolder(
  projectId: Types.ObjectId,
  projectName: string
) {
  try {
    const rootFolder = await ProjectFileModel.findOneAndUpdate(
      { projectId, path: "/", type: "folder" },
      {
        $set: { isDeleted: false },
        $unset: { deletedAt: 1 },
        $setOnInsert: {
          projectId,
          name: projectName,
          path: "/",
          type: "folder",
          content: "",
          sizeBytes: 0,
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    if (!rootFolder) {
      throw new Error("Failed to create project root folder");
    }
    return rootFolder;
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const rootFolder = await ProjectFileModel.findOne({
      projectId,
      path: "/",
      type: "folder",
    });
    if (!rootFolder) throw error;
    return rootFolder;
  }
}

export async function writeTemplateFilesToProject(
  projectId: Types.ObjectId,
  projectName: string,
  files: TemplateFileSpec[]
) {
  const rootFolder = await ensureProjectRootFolder(projectId, projectName);
  const folderIdByPath = new Map<string, Types.ObjectId>([
    ["/", rootFolder._id],
  ]);

  const ensureFolder = async (folderPath: string): Promise<Types.ObjectId> => {
    const cached = folderIdByPath.get(folderPath);
    if (cached) return cached;

    const clean = folderPath.replace(/\/+$/, "");
    const parts = clean.split("/").filter(Boolean);
    if (parts.length === 0) return rootFolder._id;

    const name = parts[parts.length - 1];
    const parentPath =
      parts.length === 1 ? "/" : `/${parts.slice(0, -1).join("/")}`;
    const parentId = await ensureFolder(parentPath);

    let folder = await ProjectFileModel.findOne({
      projectId,
      path: clean,
    });
    if (folder?.isDeleted) {
      await ProjectFileModel.deleteOne({ _id: folder._id });
      folder = null;
    }
    if (!folder) {
      try {
        folder = await ProjectFileModel.create({
          projectId,
          parentId,
          name,
          path: clean,
          type: "folder",
          content: "",
          sizeBytes: 0,
        });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        folder = await ProjectFileModel.findOne({ projectId, path: clean });
      }
    }
    if (!folder) {
      throw new Error(`Failed to initialize folder ${clean}`);
    }
    folderIdByPath.set(clean, folder._id);
    return folder._id;
  };

  for (const file of files) {
    const normalizedPath = `/${file.path.replace(/^\/+/, "")}`;
    if (isIgnoredRuntimePath(normalizedPath)) continue;

    const segments = normalizedPath.slice(1).split("/").filter(Boolean);
    const name = segments.pop();
    if (!name) continue;

    const parentPath =
      segments.length === 0 ? "/" : `/${segments.join("/")}`;
    const parentId = await ensureFolder(parentPath);

    await ProjectFileModel.deleteMany({
      projectId,
      path: normalizedPath,
      isDeleted: true,
    });

    const content = file.content ?? "";
    const language = file.language ?? detectLanguageFromFilename(name);
    const sizeBytes = Buffer.byteLength(content, "utf8");
    const contentHash = hashFileContent(content);

    try {
      await ProjectFileModel.updateOne(
        { projectId, path: normalizedPath },
        {
          $setOnInsert: {
            projectId,
            parentId,
            name,
            path: normalizedPath,
            type: "file",
            language,
            content,
            sizeBytes,
            contentHash,
          },
        },
        { upsert: true }
      );
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
  }

  return rootFolder;
}

export async function ensureProjectStarterFiles(
  projectId: Types.ObjectId,
  projectName: string,
  options?: {
    template?: ProjectTemplateId;
    languageVariant?: ProjectLanguageVariant;
    isEmpty?: boolean;
    customFiles?: TemplateFileSpec[];
  }
) {
  const rootFolder = await ensureProjectRootFolder(projectId, projectName);
  if (options?.isEmpty) {
    return rootFolder;
  }

  const existingChildrenCount = await ProjectFileModel.countDocuments({
    projectId,
    path: { $ne: "/" },
    isDeleted: false,
  });
  if (existingChildrenCount > 0) {
    return rootFolder;
  }

  if (options?.customFiles && options.customFiles.length > 0) {
    return writeTemplateFilesToProject(
      projectId,
      projectName,
      options.customFiles
    );
  }

  const templateId = options?.template ?? "static-html";
  const meta = getTemplateMetadata(templateId);
  const files = buildTemplateFiles(
    templateId,
    projectName,
    options?.languageVariant ?? meta.defaultVariant
  );
  return writeTemplateFilesToProject(projectId, projectName, files);
}
