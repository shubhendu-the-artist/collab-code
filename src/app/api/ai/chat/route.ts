import { NextResponse } from "next/server";
import { AiServiceError } from "@/lib/ai";
import {
  createProjectAgentResponse,
  projectAgentRequestSchema,
} from "@/lib/ai-agent";
import { requireApiUser } from "@/lib/session";

export async function POST(request: Request) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = projectAgentRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    return await createProjectAgentResponse(
      parsed.data,
      user.id,
      request.signal
    );
  } catch (error) {
    if (error instanceof AiServiceError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    return NextResponse.json(
      { error: "AI request failed unexpectedly" },
      { status: 500 }
    );
  }
}
