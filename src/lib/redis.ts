import Redis, { type RedisOptions } from "ioredis";
import { getServerEnv } from "@/lib/env";
import { getServiceLogger } from "@/lib/logger";

const log = getServiceLogger("redis");

interface RedisCacheState {
  client: Redis | null;
  subscriber: Redis | null;
  initialized: boolean;
}

declare global {
  var __devsyncRedisState: RedisCacheState | undefined;
}

const redisState: RedisCacheState = globalThis.__devsyncRedisState ?? {
  client: null,
  subscriber: null,
  initialized: false,
};
globalThis.__devsyncRedisState = redisState;

function buildRedisOptions(overrides?: Partial<RedisOptions>): RedisOptions {
  return {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy(times) {
      if (times > 10) return null;
      return Math.min(times * 150, 3000);
    },
    ...overrides,
  };
}

export function isRedisConfigured(): boolean {
  try {
    return Boolean(getServerEnv().REDIS_URL);
  } catch {
    return false;
  }
}

export function createRedisConnection(
  overrides?: Partial<RedisOptions>
): Redis | null {
  let redisUrl: string | undefined;
  try {
    redisUrl = getServerEnv().REDIS_URL;
  } catch {
    return null;
  }
  if (!redisUrl) return null;

  const client = new Redis(redisUrl, buildRedisOptions(overrides));
  client.on("error", (err) => {
    log.warn({ err: err.message }, "Redis connection error");
  });
  return client;
}

export function getRedisClient(): Redis | null {
  if (redisState.client) return redisState.client;
  if (redisState.initialized) return null;

  redisState.initialized = true;
  const client = createRedisConnection({
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
  });
  if (!client) return null;

  redisState.client = client;
  return client;
}

export function getRedisKey(suffix: string): string {
  try {
    const prefix = getServerEnv().REDIS_KEY_PREFIX;
    return `${prefix}${suffix}`;
  } catch {
    return `devsync:${suffix}`;
  }
}

export async function cacheGetJson<T>(key: string): Promise<T | null> {
  const client = getRedisClient();
  if (!client || client.status !== "ready") return null;
  try {
    const raw = await client.get(getRedisKey(key));
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function cacheSetJson(
  key: string,
  value: unknown,
  ttlSeconds: number
): Promise<void> {
  const client = getRedisClient();
  if (!client || client.status !== "ready") return;
  try {
    await client.set(
      getRedisKey(key),
      JSON.stringify(value),
      "EX",
      Math.max(1, Math.floor(ttlSeconds))
    );
  } catch {
    // Non-fatal cache write failure
  }
}

export async function cacheDelete(...keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const client = getRedisClient();
  if (!client || client.status !== "ready") return;
  try {
    await client.del(...keys.map((key) => getRedisKey(key)));
  } catch {
    // Non-fatal cache invalidation failure
  }
}

export async function publishProjectEvent(
  projectId: string,
  event: { type: string; payload: Record<string, unknown> }
): Promise<void> {
  const client = getRedisClient();
  if (!client || client.status !== "ready") return;
  try {
    await client.publish(
      getRedisKey("events"),
      JSON.stringify({ projectId, ...event })
    );
  } catch {
    // Non-fatal event publish failure
  }
}

export async function checkRedisConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
}> {
  if (!isRedisConfigured()) {
    return { configured: false, connected: false };
  }
  const client = getRedisClient();
  if (!client) {
    return { configured: true, connected: false, error: "Client unavailable" };
  }
  try {
    const pong = await client.ping();
    return { configured: true, connected: pong === "PONG" };
  } catch (error) {
    return {
      configured: true,
      connected: false,
      error: error instanceof Error ? error.message : "Redis ping failed",
    };
  }
}
