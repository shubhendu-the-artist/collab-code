import { z } from "zod";
import { getServerEnv } from "@/lib/env";

const toolCallSchema = z.object({
  id: z.string().min(1).max(256),
  type: z.literal("function"),
  function: z.object({
    name: z.string().min(1).max(128),
    arguments: z.string().max(50_000),
  }),
});

export const aiMessageSchema = z.discriminatedUnion("role", [
  z.object({
    role: z.enum(["system", "developer", "user"]),
    content: z.string().max(50_000),
  }),
  z.object({
    role: z.literal("assistant"),
    content: z.string().max(50_000).nullable().optional(),
    tool_calls: z.array(toolCallSchema).max(32).optional(),
  }),
  z.object({
    role: z.literal("tool"),
    tool_call_id: z.string().min(1).max(256),
    content: z.string().max(50_000),
  }),
]);

const toolSchema = z.object({
  type: z.literal("function"),
  function: z.object({
    name: z.string().min(1).max(128),
    description: z.string().max(2_000).optional(),
    parameters: z.record(z.string(), z.unknown()).optional(),
    strict: z.boolean().optional(),
  }),
});

const toolChoiceSchema = z.union([
  z.enum(["auto", "none", "required"]),
  z.object({
    type: z.literal("function"),
    function: z.object({ name: z.string().min(1).max(128) }),
  }),
]);

export const aiChatRequestSchema = z.object({
  messages: z.array(aiMessageSchema).min(1).max(40),
  tools: z.array(toolSchema).max(32).optional(),
  tool_choice: toolChoiceSchema.optional(),
  stream: z.boolean().default(true),
});

export type AiMessage = z.infer<typeof aiMessageSchema>;
export type AiChatRequest = z.infer<typeof aiChatRequestSchema>;

export class AiServiceError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = "AiServiceError";
  }
}

export function isUnsupportedToolError(status: number, body: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /(?:tools?|functions?).{0,80}(?:unsupported|not supported|not available|disabled)|(?:unsupported|not supported|not available|disabled).{0,80}(?:tools?|functions?)/i.test(
    body
  );
}

export function isUnsupportedStreamingError(status: number, body: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return /(?:stream|streaming).{0,80}(?:unsupported|not supported|not available)|(?:unsupported|not supported|not available).{0,80}(?:stream|streaming)/i.test(
    body
  );
}

async function postCompletion(
  payload: Record<string, unknown>,
  signal: AbortSignal,
  env: ReturnType<typeof getServerEnv>
): Promise<Response> {
  const endpoint = `${env.NVIDIA_API_BASE_URL.replace(/\/+$/, "")}/chat/completions`;

  try {
    return await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.NVIDIA_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...payload,
        model: env.NVIDIA_MODEL_ID,
      }),
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(env.AI_REQUEST_TIMEOUT_MS),
      ]),
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new AiServiceError("AI request timed out", 504);
    }
    if (signal.aborted) {
      throw new AiServiceError("AI request was cancelled", 499);
    }
    throw new AiServiceError("Could not connect to the AI provider", 502);
  }
}

export async function requestAiCompletion(
  payload: Record<string, unknown>,
  signal: AbortSignal
): Promise<Response> {
  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch {
    throw new AiServiceError("AI service configuration is invalid", 503);
  }
  if (!env.NVIDIA_API_KEY) {
    throw new AiServiceError("AI service is not configured", 503);
  }
  return postCompletion(payload, signal, env);
}

export async function createAiChatResponse(
  input: AiChatRequest,
  signal: AbortSignal
): Promise<Response> {
  let env: ReturnType<typeof getServerEnv>;
  try {
    env = getServerEnv();
  } catch {
    throw new AiServiceError("AI service configuration is invalid", 503);
  }
  if (!env.NVIDIA_API_KEY) {
    throw new AiServiceError("AI service is not configured", 503);
  }

  const payload: Record<string, unknown> = {
    messages: input.messages,
    stream: input.stream,
  };
  if (input.tools?.length) payload.tools = input.tools;
  if (input.tool_choice) payload.tool_choice = input.tool_choice;

  let upstream = await postCompletion(payload, signal, env);
  let toolsFallback = false;
  let streamingFallback = false;

  if (
    !upstream.ok &&
    input.tools?.length &&
    isUnsupportedToolError(upstream.status, await upstream.clone().text())
  ) {
    payload.tools = undefined;
    payload.tool_choice = undefined;
    toolsFallback = true;
    upstream = await postCompletion(payload, signal, env);
  }

  if (
    !upstream.ok &&
    input.stream &&
    isUnsupportedStreamingError(upstream.status, await upstream.clone().text())
  ) {
    payload.stream = false;
    streamingFallback = true;
    upstream = await postCompletion(payload, signal, env);
  }

  if (!upstream.ok) {
    throw new AiServiceError("AI provider rejected the request", 502);
  }
  if (!upstream.body) {
    throw new AiServiceError("AI provider returned an empty response", 502);
  }

  const headers = new Headers({
    "Cache-Control": "no-store, no-transform",
    "Content-Type":
      upstream.headers.get("content-type") ?? "application/json",
    "X-Content-Type-Options": "nosniff",
  });
  if (toolsFallback) headers.set("X-AI-Tools-Fallback", "true");
  if (streamingFallback) headers.set("X-AI-Streaming-Fallback", "true");

  return new Response(upstream.body, { status: 200, headers });
}
