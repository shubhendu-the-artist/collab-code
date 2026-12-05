import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import {
  AiServiceError,
  aiMessageSchema,
  isUnsupportedStreamingError,
  isUnsupportedToolError,
  requestAiCompletion,
  type AiMessage,
} from "@/lib/ai";
import {
  buildAndCacheProjectSummary,
  selectRelevantProjectFiles,
} from "@/lib/ai-context";
import { detectLanguageFromFilename, isIgnoredRuntimePath } from "@/lib/constants";
import { connectToDatabase } from "@/lib/db";
import { enqueueBackgroundJob } from "@/lib/queue";
import { canManageFiles, canReadFiles } from "@/lib/rbac";
import { publishProjectEvent } from "@/lib/redis";
import { MembershipModel } from "@/models/membership.model";
import { ProjectFileModel } from "@/models/project-file.model";
import { ProjectModel } from "@/models/project.model";
import { WorkspaceModel } from "@/models/workspace.model";
import type { WorkspaceRole } from "@/types/domain";

const MAX_FILE_CONTENT = 40_000;
const MAX_TOOL_CALLS = 12;
const MAX_TOOL_ROUNDS = 6;

const listFilesArgsSchema = z.object({
  offset: z.number().int().min(0).max(20_000).default(0),
  limit: z.number().int().min(1).max(100).default(50),
});

const pathArgsSchema = z.object({
  path: z.string().min(1).max(1_024),
});

const writeFileArgsSchema = pathArgsSchema.extend({
  content: z.string().max(MAX_FILE_CONTENT),
});

const toolCallSchema = z.object({
  id: z.string().min(1).max(256),
  type: z.literal("function"),
  function: z.object({
    name: z.string().min(1).max(128),
    arguments: z.string().max(60_000),
  }),
});

const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
          tool_calls: z.array(toolCallSchema).optional(),
        }),
      })
    )
    .min(1),
});

type ToolCallRecord = z.infer<typeof toolCallSchema>;

const tools = [
  {
    type: "function",
    function: {
      name: "list_project_files",
      description:
        "List paths and metadata for files in the selected project. Use offset/limit to page through the full list.",
      parameters: {
        type: "object",
        properties: {
          offset: { type: "integer", minimum: 0 },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_project_file",
      description:
        "Read a text file from the selected project. Sensitive credential files and secret values are withheld.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_project_file",
      description:
        "Create or replace a text file in the selected project. Changes are saved automatically. Never write secrets or credential files.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string" },
          content: { type: "string" },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
    },
  },
] as const;

interface AgentProject {
  id: mongoose.Types.ObjectId;
  name: string;
  workspaceId: mongoose.Types.ObjectId;
  groupId?: mongoose.Types.ObjectId;
  role: WorkspaceRole;
}

function isSensitivePath(path: string): boolean {
  const filename = path.split("/").pop()?.toLowerCase() ?? "";
  return (
    filename.startsWith(".env") ||
    [".npmrc", ".pypirc", "id_rsa", "id_ed25519", ".dockerconfigjson"].includes(
      filename
    ) ||
    /\.(?:pem|p12|pfx|key|keystore)$/i.test(filename) ||
    /(?:^|\/)\.git(?:\/|$)/i.test(path) ||
    /(?:^|\/)(?:secrets?|credentials?)(?:\/|$)/i.test(path) ||
    /(?:secret|credential|private[-_]?key)/i.test(filename)
  );
}

function normalizeProjectPath(path: string): string {
  if (path.includes("\\") || path.includes("\0")) {
    throw new Error("Use a project-relative path with forward slashes.");
  }
  const normalized = `/${path.replace(/^\/+/, "")}`;
  const segments = normalized.slice(1).split("/");
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        segment.length > 255
    )
  ) {
    throw new Error("Invalid project file path.");
  }
  if (isIgnoredRuntimePath(normalized)) {
    throw new Error("Agent access to build/node_modules directories is disabled.");
  }
  if (isSensitivePath(normalized)) {
    throw new Error("Agent access to credential files is disabled.");
  }
  return normalized;
}

