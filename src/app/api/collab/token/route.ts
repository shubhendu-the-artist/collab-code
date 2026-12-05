import { NextResponse } from "next/server";
import { z } from "zod";
import { signCollabToken } from "@/lib/collab-token";
import { getServerEnv } from "@/lib/env";
import { canReadFiles } from "@/lib/rbac";
import { resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";

const collabTokenRequestSchema = z.object({
  workspaceId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid workspaceId"),
  projectId: z.string().regex(/^[a-f\d]{24}$/i, "Invalid projectId"),
});

export async function POST(request: Request) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = collabTokenRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { workspaceId, projectId } = parsed.data;
  const access = await resolveProjectAccess(workspaceId, projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canReadFiles(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to collaborate on project files" },
      { status: 403 }
    );
  }

  try {
    const env = getServerEnv();
    const token = signCollabToken({
      userId: user.id,
      name: user.name,
      email: user.email,
      avatarColor: user.avatarColor,
      workspaceId,
      projectId,
      role: access.role,
    });

    const url =
      env.NEXT_PUBLIC_HOCUSPOCUS_URL ?? `ws://localhost:${env.HOCUSPOCUS_PORT}`;
    const socketUrl =
      env.NEXT_PUBLIC_SOCKET_URL ?? `http://localhost:${env.SOCKET_PORT}`;

    return NextResponse.json({
      token,
      url,
      socketUrl,
      role: access.role,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        avatarColor: user.avatarColor,
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to issue collaboration token",
      },
      { status: 500 }
    );
  }
}
