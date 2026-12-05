import { z } from "zod";
import { DEFAULT_NVIDIA_BASE_URL, DEFAULT_NVIDIA_MODEL_ID } from "./constants";

const optionalNonEmptyString = z
  .string()
  .trim()
  .optional()
  .transform((value) => (value && value.length > 0 ? value : undefined));

const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: optionalNonEmptyString,
  NEXT_PUBLIC_HOCUSPOCUS_URL: optionalNonEmptyString,
  NEXT_PUBLIC_SOCKET_URL: optionalNonEmptyString,
});

const serverEnvSchema = publicEnvSchema.extend({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  MONGODB_URI: optionalNonEmptyString,
  AUTH_SECRET: optionalNonEmptyString,
  AUTH_URL: optionalNonEmptyString,
  HOCUSPOCUS_PORT: z.coerce.number().int().positive().default(1234),
  SOCKET_PORT: z.coerce.number().int().positive().default(3001),
  COLLAB_INTERNAL_SECRET: optionalNonEmptyString,
  REDIS_URL: optionalNonEmptyString,
  REDIS_KEY_PREFIX: optionalNonEmptyString.transform(
    (value) => value ?? "devsync:"
  ),
  BULLMQ_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  NVIDIA_API_BASE_URL: optionalNonEmptyString.transform(
    (value) => value ?? DEFAULT_NVIDIA_BASE_URL
  ),
  NVIDIA_API_KEY: optionalNonEmptyString,
  NVIDIA_MODEL_ID: optionalNonEmptyString.transform(
    (value) => value ?? DEFAULT_NVIDIA_MODEL_ID
  ),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(60000),
  AI_MAX_CONTEXT_FILES: z.coerce.number().int().positive().default(25),
  AI_CONTEXT_CACHE_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(300),
  AI_CONTEXT_CHAR_BUDGET: z.coerce.number().int().positive().default(24000),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function getPublicEnv(): PublicEnv {
  return publicEnvSchema.parse({
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_HOCUSPOCUS_URL: process.env.NEXT_PUBLIC_HOCUSPOCUS_URL,
    NEXT_PUBLIC_SOCKET_URL: process.env.NEXT_PUBLIC_SOCKET_URL,
  });
}

export function getServerEnv(): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error(
      "getServerEnv() cannot be called in the browser. Server secrets must stay on the server."
    );
  }

  return serverEnvSchema.parse({
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_HOCUSPOCUS_URL: process.env.NEXT_PUBLIC_HOCUSPOCUS_URL,
    NEXT_PUBLIC_SOCKET_URL: process.env.NEXT_PUBLIC_SOCKET_URL,
    MONGODB_URI: process.env.MONGODB_URI,
    AUTH_SECRET: process.env.AUTH_SECRET,
    AUTH_URL: process.env.AUTH_URL,
    HOCUSPOCUS_PORT: process.env.HOCUSPOCUS_PORT,
    SOCKET_PORT: process.env.SOCKET_PORT,
    COLLAB_INTERNAL_SECRET: process.env.COLLAB_INTERNAL_SECRET,
    REDIS_URL: process.env.REDIS_URL,
    REDIS_KEY_PREFIX: process.env.REDIS_KEY_PREFIX,
    BULLMQ_CONCURRENCY: process.env.BULLMQ_CONCURRENCY,
    LOG_LEVEL: process.env.LOG_LEVEL,
    NVIDIA_API_BASE_URL:
      process.env.NVIDIA_API_BASE_URL || process.env.NVIDIA_BASE_URL,
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
    NVIDIA_MODEL_ID:
      process.env.NVIDIA_MODEL_ID || process.env.NVIDIA_MODEL,
    AI_REQUEST_TIMEOUT_MS: process.env.AI_REQUEST_TIMEOUT_MS,
    AI_MAX_CONTEXT_FILES: process.env.AI_MAX_CONTEXT_FILES,
    AI_CONTEXT_CACHE_TTL_SECONDS: process.env.AI_CONTEXT_CACHE_TTL_SECONDS,
    AI_CONTEXT_CHAR_BUDGET: process.env.AI_CONTEXT_CHAR_BUDGET,
  });
}

export function getIntegrationStatus() {
  const env = getServerEnv();
  return {
    databaseConfigured: Boolean(env.MONGODB_URI),
    authConfigured: Boolean(env.AUTH_SECRET),
    aiConfigured: Boolean(env.NVIDIA_API_KEY),
    collabConfigured: Boolean(env.COLLAB_INTERNAL_SECRET),
    redisConfigured: Boolean(env.REDIS_URL),
  };
}