function redactSensitiveContent(content: string): string {
  return content
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      "[REDACTED PRIVATE KEY]"
    )
    .replace(
      /^(\s*(?:export\s+)?["']?[A-Za-z0-9_.-]*(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PRIVATE[_-]?KEY|MONGODB_URI|DATABASE_URL)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^,;#]+)(\s*[,;#]?\s*)$/gim,
      '$1"[REDACTED]"$2'
    )
    .replace(
      /(["']?[A-Za-z0-9_.-]*(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PRIVATE[_-]?KEY|MONGODB_URI|DATABASE_URL)[A-Za-z0-9_.-]*["']?\s*:\s*)("[^"]*"|'[^']*'|[^,}\s]+)/gi,
      '$1"[REDACTED]"'
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|nvapi-[A-Za-z0-9_-]{16,}|gh[oprsu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16})\b/g,
      "[REDACTED TOKEN]"
    );
}

async function getAgentProject(
  workspaceId: string,
  projectId: string,
  userId: string
): Promise<AgentProject> {
  if (
    !mongoose.Types.ObjectId.isValid(workspaceId) ||
    !mongoose.Types.ObjectId.isValid(projectId)
  ) {
    throw new AiServiceError("Workspace or project not found", 404);
  }

  await connectToDatabase();
  const [workspace, project] = await Promise.all([
    WorkspaceModel.findById(workspaceId).lean(),
    ProjectModel.findById(projectId).lean(),
  ]);
  if (!workspace || !project || project.workspaceId.toString() !== workspaceId) {
    throw new AiServiceError("Workspace or project not found", 404);
  }
  if (project.settings?.enableAiAssistant === false) {
    throw new AiServiceError("AI assistant is disabled for this project", 403);
  }

  const membership =
    (await MembershipModel.findOne({
      userId,
      workspaceId: workspace._id,
      groupId: { $exists: false },
    }).lean()) ??
    (project.groupId
      ? await MembershipModel.findOne({
          userId,
          workspaceId: workspace._id,
          groupId: project.groupId,
        }).lean()
      : null);
  if (!membership) {
    throw new AiServiceError("Not a member of this workspace", 403);
  }

  const role = membership.role as WorkspaceRole;
  if (!canReadFiles(role)) {
    throw new AiServiceError("Insufficient permissions to read project files", 403);
  }

  return {
    id: project._id,
    name: project.name,
    workspaceId: workspace._id,
    groupId: project.groupId,
    role,
  };
}

async function executeProjectTool(
  toolName: string,
  rawArguments: string,
  project: AgentProject,
  canWrite: boolean
): Promise<string> {
  let args: unknown;
  try {
    args = JSON.parse(rawArguments);
  } catch {
    return JSON.stringify({ error: "Tool arguments must be valid JSON." });
  }

  try {
    if (toolName === "list_project_files") {
      const parsed = listFilesArgsSchema.safeParse(args);
      if (!parsed.success) return JSON.stringify({ error: "Invalid list arguments." });
      const allFiles = await ProjectFileModel.find({
        projectId: project.id,
        isDeleted: false,
      })
        .select({ path: 1, type: 1, sizeBytes: 1, language: 1 })
        .sort({ path: 1 })
        .lean<
          Array<{
            path: string;
            type: "file" | "folder";
            sizeBytes?: number;
            language?: string;
          }>
        >();
      const visibleFiles = allFiles.filter(
        (file) => !isSensitivePath(file.path) && !isIgnoredRuntimePath(file.path)
      );
      const { offset, limit } = parsed.data;
      return JSON.stringify({
        files: visibleFiles.slice(offset, offset + limit),
        total: visibleFiles.length,
        nextOffset:
          offset + limit < visibleFiles.length ? offset + limit : null,
      });
    }

    if (toolName === "read_project_file") {
      const parsed = pathArgsSchema.safeParse(args);
      if (!parsed.success) return JSON.stringify({ error: "Invalid file path." });
      const path = normalizeProjectPath(parsed.data.path);
      const file = await ProjectFileModel.findOne({
        projectId: project.id,
        path,
        type: "file",
        isDeleted: false,
      })
        .select({ content: 1, path: 1 })
        .lean<{ path: string; content?: string } | null>();
      if (!file) return JSON.stringify({ error: "File not found." });
      const redacted = redactSensitiveContent(file.content ?? "");
      return JSON.stringify({
        path: file.path,
        content: redacted.slice(0, MAX_FILE_CONTENT),
        truncated: redacted.length > MAX_FILE_CONTENT,
      });
    }

    if (toolName === "write_project_file") {
      if (!canWrite) {
        return JSON.stringify({ error: "Your workspace role is read-only." });
      }
      const parsed = writeFileArgsSchema.safeParse(args);
      if (!parsed.success) {
        return JSON.stringify({
          error: "Invalid write request. Content must be text within the size limit.",
        });
      }
      const path = normalizeProjectPath(parsed.data.path);
      const segments = path.slice(1).split("/");
      const name = segments.pop();
      if (!name) return JSON.stringify({ error: "A file name is required." });

      const rootFolder = await ProjectFileModel.findOne({
        projectId: project.id,
        path: "/",
        type: "folder",
        isDeleted: false,
      });
      if (!rootFolder) {
        return JSON.stringify({ error: "Project root folder is unavailable." });
      }

      let parentId = rootFolder._id;
      let parentPath = "";
      for (const folderName of segments) {
        parentPath += `/${folderName}`;
        let folder = await ProjectFileModel.findOne({
          projectId: project.id,
          path: parentPath,
        });
        if (folder?.isDeleted) {
          return JSON.stringify({ error: "A parent path is reserved by a deleted file." });
        }
        if (folder && folder.type !== "folder") {
          return JSON.stringify({ error: "A parent path is an existing file." });
        }
        if (!folder) {
          folder = await ProjectFileModel.create({
            projectId: project.id,
            parentId,
            name: folderName,
            path: parentPath,
            type: "folder",
            content: "",
            sizeBytes: 0,
          });
        }
        parentId = folder._id;
      }

      const existing = await ProjectFileModel.findOne({
        projectId: project.id,
        path,
      });
      if (existing?.isDeleted) {
        return JSON.stringify({ error: "This path is reserved by a deleted file." });
      }
      if (existing?.type === "folder") {
        return JSON.stringify({ error: "A folder already exists at this path." });
      }

      const content = parsed.data.content;
      const contentHash = createHash("sha256").update(content).digest("hex");
      if (existing) {
        await ProjectFileModel.updateOne(
          { _id: existing._id, projectId: project.id, isDeleted: false },
          {
            $set: {
              content,
              sizeBytes: Buffer.byteLength(content, "utf8"),
              contentHash,
            },
          }
        );
        return JSON.stringify({
          path,
          action: "updated",
          sizeBytes: Buffer.byteLength(content, "utf8"),
        });
      }

      await ProjectFileModel.create({
        projectId: project.id,
        parentId,
        name,
        path,
        type: "file",
        language: detectLanguageFromFilename(name),
        content,
        sizeBytes: Buffer.byteLength(content, "utf8"),
        contentHash,
      });
      return JSON.stringify({
        path,
        action: "created",
        sizeBytes: Buffer.byteLength(content, "utf8"),
      });
    }

    return JSON.stringify({ error: "Unknown project tool." });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Agent access")) {
      return JSON.stringify({ error: error.message });
    }
    if (error instanceof Error && error.message.startsWith("Invalid")) {
      return JSON.stringify({ error: error.message });
    }
    return JSON.stringify({ error: "Project file operation failed." });
  }
}

