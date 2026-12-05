import { Queue, type ConnectionOptions } from "bullmq";
import { getServerEnv } from "@/lib/env";
import { getServiceLogger } from "@/lib/logger";
import { createRedisConnection, isRedisConfigured } from "@/lib/redis";

const log = getServiceLogger("queue");

export const DEVSYNC_QUEUE_NAME = "devsync-tasks";

export type DevsyncJobPayload =
  | {
      name: "activity.record";
      data: {
        workspaceId: string;
        projectId?: string;
        actorId: string;
        action: string;
        targetType: "workspace" | "project" | "file" | "group" | "member" | "ai";
        targetId?: string;
        summary: string;
        metadata?: Record<string, unknown>;
      };
    }
  | {
      name: "ai.refresh-summary";
      data: {
        projectId: string;
      };
    }
  | {
      name: "project.cleanup";
      data: {
        projectId: string;
      };
    };

declare global {
  var __devsyncQueue: Queue | null | undefined;
}

export function getBullmqConnection(): ConnectionOptions | null {
  const redis = createRedisConnection({ maxRetriesPerRequest: null });
  return redis as unknown as ConnectionOptions | null;
}

export function getTaskQueue(): Queue | null {
  if (!isRedisConfigured()) return null;
  if (globalThis.__devsyncQueue !== undefined) {
    return globalThis.__devsyncQueue;
  }

  const connection = getBullmqConnection();
  if (!connection) {
    globalThis.__devsyncQueue = null;
    return null;
  }

  let prefix = "devsync:";
  try {
    prefix = getServerEnv().REDIS_KEY_PREFIX;
  } catch {
    prefix = "devsync:";
  }

  const queue = new Queue(DEVSYNC_QUEUE_NAME, {
    connection,
    prefix: `${prefix}bull`,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 100 },
    },
  });

  queue.on("error", (err) => {
    log.warn({ err: err.message }, "BullMQ queue error");
  });

  globalThis.__devsyncQueue = queue;
  return queue;
}

export async function enqueueBackgroundJob(
  job: DevsyncJobPayload,
  opts?: { jobId?: string; delay?: number }
): Promise<boolean> {
  const queue = getTaskQueue();
  if (!queue) return false;
  try {
    await queue.add(job.name, job.data, {
      jobId: opts?.jobId,
      delay: opts?.delay,
    });
    return true;
  } catch (err) {
    log.warn(
      { err: err instanceof Error ? err.message : String(err), job: job.name },
      "Failed to enqueue job"
    );
    return false;
  }
}
