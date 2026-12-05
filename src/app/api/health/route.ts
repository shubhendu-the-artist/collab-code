import { connection } from "next/server";
import { APP_VERSION } from "@/lib/constants";
import { checkDatabaseConnection } from "@/lib/db";
import { getIntegrationStatus } from "@/lib/env";
import { checkRedisConnection } from "@/lib/redis";
import type { HealthStatusPayload } from "@/types/domain";

export async function GET() {
  await connection();

  const integrations = getIntegrationStatus();
  const [dbProbe, redisProbe] = await Promise.all([
    integrations.databaseConfigured
      ? checkDatabaseConnection()
      : Promise.resolve(null),
    integrations.redisConfigured
      ? checkRedisConnection()
      : Promise.resolve(null),
  ]);

  const databaseConnected = dbProbe?.connected;
  const redisConnected = redisProbe?.connected;

  const payload: HealthStatusPayload = {
    status:
      (integrations.databaseConfigured && databaseConnected === false) ||
      (integrations.redisConfigured && redisConnected === false)
        ? "degraded"
        : "ok",
    service: "devsync-web",
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    integrations: {
      ...integrations,
      databaseConnected,
      redisConnected,
    },
  };

  return Response.json(payload, { status: 200 });
}