function completionMessage(value: unknown): {
  content: string | null;
  tool_calls: ToolCallRecord[];
} {
  const parsed = completionSchema.safeParse(value);
  if (!parsed.success) {
    throw new AiServiceError("AI provider returned an invalid response", 502);
  }
  const message = parsed.data.choices[0].message;
  return {
    content: message.content ?? null,
    tool_calls: message.tool_calls ?? [],
  };
}

interface StreamDeltaToolCall {
  index?: number;
  id?: string;
  type?: "function";
  function?: {
    name?: string;
    arguments?: string;
  };
}

function encodeSseContentChunk(text: string): Uint8Array {
  const payload = JSON.stringify({
    choices: [{ delta: { content: text } }],
  });
  return new TextEncoder().encode(`data: ${payload}\n\n`);
}

async function consumeStreamingRound(
  upstream: Response,
  onContentToken?: (text: string) => void
): Promise<{ content: string; tool_calls: ToolCallRecord[] }> {
  if (!upstream.body) {
    throw new AiServiceError("AI provider returned an empty response", 502);
  }
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  const toolCallsByIndex = new Map<
    number,
    { id: string; type: "function"; function: { name: string; arguments: string } }
  >();

  const processEvent = (rawEvent: string) => {
    for (const line of rawEvent.split("\n")) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const chunk = JSON.parse(data) as {
          choices?: Array<{
            delta?: {
              content?: string | null;
              tool_calls?: StreamDeltaToolCall[];
            };
          }>;
        };
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) {
          content += delta.content;
          onContentToken?.(delta.content);
        }
        if (Array.isArray(delta?.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const current = toolCallsByIndex.get(idx) ?? {
              id: tc.id ?? `call_${idx}`,
              type: "function" as const,
              function: { name: "", arguments: "" },
            };
            if (tc.id) current.id = tc.id;
            if (tc.function?.name) current.function.name += tc.function.name;
            if (tc.function?.arguments) {
              current.function.arguments += tc.function.arguments;
            }
            toolCallsByIndex.set(idx, current);
          }
        }
      } catch {
        // Ignore malformed SSE chunk
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? "";
    for (const evt of events) processEvent(evt);
    if (done) break;
  }
  if (buffer.trim()) processEvent(buffer);

  const tool_calls = Array.from(toolCallsByIndex.entries())
    .sort(([a], [b]) => a - b)
    .map(([, call]) => call)
    .filter((call) => call.function.name.length > 0);

  return { content, tool_calls };
}

