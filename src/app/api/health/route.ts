import { connection } from "next/server";
import { APP_VERSION } from "@/lib/constants";
import { checkDatabaseConnection } from "@/lib/db";
import { getIntegrationStatus } from "@/lib/env";
import type { HealthStatusPayload } from "@/types/domain";

export async function GET() {
  await connection();

  const integrations = getIntegrationStatus();
  let databaseConnected: boolean | undefined;

  if (integrations.databaseConfigured) {
    const probe = await checkDatabaseConnection();
    databaseConnected = probe.connected;
  }

  const payload: HealthStatusPayload = {
    status:
      integrations.databaseConfigured && databaseConnected === false
        ? "degraded"
        : "ok",
    service: "devsync-web",
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    integrations: {
      ...integrations,
      databaseConnected,
    },
  };

  return Response.json(payload, { status: 200 });
}
