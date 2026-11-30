import { NextResponse } from "next/server";
import { z } from "zod";
import { isIgnoredRuntimePath } from "@/lib/constants";
import { connectToDatabase } from "@/lib/db";
import {
  deleteProjectEntryByPath,
  normalizeVirtualPath,
  upsertProjectFileByPath,
} from "@/lib/project-fs";
import { canManageFiles } from "@/lib/rbac";
import { recordActivity, resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";

const syncFilesSchema = z.object({
  upserts: z
    .array(
      z.object({
        path: z.string().min(1).max(1024),
        content: z.string().max(1_000_000),
      })
    )
    .max(100)
    .default([]),
  deletes: z.array(z.string().min(1).max(1024)).max(100).default([]),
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

    const changedFiles: Array<{
      id: string;
      path: string;
      action: "created" | "updated";
      isDependencyManifest: boolean;
    }> = [];
    const deletedPaths: string[] = [];

    for (const item of parsed.data.upserts) {
      if (isIgnoredRuntimePath(item.path) || isCredentialPath(item.path)) {
        continue;
      }
      const normalized = normalizeVirtualPath(item.path);
      const { file, action } = await upsertProjectFileByPath({
        projectId: access.project._id,
        path: normalized,
        content: item.content,
      });

      const baseName = normalized.split("/").pop() ?? "";
      changedFiles.push({
        id: file._id.toString(),
        path: normalized,
        action,
        isDependencyManifest:
          baseName === "package.json" || baseName === "package-lock.json",
      });
    }

    for (const rawPath of parsed.data.deletes) {
      if (isIgnoredRuntimePath(rawPath) || isCredentialPath(rawPath)) {
        continue;
      }
      const result = await deleteProjectEntryByPath(
        access.project._id,
        rawPath
      );
      deletedPaths.push(...result.deletedPaths);
    }

    if (changedFiles.some((item) => item.isDependencyManifest)) {
      await recordActivity({
        workspaceId,
        projectId: access.project._id,
        actorId: user.id,
        action: "deps.updated",
        targetType: "file",
        summary: `Updated package manifests via ${parsed.data.source}`,
      });
    }

    return NextResponse.json({
      changedFiles,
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