async function buildInitialMessages(
  project: AgentProject,
  canWrite: boolean,
  userMessages: AiMessage[],
  activeFilePath?: string
): Promise<AiMessage[]> {
  const latestUserQuery =
    [...userMessages]
      .reverse()
      .find((m) => m.role === "user")?.content ?? "";

  const [summary, relevantFiles] = await Promise.all([
    buildAndCacheProjectSummary(project.id.toString()).catch(() => null),
    selectRelevantProjectFiles({
      projectId: project.id.toString(),
      queryText: latestUserQuery,
      activeFilePath,
    }).catch(() => []),
  ]);

  const contextSections: string[] = [];
  if (summary) {
    contextSections.push(`Cached Project Context:\n${summary.summaryText}`);
  }
  if (relevantFiles.length > 0) {
    const snippets = relevantFiles
      .map(
        (f) =>
          `--- ${f.path} ---\n${redactSensitiveContent(f.content)}`
      )
      .join("\n\n");
    contextSections.push(
      `Preloaded Relevant Source Files (use read_project_file only for files not shown below):\n${snippets}`
    );
  }

  const baseSystemPrompt = [
    `You are the coding agent for project "${project.name}".`,
    "Use the preloaded project summary and files first; call read_project_file or list_project_files only for missing details.",
    "When asked to create or change files, use write_project_file; changes are saved automatically.",
    "Never claim a file was changed unless the write tool confirms success.",
    "Never read or write credential files or secrets. Do not execute code, shell commands, or tools other than the provided project file tools.",
    canWrite
      ? "You may read and write files in this project only."
      : "This user is read-only. You may inspect project files but must not attempt file changes.",
  ].join(" ");

  const messages: AiMessage[] = [
    { role: "system", content: baseSystemPrompt },
  ];
  if (contextSections.length > 0) {
    messages.push({
      role: "developer",
      content: contextSections.join("\n\n"),
    });
  }
  messages.push(
    ...userMessages.filter(
      (message) => message.role !== "system" && message.role !== "developer"
    )
  );
  return messages;
}

