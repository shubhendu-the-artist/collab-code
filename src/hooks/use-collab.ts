"use client";

import * as React from "react";
import { HocuspocusProvider } from "@hocuspocus/provider";
import type * as Monaco from "monaco-editor";
import * as Y from "yjs";
import type {
  CollaboratorPresence,
  ConnectionStatus,
  SessionUser,
} from "@/types/domain";

export interface UseCollabOptions {
  workspaceId?: string;
  projectId?: string;
  fileId?: string | null;
  currentUser?: SessionUser | null;
  enabled?: boolean;
}

interface CollabTokenResponse {
  token: string;
  url: string;
}

const EMPTY_COLLABORATORS: CollaboratorPresence[] = [];

export function useCollab({
  workspaceId,
  projectId,
  fileId,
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

  const ydocRef = React.useRef<Y.Doc | null>(null);
  const providerRef = React.useRef<HocuspocusProvider | null>(null);

  React.useEffect(() => {
    if (!enabled || !workspaceId || !projectId || !fileId) {
      return;
    }

    let cancelled = false;
    let activeProvider: HocuspocusProvider | null = null;
    const ydoc = new Y.Doc();
    ydocRef.current = ydoc;

    const connect = async () => {
      setConnectionStatus("connecting");
      setError(null);
      try {
        const res = await fetch("/api/collab/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId, projectId }),
        });
        if (!res.ok) {
          throw new Error("Failed to obtain collaboration token");
        }
        const data = (await res.json()) as CollabTokenResponse;
        if (cancelled) {
          ydoc.destroy();
          return;
        }

        const provider = new HocuspocusProvider({
          url: data.url,
          name: `project:${projectId}:file:${fileId}`,
          document: ydoc,
          token: data.token,
          onStatus: ({ status }) => {
            if (cancelled) return;
            if (status === "connected") {
              setConnectionStatus("connected");
            } else if (status === "connecting") {
              setConnectionStatus("connecting");
            } else {
              setConnectionStatus("disconnected");
            }
          },
          onSynced: ({ state }) => {
            if (!cancelled) setIsSynced(state);
          },
          onAwarenessChange: ({ states }) => {
            if (cancelled) return;
            const list: CollaboratorPresence[] = [];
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
              list.push({
                userId: user.id,
                name: user.name ?? "Collaborator",
                color: user.color ?? "#38bdf8",
                status: "online",
                activeFilePath: user.activeFilePath,
              });
            }
            setCollaborators(list);
          },
        });

        if (currentUser) {
          provider.setAwarenessField("user", {
            id: currentUser.id,
            name: currentUser.name,
            color: currentUser.avatarColor,
          });
        }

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
  }, [enabled, workspaceId, projectId, fileId, currentUser]);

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

  return {
    connectionStatus: enabled && workspaceId && projectId && fileId ? connectionStatus : "offline",
    isSynced: enabled && workspaceId && projectId && fileId ? isSynced : false,
    collaborators:
      enabled && workspaceId && projectId && fileId
        ? collaborators
        : EMPTY_COLLABORATORS,
    error: enabled && workspaceId && projectId && fileId ? error : null,
    bindMonaco,
  };
}
