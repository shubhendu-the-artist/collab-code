import { loadEnvConfig } from "@next/env";
import { createHash } from "node:crypto";
import { Server } from "@hocuspocus/server";
import * as Y from "yjs";
import { verifyCollabToken, type CollabTokenPayload } from "../src/lib/collab-token";
import { isIgnoredRuntimePath } from "../src/lib/constants";
import { connectToDatabase } from "../src/lib/db";
import { getServerEnv } from "../src/lib/env";
import { getServiceLogger } from "../src/lib/logger";
import { enqueueBackgroundJob } from "../src/lib/queue";
import { canManageFiles } from "../src/lib/rbac";
import { createRedisConnection, getRedisKey } from "../src/lib/redis";
import { resolveProjectRole } from "../src/lib/server-context";
import { ProjectFileModel } from "../src/models/project-file.model";
import { YjsDocumentModel } from "../src/models/yjs-document.model";

loadEnvConfig(process.cwd());

const log = getServiceLogger("hocuspocus");

interface CollabConnectionContext {
  user: CollabTokenPayload;
  projectId: string;
  fileId: string;
}

const DOC_NAME_REGEX = /^project:([a-f\d]{24}):file:([a-f\d]{24})$/i;
const INSTANCE_ID = `${process.pid}-${Math.random().toString(36).slice(2, 8)}`;

function parseDocumentName(docName: string): {
  projectId: string;
  fileId: string;
} | null {
  const match = DOC_NAME_REGEX.exec(docName);
  if (!match) return null;
  return { projectId: match[1], fileId: match[2] };
}

const env = getServerEnv();
const lastSavedHashByDoc = new Map<string, string>();

const redisPub = createRedisConnection();
const redisSub = createRedisConnection();

