import { Suspense } from "react";
import type { Metadata } from "next";
import { LoadingState } from "@/components/feedback/loading-state";
import { EditorWorkspaceShell } from "@/components/workspace/editor-workspace-shell";
import { requirePageUser } from "@/lib/session";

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
  const currentUser = await requirePageUser("/workspace");
  const { workspaceId, projectId } = await searchParams;
  return (
    <EditorWorkspaceShell
      currentUser={currentUser}
      workspaceId={workspaceId}
      projectId={projectId}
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
