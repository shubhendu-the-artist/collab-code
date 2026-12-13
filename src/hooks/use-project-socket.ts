"use client";

import * as React from "react";
import { io, type Socket } from "socket.io-client";
import { getCachedCollabToken } from "@/lib/collab-client-token";
import type { ChatMessageItem } from "@/types/domain";

export interface RemoteFileChangeEvent {
  paths: string[];
  deletedPaths: string[];
  updatedByUserId: string;
  updatedByName: string;
  source: string;
  timestamp: string;
}

export interface UseProjectSocketOptions {
  workspaceId?: string;
  projectId?: string;
  enabled?: boolean;
  onChatMessage?: (message: ChatMessageItem) => void;
  onFilesChanged?: (event: RemoteFileChangeEvent) => void;
}

export function useProjectSocket({
  workspaceId,
  projectId,
  enabled = true,
  onChatMessage,
  onFilesChanged,
}: UseProjectSocketOptions) {
  const [connected, setConnected] = React.useState(false);
  const [latencyMs, setLatencyMs] = React.useState<number | null>(null);
  const socketRef = React.useRef<Socket | null>(null);
  const onChatRef = React.useRef(onChatMessage);
  const onFilesRef = React.useRef(onFilesChanged);
  React.useEffect(() => {
    onChatRef.current = onChatMessage;
    onFilesRef.current = onFilesChanged;
  }, [onChatMessage, onFilesChanged]);

  React.useEffect(() => {
    if (!enabled || !workspaceId || !projectId) {
      return;
    }

    let cancelled = false;
    let socket: Socket | null = null;

    void getCachedCollabToken(workspaceId, projectId)
      .then((info) => {
        if (cancelled) return;
        const connectStart = performance.now();
        socket = io(info.socketUrl, {
          auth: (callback) => {
            void getCachedCollabToken(workspaceId, projectId)
              .then((tokenInfo) => callback({ token: tokenInfo.token }))
              .catch((error: unknown) => {
                if (!cancelled) {
                  console.error(
                    "Failed to refresh the collaboration token",
                    error
                  );
                  setConnected(false);
                }
                callback({ token: "" });
              });
          },
          transports: ["websocket", "polling"],
          reconnectionDelay: 1000,
        });
        socketRef.current = socket;

        socket.on("connect", () => {
          if (cancelled) return;
          setConnected(true);
          setLatencyMs(Math.round(performance.now() - connectStart));
        });
        socket.on("disconnect", () => {
          if (!cancelled) setConnected(false);
        });
        socket.on("connect_error", () => {
          if (!cancelled) setConnected(false);
        });
        socket.on("chat:message", (msg: ChatMessageItem) => {
          onChatRef.current?.(msg);
        });
        socket.on("files:changed", (evt: RemoteFileChangeEvent) => {
          onFilesRef.current?.(evt);
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error("Failed to connect to project collaboration", error);
          setConnected(false);
        }
      });

    return () => {
      cancelled = true;
      socket?.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
  }, [enabled, workspaceId, projectId]);

  React.useEffect(() => {
    if (!enabled || !workspaceId || !projectId || connected) return;

    let cancelled = false;
    const pollMessages = async () => {
      try {
        const response = await fetch(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/messages?limit=50`
        );
        if (!response.ok) {
          throw new Error(`Chat refresh failed with status ${response.status}`);
        }
        const body = (await response.json()) as {
          messages?: ChatMessageItem[];
        };
        if (!cancelled) {
          for (const message of body.messages ?? []) {
            onChatRef.current?.(message);
          }
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Failed to refresh team chat messages", error);
        }
      }
    };

    const intervalId = window.setInterval(() => {
      void pollMessages();
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [connected, enabled, projectId, workspaceId]);

  const sendChatMessage = React.useCallback(
    async (content: string): Promise<boolean> => {
      const socket = socketRef.current;
      if (socket?.connected) {
        return new Promise((resolve) => {
          socket.emit(
            "chat:message",
            { content },
            (ack?: { ok?: boolean }) => {
              resolve(Boolean(ack?.ok));
            }
          );
        });
      }
      // Graceful HTTP fallback when Socket.IO service isn't running
      if (!workspaceId || !projectId) return false;
      const res = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content }),
        }
      );
      if (!res.ok) return false;
      const body = (await res.json()) as { message?: ChatMessageItem };
      if (body.message) {
        onChatRef.current?.(body.message);
      }
      return true;
    },
    [projectId, workspaceId]
  );

  const emitFilesChanged = React.useCallback(
    (paths: string[], deletedPaths: string[] = [], source = "editor") => {
      socketRef.current?.emit("files:changed", {
        paths,
        deletedPaths,
        source,
      });
    },
    []
  );

  const active = Boolean(enabled && workspaceId && projectId);

  return {
    connected: active ? connected : false,
    latencyMs: active ? latencyMs : null,
    sendChatMessage,
    emitFilesChanged,
  };
}
