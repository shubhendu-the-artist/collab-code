"use client";

import * as React from "react";
import {
  HocuspocusProvider,
  HocuspocusProviderWebsocket,
} from "@hocuspocus/provider";
import type * as Monaco from "monaco-editor";
import * as Y from "yjs";
import { getCachedCollabToken } from "@/lib/collab-client-token";
import { isIgnoredRuntimePath } from "@/lib/constants";
import type {
  CollaboratorPresence,
  ConnectionStatus,
  SessionUser,
} from "@/types/domain";

export interface UseCollabOptions {
  projectId?: string;
  fileId?: string | null;
  filePath?: string | null;
  currentUser?: SessionUser | null;
  enabled?: boolean;
}

const EMPTY_COLLABORATORS: CollaboratorPresence[] = [];

export function useCollab({
  projectId,
  fileId,
  filePath,
  currentUser,
  enabled = true,
}: UseCollabOptions) {
  const [connectionStatus, setConnectionStatus] =
    React.useState<ConnectionStatus>("offline");
  const [isSynced, setIsSynced] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [collaborators, setCollaborators] = React.useState<
    CollaboratorPresence[]
  >([]);
  const [syncLatencyMs, setSyncLatencyMs] = React.useState<number | null>(null);

  const ydocRef = React.useRef<Y.Doc | null>(null);
  const providerRef = React.useRef<HocuspocusProvider | null>(null);
  const socketProviderRef = React.useRef<{
    key: string;
    ws: HocuspocusProviderWebsocket;
  } | null>(null);
  const currentUserRef = React.useRef(currentUser);
  React.useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const isSourceFile =
    Boolean(filePath) ? !isIgnoredRuntimePath(filePath!) : true;

  // Manage one shared WebSocket connection per project.
  React.useEffect(() => {
    if (!enabled || !projectId) {
      socketProviderRef.current?.ws.destroy();
      socketProviderRef.current = null;
      return;
    }

    let cancelled = false;
    const projectKey = projectId;

    void getCachedCollabToken(projectId)
      .then((info) => {
        if (cancelled) return;
        if (socketProviderRef.current?.key === projectKey) return;
        socketProviderRef.current?.ws.destroy();
        const ws = new HocuspocusProviderWebsocket({
          url: info.url,
        });
        socketProviderRef.current = { key: projectKey, ws };
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setConnectionStatus("offline");
          setError(
            err instanceof Error
              ? err.message
              : "Failed to initialize collaboration socket"
          );
        }
      });

    return () => {
      cancelled = true;
      if (socketProviderRef.current?.key === projectKey) {
        socketProviderRef.current.ws.destroy();
        socketProviderRef.current = null;
      }
    };
  }, [enabled, projectId]);

  React.useEffect(() => {
    if (!enabled || !projectId || !fileId || !isSourceFile) {
      return;
    }

    let cancelled = false;
    let activeProvider: HocuspocusProvider | null = null;
    const ydoc = new Y.Doc();
    ydocRef.current = ydoc;
    const syncStartAt = performance.now();

    const connect = async () => {
      setConnectionStatus("connecting");
      setError(null);
      try {
        const info = await getCachedCollabToken(projectId);
        if (cancelled) {
          ydoc.destroy();
          return;
        }

        const projectKey = projectId;
        if (!socketProviderRef.current || socketProviderRef.current.key !== projectKey) {
          socketProviderRef.current?.ws.destroy();
          socketProviderRef.current = {
            key: projectKey,
            ws: new HocuspocusProviderWebsocket({ url: info.url }),
          };
        }

        const provider = new HocuspocusProvider({
          websocketProvider: socketProviderRef.current.ws,
          name: `project:${projectId}:file:${fileId}`,
          document: ydoc,
          token: async () => (await getCachedCollabToken(projectId)).token,
          flushDelay: 40,
          onStatus: ({ status }) => {
            if (cancelled) return;
            if (status === "connected") {
              setConnectionStatus("connected");
              setError(null);
            } else if (status === "connecting") {
              setConnectionStatus("connecting");
            } else {
              setConnectionStatus("disconnected");
            }
          },
          onAuthenticationFailed: ({ reason }) => {
            if (cancelled) return;
            setError(`Collaboration authentication failed: ${reason}`);
          },
          onClose: ({ event }) => {
            if (cancelled) return;
            if (event.reason) {
              setError(`Collaboration connection closed: ${event.reason}`);
            } else if (event.code !== 1000) {
              setError(
                `Collaboration connection closed unexpectedly (code ${event.code})`
              );
            }
          },
          onSynced: ({ state }) => {
            if (cancelled) return;
            setIsSynced(state);
            if (state) {
              setSyncLatencyMs(Math.round(performance.now() - syncStartAt));
            }
          },
          onAwarenessChange: ({ states }) => {
            if (cancelled) return;
            const byUserId = new Map<string, CollaboratorPresence>();
            for (const state of states) {
              const user = state.user as
                | {
                    id?: string;
                    name?: string;
                    color?: string;
                    activeFilePath?: string;
                  }
                | undefined;
              if (!user?.id) continue;
              byUserId.set(user.id, {
                userId: user.id,
                name: user.name ?? "Collaborator",
                color: user.color ?? "#38bdf8",
                status: "online",
                activeFilePath: user.activeFilePath,
              });
            }
            const nextList = Array.from(byUserId.values());
            setCollaborators((prev) => {
              if (
                prev.length === nextList.length &&
                prev.every(
                  (item, idx) =>
                    item.userId === nextList[idx].userId &&
                    item.activeFilePath === nextList[idx].activeFilePath
                )
              ) {
                return prev;
              }
              return nextList;
            });
          },
        });

        const user = currentUserRef.current;
        if (user) {
          provider.setAwarenessField("user", {
            id: user.id,
            name: user.name,
            color: user.avatarColor,
            activeFilePath: filePath ?? undefined,
          });
        }

        provider.attach();
        activeProvider = provider;
        providerRef.current = provider;
      } catch (connectError) {
        if (!cancelled) {
          setConnectionStatus("offline");
          setError(
            connectError instanceof Error
              ? connectError.message
              : "Collaboration connection failed"
          );
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      activeProvider?.destroy();
      providerRef.current = null;
      ydoc.destroy();
      ydocRef.current = null;
      setConnectionStatus("offline");
      setIsSynced(false);
      setCollaborators([]);
    };
  }, [enabled, projectId, fileId, filePath, isSourceFile]);

  const bindMonaco = React.useCallback(
    async (
      editor: Monaco.editor.IStandaloneCodeEditor,
      model: Monaco.editor.ITextModel
    ): Promise<() => void> => {
      const ydoc = ydocRef.current;
      const provider = providerRef.current;
      if (!ydoc || !provider) {
        return () => {};
      }

      const { MonacoBinding } = await import("y-monaco");
      const ytext = ydoc.getText("monaco");
      const binding = new MonacoBinding(
        ytext,
        model as unknown as ConstructorParameters<typeof MonacoBinding>[1],
        new Set([
          editor as unknown as NonNullable<
            ConstructorParameters<typeof MonacoBinding>[2]
          > extends Set<infer T>
            ? T
            : never,
        ]),
        provider.awareness
      );

      return () => {
        binding.destroy();
      };
    },
    []
  );

  const active = Boolean(enabled && projectId && fileId && isSourceFile);

  return {
    connectionStatus: active ? connectionStatus : "offline",
    isSynced: active ? isSynced : false,
    collaborators: active ? collaborators : EMPTY_COLLABORATORS,
    error: active ? error : null,
    syncLatencyMs: active ? syncLatencyMs : null,
    bindMonaco,
  };
}
