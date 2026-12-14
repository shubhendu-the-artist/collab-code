import { loadEnvConfig } from "@next/env";
import { Worker } from "bullmq";
import mongoose from "mongoose";
import { buildAndCacheProjectSummary } from "../src/lib/ai-context";
import { connectToDatabase } from "../src/lib/db";
import { getServerEnv } from "../src/lib/env";
import { getServiceLogger } from "../src/lib/logger";
import {
  DEVSYNC_QUEUE_NAME,
  getBullmqConnection,
  type DevsyncJobPayload,
} from "../src/lib/queue";
import { ActivityModel } from "../src/models/activity.model";
import { ProjectFileModel } from "../src/models/project-file.model";
import { YjsDocumentModel } from "../src/models/yjs-document.model";

loadEnvConfig(process.cwd());

const log = getServiceLogger("worker");

async function startWorker() {
  const env = getServerEnv();
  const connection = getBullmqConnection();
  if (!connection) {
    log.warn("REDIS_URL is not configured; BullMQ worker cannot start.");
    process.exit(0);
  }

  await connectToDatabase();

  const worker = new Worker(
    DEVSYNC_QUEUE_NAME,
    async (job) => {
      const name = job.name as DevsyncJobPayload["name"];
      if (name === "activity.record") {
        const data = job.data as Extract<
          DevsyncJobPayload,
          { name: "activity.record" }
        >["data"];
        await ActivityModel.create(data);
        return { recorded: true };
      }

      if (name === "ai.refresh-summary") {
        const data = job.data as Extract<
          DevsyncJobPayload,
          { name: "ai.refresh-summary" }
        >["data"];
        const summary = await buildAndCacheProjectSummary(data.projectId);
        return { refreshed: Boolean(summary), treeHash: summary?.treeHash };
      }

      if (name === "project.cleanup") {
        const data = job.data as Extract<
          DevsyncJobPayload,
          { name: "project.cleanup" }
        >["data"];
        if (mongoose.Types.ObjectId.isValid(data.projectId)) {
          const activeIds = await ProjectFileModel.find({
            projectId: data.projectId,
            isDeleted: false,
            type: "file",
          }).distinct("_id");
          await Promise.all([
            ProjectFileModel.deleteMany({
              projectId: data.projectId,
              isDeleted: true,
            }),
            YjsDocumentModel.deleteMany({
              projectId: data.projectId,
              fileId: { $nin: activeIds },
            }),
          ]);
        }
        return { cleaned: true };
      }

      return { ignored: true };
    },
    {
      connection,
      prefix: `${env.REDIS_KEY_PREFIX}bull`,
      concurrency: env.BULLMQ_CONCURRENCY,
    }
  );

  worker.on("failed", (job, err) => {
    log.error(
      { jobId: job?.id, name: job?.name, err: err.message },
      "Background job failed"
    );
  });

  const shutdown = async () => {
    log.info("Shutting down BullMQ worker...");
    await worker.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  log.info(
    { queue: DEVSYNC_QUEUE_NAME, concurrency: env.BULLMQ_CONCURRENCY },
    "DevSync BullMQ worker started"
  );
}

void startWorker();
