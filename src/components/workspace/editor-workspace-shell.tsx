"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bot,
  FolderTree,
  MessageSquare,
  PanelLeft,
  RotateCcw,
  Send,
  Settings,
  Sparkles,
  TerminalSquare,
  Users,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { DevSyncBrand } from "@/components/layout/devsync-brand";
import { EmptyState } from "@/components/feedback/empty-state";
import {
  ConnectionStatusBadge,
  SaveStatusBadge,
} from "@/components/feedback/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AnimatedMessage, MOTION_EASE } from "@/components/ui/motion";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { DEFAULT_NVIDIA_MODEL_ID } from "@/lib/constants";
import type { AiMessage } from "@/lib/ai";
import { useProjectSocket } from "@/hooks/use-project-socket";
import { useLayoutStore } from "@/stores/layout-store";
import { useRuntimeMetricsStore } from "@/stores/runtime-metrics-store";
import { ProjectWorkbench } from "@/components/workspace/project-workbench";
import type {
  ChatMessageItem,
  CollaboratorPresence,
  ConnectionStatus,
  LeftSidebarTab,
  SaveStatus,
  SessionUser,
} from "@/types/domain";

interface EditorWorkspaceShellProps {
  currentUser?: SessionUser | null;
  projectId?: string;
  projectName?: string;
  collaborators?: CollaboratorPresence[];
  saveStatus?: SaveStatus;
  connectionStatus?: ConnectionStatus;
}

