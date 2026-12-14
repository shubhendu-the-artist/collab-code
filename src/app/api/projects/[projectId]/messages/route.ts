import { NextResponse } from "next/server";
import type mongoose from "mongoose";
import { z } from "zod";
import { connectToDatabase } from "@/lib/db";
import { decodeDateCursor, parsePaginationParams } from "@/lib/pagination";
import { canReadProject, canWriteProject } from "@/lib/rbac";
import { publishProjectEvent } from "@/lib/redis";
import { resolveProjectAccess } from "@/lib/server-context";
import { requireApiUser } from "@/lib/session";
import { MessageModel } from "@/models/message.model";

const createMessageSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  codeSnippet: z
    .object({
      code: z.string().max(20000),
      language: z.string().trim().max(40),
      filePath: z.string().trim().max(512).optional(),
    })
    .optional(),
});

interface LeanPopulatedMessage {
  _id: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  senderId: {
    _id: mongoose.Types.ObjectId;
    name: string;
    avatarColor: string;
  };
  content: string;
  codeSnippet?: {
    code: string;
    language: string;
    filePath?: string;
  };
  reactions: Array<{ emoji: string; userIds: mongoose.Types.ObjectId[] }>;
  createdAt: Date;
  updatedAt: Date;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { projectId } = await params;
  const access = await resolveProjectAccess(projectId, user.id);
  if (access.errorResponse) return access.errorResponse;

  if (!canReadProject(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to read project messages" },
      { status: 403 }
    );
  }

  const pagination = parsePaginationParams(request.url, 50, 100);
  const cursorDate = decodeDateCursor(pagination.cursor);

  try {
    await connectToDatabase();
    const filter: Record<string, unknown> = {
      projectId: access.project._id,
      deletedAt: { $exists: false },
    };
    if (cursorDate) {
      filter.createdAt = { $lt: cursorDate };
    }

    const rows = await MessageModel.find(filter)
      .populate("senderId", "name avatarColor")
      .sort({ createdAt: -1 })
      .limit(pagination.limit + 1)
      .lean<LeanPopulatedMessage[]>();

    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    const nextCursor = hasMore
      ? sliced[sliced.length - 1]?.createdAt.toISOString() ?? null
      : null;

    const messages = sliced.reverse().map((msg) => ({
      id: msg._id.toString(),
      projectId: msg.projectId.toString(),
      sender: {
        id: msg.senderId?._id?.toString() ?? "",
        name: msg.senderId?.name ?? "Developer",
        avatarColor: msg.senderId?.avatarColor ?? "#38bdf8",
      },
      content: msg.content,
      codeSnippet: msg.codeSnippet,
      reactions: (msg.reactions ?? []).map((r) => ({
        emoji: r.emoji,
        userIds: (r.userIds ?? []).map((id) => id.toString()),
      })),
      createdAt: msg.createdAt.toISOString(),
      updatedAt: msg.updatedAt.toISOString(),
    }));

    return NextResponse.json({
      messages,
      pagination: {
        limit: pagination.limit,
        hasMore,
        nextCursor,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to load project messages" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  const { user, errorResponse } = await requireApiUser();
  if (errorResponse) return errorResponse;

  const { projectId } = await params;
  const access = await resolveProjectAccess(projectId, user.id);
  if (access.errorResponse) return access.errorResponse;
  if (!canWriteProject(access.role)) {
    return NextResponse.json(
      { error: "Insufficient permissions to send project messages" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = createMessageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();
    const created = await MessageModel.create({
      projectId: access.project._id,
      senderId: user.id,
      content: parsed.data.content,
      codeSnippet: parsed.data.codeSnippet,
    });

    const message = {
      id: created._id.toString(),
      projectId: created.projectId.toString(),
      sender: {
        id: user.id,
        name: user.name,
        avatarColor: user.avatarColor,
      },
      content: created.content,
      codeSnippet: created.codeSnippet,
      reactions: [],
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
    void publishProjectEvent(message.projectId, {
      type: "chat:message",
      payload: message,
    });

    return NextResponse.json(
      { message },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to save message" },
      { status: 500 }
    );
  }
}
