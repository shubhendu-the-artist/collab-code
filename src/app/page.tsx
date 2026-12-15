import { Suspense } from "react";
import { connection } from "next/server";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { LoadingState } from "@/components/feedback/loading-state";
import { checkDatabaseConnection } from "@/lib/db";
import { getIntegrationStatus } from "@/lib/env";
import { getCurrentUser } from "@/lib/session";

async function DashboardContainer() {
  await connection();
  const [currentUser, integrations] = await Promise.all([
    getCurrentUser(),
    Promise.resolve(getIntegrationStatus()),
  ]);

  let databaseConnected: boolean | undefined;
  if (integrations.databaseConfigured) {
    const dbProbe = await checkDatabaseConnection();
    databaseConnected = dbProbe.connected;
  }

  return (
    <DashboardShell
      currentUser={currentUser}
      integrations={{
        ...integrations,
        databaseConnected,
      }}
    />
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={<LoadingState fullScreen label="Loading DevSync dashboard..." />}
    >
      <DashboardContainer />
    </Suspense>
  );
}