export function EditorWorkspaceShell({
  currentUser,
  projectId,
  projectName,
  collaborators = [],
  saveStatus = "saved",
  connectionStatus = "offline",
}: EditorWorkspaceShellProps) {
  const {
    leftSidebarOpen,
    leftSidebarTab,
    explorerOpen,
    bottomPanelOpen,
    toggleLeftSidebar,
    setLeftSidebarTab,
    toggleExplorer,
    toggleBottomPanel,
    resetLayout,
  } = useLayoutStore();

  const [aiPromptDraft, setAiPromptDraft] = React.useState("");
  const [aiMessages, setAiMessages] = React.useState<AiMessage[]>([]);
  const [aiError, setAiError] = React.useState<string | null>(null);
  const [aiLoading, setAiLoading] = React.useState(false);
  const [chatMessages, setChatMessages] = React.useState<ChatMessageItem[]>([]);
  const [chatDraft, setChatDraft] = React.useState("");
  const [chatSending, setChatSending] = React.useState(false);
  const [chatError, setChatError] = React.useState<string | null>(null);
  const [chatHasMore, setChatHasMore] = React.useState(false);
  const [chatNextCursor, setChatNextCursor] = React.useState<string | null>(null);
  const [chatLoadingOlder, setChatLoadingOlder] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [activeSaveStatus, setActiveSaveStatus] =
    React.useState<SaveStatus>(saveStatus);
  const [activeConnectionStatus, setActiveConnectionStatus] =
    React.useState<ConnectionStatus>(connectionStatus);
  const [activeCollaborators, setActiveCollaborators] =
    React.useState<CollaboratorPresence[]>(collaborators);
  const [projectTemplateName, setProjectTemplateName] = React.useState<
    string | null
  >(null);
  const runtimeMetrics = useRuntimeMetricsStore();
  const activeFilePath = useRuntimeMetricsStore(
    (state) => state.activeFilePath
  );

  const { connected: socketConnected, sendChatMessage } = useProjectSocket({
    projectId,
    enabled: Boolean(projectId),
    onChatMessage: React.useCallback((message: ChatMessageItem) => {
      setChatMessages((current) =>
        current.some((item) => item.id === message.id)
          ? current
          : [...current, message]
      );
    }, []),
  });

  React.useEffect(() => {
    if (!projectId) {
      return;
    }
    let cancelled = false;
    void fetch(
      `/api/projects/${encodeURIComponent(projectId)}/messages?limit=30`
    )
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          body: {
            messages?: ChatMessageItem[];
            pagination?: { hasMore?: boolean; nextCursor?: string | null };
          } | null
        ) => {
          const messages = body?.messages;
          if (!cancelled && messages) {
            setChatHasMore(Boolean(body.pagination?.hasMore));
            setChatNextCursor(body.pagination?.nextCursor ?? null);
            setChatMessages((current) => {
              const existingIds = new Set(current.map((m) => m.id));
              const merged = [
                ...current,
                ...messages.filter((m) => !existingIds.has(m.id)),
              ];
              return merged.sort(
                (a, b) => a.createdAt.localeCompare(b.createdAt)
              );
            });
          }
        }
      )
      .catch(() => { });
    return () => {
      cancelled = true;
      setChatMessages([]);
      setChatHasMore(false);
      setChatNextCursor(null);
    };
  }, [projectId]);

  const handleLoadOlderMessages = async () => {
    if (!projectId || !chatHasMore || !chatNextCursor || chatLoadingOlder) return;
    setChatLoadingOlder(true);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/messages?limit=30&cursor=${encodeURIComponent(chatNextCursor)}`
      );
      if (!res.ok) return;
      const body = (await res.json()) as {
        messages?: ChatMessageItem[];
        pagination?: { hasMore?: boolean; nextCursor?: string | null };
      };
      const older = body.messages ?? [];
      setChatHasMore(Boolean(body.pagination?.hasMore));
      setChatNextCursor(body.pagination?.nextCursor ?? null);
      if (older.length > 0) {
        setChatMessages((current) => {
          const existingIds = new Set(current.map((m) => m.id));
          const merged = [
            ...older.filter((m) => !existingIds.has(m.id)),
            ...current,
          ];
          return merged.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        });
      }
    } finally {
      setChatLoadingOlder(false);
    }
  };

  const handleChatSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const content = chatDraft.trim();
    if (!content || chatSending || !projectId) return;
    setChatSending(true);
    setChatError(null);
    try {
      const ok = await sendChatMessage(content);
      if (ok) {
        setChatDraft("");
      } else {
        setChatError("Could not send message.");
      }
    } catch {
      setChatError("Could not send message.");
    } finally {
      setChatSending(false);
    }
  };
  const handleSaveStatusChange = React.useCallback((status: SaveStatus) => {
    setActiveSaveStatus(status);
  }, []);
  const handleCollaborationChange = React.useCallback(
    (status: ConnectionStatus, online: CollaboratorPresence[]) => {
      setActiveConnectionStatus(status);
      setActiveCollaborators(online);
    },
    []
  );
  const handleProjectNameChange = React.useCallback(() => {
    // Project name is sourced from the server; no local state to update.
  }, []);
  const handleProjectTemplateNameChange = React.useCallback(
    (name: string | null) => {
      setProjectTemplateName(name);
    },
    []
  );

  const handleAiPromptSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = aiPromptDraft.trim();
    if (!trimmed || aiLoading) return;

    const history = aiMessages.filter(
      (message) => message.role !== "assistant" || Boolean(message.content)
    );
    const messages = [
      ...history.slice(-38),
      { role: "user" as const, content: trimmed },
    ];
    setAiMessages([...messages, { role: "assistant", content: "" }]);
    setAiError(null);
    setAiPromptDraft("");
    setAiLoading(true);

    const appendAssistantText = (text: string) => {
      setAiMessages((current) =>
        current.map((message, index) =>
          index === current.length - 1 && message.role === "assistant"
            ? { ...message, content: `${message.content ?? ""}${text}` }
            : message
        )
      );
    };

    try {
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          activeFilePath: activeFilePath ?? undefined,
          messages,
          stream: true,
        }),
      });

      if (!response.ok) {
        const result = (await response.json()) as { error?: string };
        throw new Error(result.error ?? "AI request failed");
      }

      if (response.headers.get("content-type")?.includes("text/event-stream")) {
        if (!response.body) throw new Error("AI response stream was empty");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let receivedText = false;

        const readEvent = (event: string) => {
          for (const line of event.split("\n")) {
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            const chunk = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string | null } }>;
            };
            const text = chunk.choices?.[0]?.delta?.content;
            if (text) {
              receivedText = true;
              appendAssistantText(text);
            }
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() ?? "";
          for (const event of events) readEvent(event);
          if (done) break;
        }
        if (buffer.trim()) readEvent(buffer);
        if (!receivedText) throw new Error("AI returned no text response");
      } else {
        const result = (await response.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
        };
        const text = result.choices?.[0]?.message?.content;
        if (!text) throw new Error("AI returned no text response");
        appendAssistantText(text);
      }
    } catch (error) {
      setAiMessages((current) =>
        current.filter(
          (message, index) =>
            index !== current.length - 1 ||
            message.role !== "assistant" ||
            Boolean(message.content)
        )
      );
      setAiError(
        error instanceof Error ? error.message : "AI request failed"
      );
    } finally {
      window.dispatchEvent(new Event("devsync:ai-agent-finished"));
      setAiLoading(false);
    }
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      {/* Top IDE Bar */}
      <header className="relative grid h-11 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b border-border bg-card/95 px-3 backdrop-blur-md">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-sky-400/70 via-violet-400/70 to-emerald-400/70" />
        <div className="flex items-center gap-2 min-w-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="ghost" size="icon-sm">
                <Link href="/" aria-label="Back to Dashboard">
                  <ArrowLeft className="size-4" />
                </Link>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Back to Dashboard</TooltipContent>
          </Tooltip>

          <DevSyncBrand compact />
          <span className="text-muted-foreground/50">/</span>

          {currentUser ? (
            <Badge variant="outline" className="hidden md:inline-flex gap-1.5 text-[11px]">
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: currentUser.avatarColor }}
              />
              {currentUser.name}
            </Badge>
          ) : null}
        </div>

        <div className="min-w-0 max-w-[40vw] text-center">
          <span className="block truncate text-sm font-semibold leading-tight text-foreground">
            {projectName ?? "No active project"}
          </span>
          {projectTemplateName ? (
            <span className="block whitespace-normal break-words text-[10px] leading-tight text-muted-foreground">
              {projectTemplateName}
            </span>
          ) : null}
        </div>

        <div className="flex min-w-0 items-center justify-self-end gap-2">
          <div className="hidden sm:flex items-center gap-1.5 rounded-md border border-border bg-background/60 px-2 py-1 text-xs text-muted-foreground">
            <Users className="size-3.5" />
            <span>{activeCollaborators.length} online</span>
          </div>

          <SaveStatusBadge status={activeSaveStatus} />
          <ConnectionStatusBadge status={activeConnectionStatus} />

          <Separator orientation="vertical" className="h-5 mx-1" />

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={leftSidebarOpen ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Toggle Chat and AI sidebar"
                onClick={toggleLeftSidebar}
              >
                <PanelLeft className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Toggle Chat / AI Sidebar</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={explorerOpen ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Toggle File Explorer"
                onClick={toggleExplorer}
              >
                <FolderTree className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Toggle File Explorer</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={bottomPanelOpen ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label="Toggle Bottom Panel"
                onClick={toggleBottomPanel}
              >
                <TerminalSquare className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Toggle Console / Output</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Reset panel layout"
                onClick={resetLayout}
              >
                <RotateCcw className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Reset Layout</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Editor Settings"
                onClick={() => setSettingsOpen(true)}
              >
                <Settings className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Editor Settings</TooltipContent>
          </Tooltip>
        </div>
      </header>

      {/* Main Workbench Area */}
      <div className="flex flex-1 min-h-0 flex-col lg:flex-row overflow-hidden">
        {/* Left Sidebar: Project Chat + AI Assistant */}
        <AnimatePresence initial={false}>
        {leftSidebarOpen ? (
          <motion.aside
            key="left-sidebar"
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.2, ease: MOTION_EASE }}
            className="flex h-72 lg:h-auto w-full lg:w-80 shrink-0 flex-col border-b lg:border-b-0 lg:border-r border-border bg-card/95 min-h-0"
          >
            <Tabs
              value={leftSidebarTab}
              onValueChange={(value) =>
                setLeftSidebarTab(value as LeftSidebarTab)
              }
              className="flex flex-1 min-h-0 flex-col"
            >
              <div className="flex items-center justify-between border-b border-border px-2.5 py-2">
                <TabsList className="w-full grid grid-cols-2">
                  <TabsTrigger value="chat">
                    <MessageSquare className="size-3.5" />
                    Team Chat
                  </TabsTrigger>
                  <TabsTrigger value="ai">
                    <Sparkles className="size-3.5" />
                    Nemotron AI
                  </TabsTrigger>
                </TabsList>
              </div>

              <TabsContent
                value="chat"
                className="flex flex-1 min-h-0 flex-col"
              >
                <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-[11px] text-muted-foreground">
                  <span>Project channel</span>
                  <span className="flex items-center gap-1.5">
                    {projectId && socketConnected ? (
                      <span className="size-1.5 rounded-full bg-emerald-400" />
                    ) : null}
                    {!projectId
                      ? "No project"
                      : socketConnected
                        ? "Live (Socket.IO)"
                        : "HTTP fallback"}
                  </span>
                </div>
                <ScrollArea className="flex-1 min-h-0">
                  {chatMessages.length ? (
                    <div className="space-y-2.5 p-3">
                      {chatHasMore ? (
                        <div className="flex justify-center pb-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={chatLoadingOlder}
                            onClick={() => void handleLoadOlderMessages()}
                          >
                            {chatLoadingOlder ? "Loading..." : "Load older messages"}
                          </Button>
                        </div>
                      ) : null}
                      {chatMessages.map((msg) => (
                        <AnimatedMessage
                          key={msg.id}
                          className="rounded-lg border border-border/80 bg-background/70 p-2.5 text-xs transition-colors hover:border-border"
                        >
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-medium text-foreground">
                              <span
                                className="size-2 rounded-full"
                                style={{
                                  backgroundColor:
                                    msg.sender.avatarColor || "#38bdf8",
                                }}
                              />
                              {msg.sender.name}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {new Date(msg.createdAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">
                            {msg.content}
                          </p>
                        </AnimatedMessage>
                      ))}
                      {chatError ? (
                        <p role="alert" className="text-xs text-destructive">
                          {chatError}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <EmptyState
                      compact
                      icon={MessageSquare}
                      title={
                        projectId
                          ? "No messages yet"
                          : "No chat session active"
                      }
                      description={
                        projectId
                          ? "Start the conversation with your project collaborators."
                          : "Open a project to message collaborators in real time."
                      }
                    />
                  )}
                </ScrollArea>
                <form
                  onSubmit={handleChatSubmit}
                  className="border-t border-border p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      value={chatDraft}
                      onChange={(event) => setChatDraft(event.target.value)}
                      disabled={chatSending || !projectId}
                      placeholder={
                        projectId
                          ? "Message project channel..."
                          : "Open a project to chat..."
                      }
                      className="h-8 text-xs"
                    />
                    <Button
                      type="submit"
                      size="icon-sm"
                      disabled={
                        chatSending ||
                        !chatDraft.trim() ||
                        !projectId
                      }
                      aria-label="Send message"
                    >
                      <Send className="size-3.5" />
                    </Button>
                  </div>
                </form>
              </TabsContent>

              <TabsContent value="ai" className="flex flex-1 min-h-0 flex-col">
                <div className="flex items-center justify-between border-b border-border bg-gradient-to-r from-violet-500/10 to-sky-500/5 px-3 py-1.5 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5 font-medium text-violet-300">
                    <Bot className="size-3.5 text-violet-400" />
                    AI Assistant
                  </span>
                  <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                    nemotron-3-ultra
                  </span>
                </div>

                <ScrollArea className="flex-1 min-h-0">
                  {aiMessages.length ? (
                    <div className="space-y-3 p-3">
                      {aiMessages.map((message, index) => (
                        <AnimatedMessage
                          key={`${index}-${message.role}`}
                          className={`rounded-lg border p-2.5 text-xs ${message.role === "assistant"
                              ? "border-primary/30 bg-primary/10"
                              : "border-border/80 bg-background/70"
                            }`}
                        >
                          <p className="mb-1 font-medium text-muted-foreground">
                            {message.role === "assistant" ? "Nemotron" : "You"}
                          </p>
                          <p className="whitespace-pre-wrap">
                            {message.content || (aiLoading ? "Thinking..." : "")}
                          </p>
                        </AnimatedMessage>
                      ))}
                      {aiError ? (
                        <p role="alert" className="text-xs text-destructive">
                          {aiError}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <EmptyState
                      compact
                      icon={Sparkles}
                      title="Nemotron Project Agent"
                      description="Ask the agent to inspect your project files, explain code, or make changes that are saved automatically."
                    />
                  )}
                </ScrollArea>

                <form
                  onSubmit={handleAiPromptSubmit}
                  className="border-t border-border p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <Input
                      value={aiPromptDraft}
                      onChange={(event) => setAiPromptDraft(event.target.value)}
                      placeholder={
                        projectId
                          ? "Ask Nemotron to inspect or edit project files..."
                          : "Open a project to use the AI agent..."
                      }
                      className="h-8 text-xs"
                      disabled={aiLoading || !projectId}
                    />
                    <Button
                      type="submit"
                      size="icon-sm"
                      aria-label="Send AI prompt"
                      disabled={
                        aiLoading ||
                        !aiPromptDraft.trim() ||
                        !projectId
                      }
                    >
                      {aiLoading ? (
                        <span className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />
                      ) : (
                        <Send className="size-3.5" />
                      )}
                    </Button>
                  </div>
                </form>
              </TabsContent>
            </Tabs>
          </motion.aside>
        ) : null}
        </AnimatePresence>

        <ProjectWorkbench
          key={projectId ?? ""}
          currentUser={currentUser}
          projectId={projectId}
          onSaveStatusChange={handleSaveStatusChange}
          onProjectNameChange={handleProjectNameChange}
          onProjectTemplateNameChange={handleProjectTemplateNameChange}
          onPreviewUrlChange={() => { }}
          onCollaborationChange={handleCollaborationChange}
        />
      </div>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editor Settings</DialogTitle>
            <DialogDescription>
              Manage workbench layout and inspect planned real-time endpoint
              configuration.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-md border border-border bg-background/60 p-3">
              <div>
                <p className="font-medium text-foreground">Workbench Layout</p>
                <p className="text-muted-foreground">
                  Restore default sidebar, explorer, and console visibility.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={resetLayout}>
                Reset
              </Button>
            </div>
            <div className="rounded-md border border-border bg-background/60 p-3 space-y-1">
              <p className="font-medium text-foreground">
                AI Model Configuration
              </p>
              <p className="font-mono text-[11px] text-muted-foreground">
                {DEFAULT_NVIDIA_MODEL_ID}
              </p>
            </div>
            <div className="rounded-md border border-border bg-background/60 p-3 space-y-1.5">
              <p className="font-medium text-foreground">
                Runtime &amp; Collaboration Telemetry
              </p>
              <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px] text-muted-foreground">
                <span>Boot: {runtimeMetrics.bootMs !== null ? `${runtimeMetrics.bootMs} ms` : "—"}</span>
                <span>Mount/Sync: {runtimeMetrics.mountMs !== null ? `${runtimeMetrics.mountMs} ms` : "—"}</span>
                <span>
                  Install:{" "}
                  {runtimeMetrics.installSkipped
                    ? "0 ms (cached)"
                    : runtimeMetrics.installMs !== null
                      ? `${runtimeMetrics.installMs} ms`
                      : "—"}
                </span>
                <span>Preview ready: {runtimeMetrics.previewReadyMs !== null ? `${runtimeMetrics.previewReadyMs} ms` : "—"}</span>
                <span>Collab sync: {runtimeMetrics.collabLatencyMs !== null ? `${runtimeMetrics.collabLatencyMs} ms` : "—"}</span>
                <span>JS Heap: {runtimeMetrics.memoryUsedMb !== null ? `${runtimeMetrics.memoryUsedMb} MB` : "—"}</span>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