export async function createProjectAgentResponse(
  input: {
    workspaceId: string;
    projectId: string;
    activeFilePath?: string;
    messages: AiMessage[];
    stream: boolean;
  },
  userId: string,
  signal: AbortSignal
): Promise<Response> {
  const project = await getAgentProject(
    input.workspaceId,
    input.projectId,
    userId
  );
  const canWrite = canManageFiles(project.role);
  const messages = await buildInitialMessages(
    project,
    canWrite,
    input.messages,
    input.activeFilePath
  );
  const activeTools = canWrite
    ? tools
    : tools.filter((tool) => tool.function.name !== "write_project_file");

  if (!input.stream) {
    let toolCallsUsed = 0;
    let filesChanged = false;
    let finalDraft = "";
    let finished = false;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const upstream = await requestAiCompletion(
        {
          messages,
          tools: activeTools,
          tool_choice: "auto",
          stream: false,
        },
        signal
      );
      if (!upstream.ok) {
        const errorBody = await upstream.clone().text();
        if (isUnsupportedToolError(upstream.status, errorBody)) {
          throw new AiServiceError(
            "The configured NVIDIA model or deployment does not support project tools",
            501
          );
        }
        throw new AiServiceError("AI provider rejected the agent request", 502);
      }

      const completion = completionMessage(await upstream.json());
      if (!completion.tool_calls.length) {
        finalDraft = completion.content ?? "";
        finished = true;
        break;
      }
      if (toolCallsUsed + completion.tool_calls.length > MAX_TOOL_CALLS) {
        throw new AiServiceError(
          "The agent reached its file-operation limit; try a smaller task",
          422
        );
      }

      messages.push({
        role: "assistant",
        content: completion.content,
        tool_calls: completion.tool_calls,
      });

      const results = await Promise.all(
        completion.tool_calls.map(async (call) => {
          toolCallsUsed += 1;
          const result = await executeProjectTool(
            call.function.name,
            call.function.arguments,
            project,
            canWrite
          );
          if (
            call.function.name === "write_project_file" &&
            !JSON.parse(result).error
          ) {
            filesChanged = true;
          }
          return { id: call.id, result };
        })
      );

      for (const item of results) {
        messages.push({
          role: "tool",
          tool_call_id: item.id,
          content: item.result,
        });
      }
    }

    if (!finished) {
      throw new AiServiceError(
        "The agent reached its tool-use limit; try a smaller task",
        422
      );
    }

    if (filesChanged) {
      void enqueueBackgroundJob(
        { name: "ai.refresh-summary", data: { projectId: input.projectId } },
        { jobId: `ai-summary-${input.projectId}`, delay: 500 }
      );
      void publishProjectEvent(input.projectId, {
        type: "files:changed",
        payload: {
          paths: [],
          deletedPaths: [],
          updatedByUserId: userId,
          updatedByName: "Nemotron AI",
          source: "ai-agent",
          timestamp: new Date().toISOString(),
        },
      });
    }

    return Response.json(
      {
        choices: [{ message: { role: "assistant", content: finalDraft } }],
      },
      {
        headers: {
          "Cache-Control": "no-store",
          ...(filesChanged ? { "X-AI-Files-Changed": "true" } : {}),
        },
      }
    );
  }

  // True streaming loop: streams tokens on every round directly to client
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let toolCallsUsed = 0;
      let filesChanged = false;
      let finished = false;
      let streamingSupported = true;

      try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
          let upstream = await requestAiCompletion(
            {
              messages,
              tools: activeTools,
              tool_choice: "auto",
              stream: streamingSupported,
            },
            signal
          );

          if (
            !upstream.ok &&
            streamingSupported &&
            isUnsupportedStreamingError(
              upstream.status,
              await upstream.clone().text()
            )
          ) {
            streamingSupported = false;
            upstream = await requestAiCompletion(
              {
                messages,
                tools: activeTools,
                tool_choice: "auto",
                stream: false,
              },
              signal
            );
          }

          if (!upstream.ok) {
            const errorBody = await upstream.clone().text();
            if (isUnsupportedToolError(upstream.status, errorBody)) {
              throw new AiServiceError(
                "The configured NVIDIA model or deployment does not support project tools",
                501
              );
            }
            throw new AiServiceError("AI provider rejected the agent request", 502);
          }

          let roundContent = "";
          let calls: ToolCallRecord[] = [];

          if (
            streamingSupported &&
            upstream.headers.get("content-type")?.includes("text/event-stream")
          ) {
            const parsed = await consumeStreamingRound(upstream, (token) => {
              controller.enqueue(encodeSseContentChunk(token));
            });
            roundContent = parsed.content;
            calls = parsed.tool_calls;
          } else {
            const completion = completionMessage(await upstream.json());
            roundContent = completion.content ?? "";
            calls = completion.tool_calls;
            if (!calls.length && roundContent) {
              controller.enqueue(encodeSseContentChunk(roundContent));
            }
          }

          if (!calls.length) {
            finished = true;
            break;
          }

          if (toolCallsUsed + calls.length > MAX_TOOL_CALLS) {
            throw new AiServiceError(
              "The agent reached its file-operation limit; try a smaller task",
              422
            );
          }

          messages.push({
            role: "assistant",
            content: roundContent || null,
            tool_calls: calls,
          });

          const results = await Promise.all(
            calls.map(async (call) => {
              toolCallsUsed += 1;
              const result = await executeProjectTool(
                call.function.name,
                call.function.arguments,
                project,
                canWrite
              );
              if (
                call.function.name === "write_project_file" &&
                !JSON.parse(result).error
              ) {
                filesChanged = true;
              }
              return { id: call.id, result };
            })
          );

          for (const item of results) {
            messages.push({
              role: "tool",
              tool_call_id: item.id,
              content: item.result,
            });
          }
        }

        if (!finished) {
          controller.enqueue(
            encodeSseContentChunk(
              "\n\n[Stopped after reaching the maximum tool-call limit.]"
            )
          );
        }

        if (filesChanged) {
          void enqueueBackgroundJob(
            { name: "ai.refresh-summary", data: { projectId: input.projectId } },
            { jobId: `ai-summary-${input.projectId}`, delay: 500 }
          );
          void publishProjectEvent(input.projectId, {
            type: "files:changed",
            payload: {
              paths: [],
              deletedPaths: [],
              updatedByUserId: userId,
              updatedByName: "Nemotron AI",
              source: "ai-agent",
              timestamp: new Date().toISOString(),
            },
          });
        }

        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "AI stream failed unexpectedly";
        controller.enqueue(encodeSseContentChunk(`\n\n[Error: ${message}]`));
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Cache-Control": "no-store, no-transform",
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const projectAgentRequestSchema = z.object({
  workspaceId: z.string().regex(/^[a-f\d]{24}$/i),
  projectId: z.string().regex(/^[a-f\d]{24}$/i),
  activeFilePath: z.string().max(1024).optional(),
  messages: z.array(aiMessageSchema).min(1).max(40),
  stream: z.boolean().default(true),
});