const server = new Server<CollabConnectionContext>({
  port: env.HOCUSPOCUS_PORT,
  debounce: 1000,
  maxDebounce: 5000,
  flushDelay: 0,
  unloadImmediately: false,
  quiet: true,

  async onAuthenticate(data) {
    const payload = verifyCollabToken(data.token);
    if (!payload) {
      throw new Error("Unauthorized collaboration token");
    }

    const parsedDoc = parseDocumentName(data.documentName);
    if (!parsedDoc || parsedDoc.projectId !== payload.projectId) {
      throw new Error("Document access denied");
    }

    const role = await resolveProjectRole(payload.projectId, payload.userId);
    if (!role) {
      throw new Error("Project access denied");
    }

    if (!canManageFiles(role)) {
      data.connectionConfig.readOnly = true;
    }

    return {
      user: { ...payload, role },
      projectId: parsedDoc.projectId,
      fileId: parsedDoc.fileId,
    };
  },

  async beforeHandleMessage(data) {
    const role = await resolveProjectRole(
      data.context.projectId,
      data.context.user.userId
    );
    if (!role || role !== data.context.user.role) {
      throw new Error("Project access changed; reconnect to apply permissions");
    }
  },

  async onLoadDocument(data) {
    const parsedDoc = parseDocumentName(data.documentName);
    if (!parsedDoc) {
      throw new Error("Invalid document name");
    }

    await connectToDatabase();

    const file = await ProjectFileModel.findOne({
      _id: parsedDoc.fileId,
      projectId: parsedDoc.projectId,
      type: "file",
      isDeleted: false,
    })
      .select("path content contentHash")
      .lean<{ path: string; content?: string; contentHash?: string } | null>();

    if (!file || isIgnoredRuntimePath(file.path)) {
      throw new Error("Only active source files can be synchronized");
    }

    const persisted = await YjsDocumentModel.findOne({
      docName: data.documentName,
    })
      .select("state")
      .lean<{ state: Buffer } | null>();

    if (persisted?.state) {
      const update = new Uint8Array(persisted.state);
      Y.applyUpdate(data.document, update);
      const currentHash = createHash("sha256")
        .update(data.document.getText("monaco").toString(), "utf8")
        .digest("hex");
      lastSavedHashByDoc.set(data.documentName, currentHash);
      return data.document;
    }

    if (file.content) {
      const ytext = data.document.getText("monaco");
      if (ytext.length === 0) {
        ytext.insert(0, file.content);
      }
      if (file.contentHash) {
        lastSavedHashByDoc.set(data.documentName, file.contentHash);
      }
    }

    return data.document;
  },

  async onChange(data) {
    if (!redisPub) return;
    const origin = data.transactionOrigin as { source?: string } | undefined;
    if (origin?.source === "redis") return;

    const payload = JSON.stringify({
      instanceId: INSTANCE_ID,
      documentName: data.documentName,
      updateBase64: Buffer.from(data.update).toString("base64"),
    });
    void redisPub
      .publish(getRedisKey(`yjs:${data.documentName}`), payload)
      .catch(() => {});
  },

  async onStoreDocument(data) {
    const parsedDoc = parseDocumentName(data.documentName);
    if (!parsedDoc) return;

    await connectToDatabase();

    const textContent = data.document.getText("monaco").toString();
    const contentHash = createHash("sha256")
      .update(textContent, "utf8")
      .digest("hex");

    // Skip database write if content hasn't changed since last persist
    if (lastSavedHashByDoc.get(data.documentName) === contentHash) {
      return;
    }

    const state = Buffer.from(Y.encodeStateAsUpdate(data.document));
    const sizeBytes = Buffer.byteLength(textContent, "utf8");
    const updatedBy = data.lastContext?.user?.userId;

    await Promise.all([
      YjsDocumentModel.findOneAndUpdate(
        { docName: data.documentName },
        {
          $set: {
            projectId: parsedDoc.projectId,
            fileId: parsedDoc.fileId,
            docName: data.documentName,
            state,
            ...(updatedBy ? { updatedBy } : {}),
          },
          $inc: { version: 1 },
        },
        { upsert: true, returnDocument: "after" }
      ),
      ProjectFileModel.updateOne(
        {
          _id: parsedDoc.fileId,
          projectId: parsedDoc.projectId,
          type: "file",
          isDeleted: false,
        },
        {
          $set: {
            content: textContent,
            sizeBytes,
            contentHash,
          },
        }
      ),
    ]);

    lastSavedHashByDoc.set(data.documentName, contentHash);
    void enqueueBackgroundJob(
      {
        name: "ai.refresh-summary",
        data: { projectId: parsedDoc.projectId },
      },
      { jobId: `ai-summary-${parsedDoc.projectId}`, delay: 5000 }
    );
  },

  async afterUnloadDocument(data) {
    lastSavedHashByDoc.delete(data.documentName);
  },
});

if (redisSub) {
  const pattern = getRedisKey("yjs:*");
  void redisSub.psubscribe(pattern).catch((err) => {
    log.warn({ err: err.message }, "Failed to subscribe to Redis Yjs channel");
  });

  redisSub.on("pmessage", (_pattern, _channel, raw) => {
    try {
      const msg = JSON.parse(raw) as {
        instanceId?: string;
        documentName?: string;
        updateBase64?: string;
      };
      if (
        !msg.documentName ||
        !msg.updateBase64 ||
        msg.instanceId === INSTANCE_ID
      ) {
        return;
      }
      const doc = server.hocuspocus.documents.get(msg.documentName);
      if (!doc) return;
      const update = new Uint8Array(Buffer.from(msg.updateBase64, "base64"));
      Y.applyUpdate(doc, update, { source: "redis" });
    } catch {
      // Ignore malformed pub/sub message
    }
  });
}

const shutdown = async () => {
  log.info("Flushing pending stores and shutting down Hocuspocus...");
  server.hocuspocus.flushPendingStores();
  await server.destroy();
  redisPub?.disconnect();
  redisSub?.disconnect();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

server.listen().then(() => {
  log.info(
    { port: env.HOCUSPOCUS_PORT, redisPubSub: Boolean(redisPub && redisSub) },
    `DevSync Collab Hocuspocus listening on ws://localhost:${env.HOCUSPOCUS_PORT}`
  );
});
