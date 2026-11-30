import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { LoadingState } from "@/components/feedback/loading-state";
import { EditorWorkspaceShell } from "@/components/workspace/editor-workspace-shell";
import { requirePageUser } from "@/lib/session";
import { connectToDatabase } from "@/lib/db";
import { ProjectModel } from "@/models/project.model";

export const metadata: Metadata = {
  title: "IDE Workspace",
  description:
    "DevSync collaborative Monaco editor, team chat, and Nemotron AI workspace.",
};

async function WorkspaceContainer({
  searchParams,
}: {
  searchParams: Promise<{ workspaceId?: string; projectId?: string }>;
}) {
  await connection();
  const currentUser = await requirePageUser("/workspace");
  const { workspaceId, projectId } = await searchParams;

  let projectName: string | undefined;

  if (projectId) {
    try {
      await connectToDatabase();
      const project = await ProjectModel.findById(projectId).lean();
      if (project) {
        projectName = project.name;
      }
    } catch {
      // DB unavailable; fall back to no project name
    }
  }

  return (
    <EditorWorkspaceShell
      currentUser={currentUser}
      workspaceId={workspaceId}
      projectId={projectId}
      projectName={projectName}
    />
  );
}

export default function WorkspacePage({
  searchParams,
}: {
  searchParams: Promise<{ workspaceId?: string; projectId?: string }>;
}) {
  return (
    <Suspense fallback={<LoadingState label="Authenticating workspace..." />}>
      <WorkspaceContainer searchParams={searchParams} />
    </Suspense>
  );
}
