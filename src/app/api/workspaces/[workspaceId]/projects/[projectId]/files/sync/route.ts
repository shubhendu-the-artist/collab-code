import { NextResponse } from "next/server";
import { z } from "zod";
import { isIgnoredRuntimePath } from "@/lib/constants";
import { connectToDatabase } from "@/lib/db";
import { computeDependenciesHash } from "@/lib/deps-hash";
import { batchSyncProjectFiles } from "@/lib/project-fs";
import { enqueueBackgroundJob } from "@/lib/queue";
import { canManageFiles } from "@/lib/rbac";
import { publishProjectEvent } from "@/lib/redis";
import { recordActivity, resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { ProjectFileModel } from "@/models/project-file.model";
import { ProjectModel } from "@/models/project.model";

const syncFilesSchema = z.object({
  upserts: z
    .array(
      z.object({
        path: z.string().min(1).max(1024),
        content: z.string().max(1_000_000),
      })
    )
    .max(200)
    .default([]),
  deletes: z.array(z.string().min(1).max(1024)).max(200).default([]),
  source: z.enum(["webcontainer", "editor", "ai-agent"]).default("webcontainer"),
});

function isCredentialPath(filePath: string): boolean {
  const filename = filePath.split("/").pop()?.toLowerCase() ?? "";
  return (
    filename.startsWith(".env") ||
    /\.(?:pem|p12|pfx|key|keystore)$/i.test(filename) ||
    [".npmrc", ".pypirc", "id_rsa", "id_ed25519"].includes(filename)
  );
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
      { error: "Insufficient permissions to sync project files" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = syncFilesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const filteredUpserts = parsed.data.upserts.filter(
      (item) => !isIgnoredRuntimePath(item.path) && !isCredentialPath(item.path)
    );
    const filteredDeletes = parsed.data.deletes.filter(
      (rawPath) =>
        !isIgnoredRuntimePath(rawPath) && !isCredentialPath(rawPath)
    );

    const { changedFiles, skippedUnchanged, deletedPaths } =
      await batchSyncProjectFiles({
        projectId: access.project._id,
        projectName: access.project.name,
        rootFolderId: access.project.rootFolderId,
        upserts: filteredUpserts,
        deletes: filteredDeletes,
      });

    if (changedFiles.some((item) => item.isDependencyManifest)) {
      const manifests = await ProjectFileModel.find({
        projectId: access.project._id,
        path: { $in: ["/package.json", "/package-lock.json"] },
        type: "file",
        isDeleted: false,
      })
        .select("path content")
        .lean<Array<{ path: string; content?: string }>>();

      const pkg = manifests.find((m) => m.path === "/package.json")?.content;
      const lock = manifests.find(
        (m) => m.path === "/package-lock.json"
      )?.content;
      const depsHash = computeDependenciesHash(pkg, lock);
      if (depsHash) {
        await ProjectModel.updateOne(
          { _id: access.project._id },
          { $set: { depsHash } }
        );
      }

      await recordActivity({
        workspaceId,
        projectId: access.project._id,
        actorId: user.id,
        action: "deps.updated",
        targetType: "file",
        summary: `Updated package manifests via ${parsed.data.source}`,
      });
    }

    if (changedFiles.length > 0 || deletedPaths.length > 0) {
      void enqueueBackgroundJob(
        { name: "ai.refresh-summary", data: { projectId } },
        { jobId: `ai-summary-${projectId}`, delay: 1000 }
      );
      void publishProjectEvent(projectId, {
        type: "files:changed",
        payload: {
          paths: changedFiles.map((c) => c.path),
          deletedPaths,
          updatedByUserId: user.id,
          updatedByName: user.name,
          source: parsed.data.source,
          timestamp: new Date().toISOString(),
        },
      });
    }

    return NextResponse.json({
      changedFiles,
      skippedUnchanged,
      deletedPaths,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to sync project files",
      },
      { status: 400 }
    );
  }
}
