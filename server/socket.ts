import { loadEnvConfig } from "@next/env";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { verifyCollabToken, type CollabTokenPayload } from "../src/lib/collab-token";
import { isIgnoredRuntimePath } from "../src/lib/constants";
import { connectToDatabase } from "../src/lib/db";
import { getServerEnv } from "../src/lib/env";
import { getServiceLogger } from "../src/lib/logger";
import { canManageFiles, canWriteProject } from "../src/lib/rbac";
import { createRedisConnection, getRedisKey } from "../src/lib/redis";
import { resolveProjectRole } from "../src/lib/server-context";
import { MessageModel } from "../src/models/message.model";

loadEnvConfig(process.cwd());

const log = getServiceLogger("socket");

interface SocketAuthData {
  user: CollabTokenPayload;
}

function projectRoom(projectId: string): string {
  return `project:${projectId}`;
}

async function startSocketServer() {
  const env = getServerEnv();
  const httpServer = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "devsync-socket" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const io = new Server(httpServer, {
    cors: {
      origin: env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
      credentials: true,
    },
    transports: ["websocket", "polling"],
    pingInterval: 20000,
    pingTimeout: 15000,
  });

  const pubClient = createRedisConnection();
  const subClient = createRedisConnection();
  let eventSubClient: ReturnType<typeof createRedisConnection> = null;

  if (pubClient && subClient) {
    io.adapter(createAdapter(pubClient, subClient));
    log.info("Socket.IO Redis adapter attached for horizontal scaling");

    eventSubClient = createRedisConnection();
    if (eventSubClient) {
      const channel = getRedisKey("events");
      await eventSubClient.subscribe(channel);
      eventSubClient.on("message", (_chan, rawMessage) => {
        try {
          const parsed = JSON.parse(rawMessage) as {
            projectId?: string;
            type?: string;
            payload?: Record<string, unknown>;
          };
          if (!parsed.projectId || !parsed.type) return;
          io.to(projectRoom(parsed.projectId)).emit(parsed.type, parsed.payload ?? {});
        } catch {
          // Ignore malformed event
        }
      });
    }
  } else {
    log.info("REDIS_URL not set; running Socket.IO in single-node mode");
  }

  io.use(async (socket, next) => {
    const token =
      typeof socket.handshake.auth?.token === "string"
        ? socket.handshake.auth.token
        : "";
    const payload = verifyCollabToken(token);
    if (!payload) {
      next(new Error("Unauthorized"));
      return;
    }
    try {
      const role = await resolveProjectRole(payload.projectId, payload.userId);
      if (!role) {
        next(new Error("Unauthorized"));
        return;
      }
      (socket.data as SocketAuthData).user = { ...payload, role };
      next();
    } catch (error) {
      log.error({ err: error }, "Failed to authorize project socket");
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", (socket) => {
    const { user } = socket.data as SocketAuthData;
    const room = projectRoom(user.projectId);
    void socket.join(room);

    socket.on("chat:typing", async (data: { isTyping?: boolean }) => {
      try {
        const role = await resolveProjectRole(user.projectId, user.userId);
        if (!role || !canWriteProject(role)) return;
      } catch (error) {
        log.error({ err: error }, "Failed to authorize project typing event");
        return;
      }
      socket.to(room).emit("chat:typing", {
        userId: user.userId,
        name: user.name,
        isTyping: Boolean(data?.isTyping),
      });
    });

    socket.on(
      "chat:message",
      async (
        data: {
          content?: string;
          codeSnippet?: { code: string; language: string; filePath?: string };
        },
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        const content =
          typeof data?.content === "string" ? data.content.trim().slice(0, 4000) : "";
        if (!content) {
          ack?.({ ok: false, error: "Empty message" });
          return;
        }

        try {
          const role = await resolveProjectRole(user.projectId, user.userId);
          if (!role || !canWriteProject(role)) {
            ack?.({ ok: false, error: "Forbidden" });
            return;
          }
          await connectToDatabase();
          const saved = await MessageModel.create({
            projectId: user.projectId,
            senderId: user.userId,
            content,
            codeSnippet: data?.codeSnippet,
          });
          const item = {
            id: saved._id.toString(),
            projectId: user.projectId,
            sender: {
              id: user.userId,
              name: user.name,
              avatarColor: user.avatarColor,
            },
            content: saved.content,
            codeSnippet: saved.codeSnippet,
            reactions: [],
            createdAt: saved.createdAt.toISOString(),
            updatedAt: saved.updatedAt.toISOString(),
          };
          io.to(room).emit("chat:message", item);
          ack?.({ ok: true });
        } catch (err) {
          log.error({ err }, "Failed to persist chat message");
          ack?.({ ok: false, error: "Failed to save message" });
        }
      }
    );

    socket.on(
      "files:changed",
      async (data: { paths?: string[]; source?: string; deletedPaths?: string[] }) => {
        let role;
        try {
          role = await resolveProjectRole(user.projectId, user.userId);
        } catch (error) {
          log.error({ err: error }, "Failed to authorize project file event");
          return;
        }
        if (!role || !canManageFiles(role)) return;
        const paths = (data?.paths ?? []).filter((p) => !isIgnoredRuntimePath(p));
        const deletedPaths = (data?.deletedPaths ?? []).filter(
          (p) => !isIgnoredRuntimePath(p)
        );
        if (paths.length === 0 && deletedPaths.length === 0) return;

        socket.to(room).emit("files:changed", {
          paths,
          deletedPaths,
          updatedByUserId: user.userId,
          updatedByName: user.name,
          source: data?.source ?? "editor",
          timestamp: new Date().toISOString(),
        });
      }
    );

    socket.on("deps:updated", async (data: { filePath?: string }) => {
      let role;
      try {
        role = await resolveProjectRole(user.projectId, user.userId);
      } catch (error) {
        log.error({ err: error }, "Failed to authorize project dependency event");
        return;
      }
      if (!role || !canManageFiles(role)) return;
      socket.to(room).emit("deps:updated", {
        filePath: data?.filePath ?? "/package.json",
        updatedByUserId: user.userId,
        updatedByName: user.name,
        timestamp: new Date().toISOString(),
      });
    });
  });

  const shutdown = async () => {
    log.info("Shutting down Socket.IO server...");
    await io.close();
    pubClient?.disconnect();
    subClient?.disconnect();
    eventSubClient?.disconnect();
    httpServer.close(() => process.exit(0));
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  httpServer.listen(env.SOCKET_PORT, () => {
    log.info(
      { port: env.SOCKET_PORT, redisAdapter: Boolean(pubClient && subClient) },
      `DevSync Socket.IO listening on http://localhost:${env.SOCKET_PORT}`
    );
  });
}

void startSocketServer();
