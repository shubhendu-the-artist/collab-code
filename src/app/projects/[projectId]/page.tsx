import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { LoadingState } from "@/components/feedback/loading-state";
import { EditorWorkspaceShell } from "@/components/workspace/editor-workspace-shell";
import { requirePageUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Project IDE",
  description: "DevSync collaborative project editor, team chat, and AI assistant.",
};

async function ProjectContainer({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  await connection();
  const { projectId } = await params;
  const currentUser = await requirePageUser(`/projects/${projectId}`);
  return <EditorWorkspaceShell currentUser={currentUser} projectId={projectId} />;
}

export default function ProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return (
    <Suspense fallback={<LoadingState fullScreen label="Launching project IDE..." />}>
      <ProjectContainer params={params} />
    </Suspense>
  );
}
