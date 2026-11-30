import { createHmac, timingSafeEqual } from "node:crypto";
import type { WorkspaceRole } from "@/types/domain";

export interface CollabTokenPayload {
  userId: string;
  name: string;
  email: string;
  avatarColor: string;
  workspaceId: string;
  projectId: string;
  role: WorkspaceRole;
  exp: number;
}

function resolveCollabSecret(): string | null {
  const secret =
    process.env.COLLAB_INTERNAL_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim();
  return secret && secret.length > 0 ? secret : null;
}

export function signCollabToken(
  payload: Omit<CollabTokenPayload, "exp">,
  ttlSeconds = 60 * 60 * 6
): string {
  const secret = resolveCollabSecret();
  if (!secret) {
    throw new Error(
      "Realtime collaboration secret is missing. Configure COLLAB_INTERNAL_SECRET or AUTH_SECRET."
    );
  }

  const fullPayload: CollabTokenPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf8").toString(
    "base64url"
  );
  const signature = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${signature}`;
}

export function verifyCollabToken(token: string): CollabTokenPayload | null {
  const secret = resolveCollabSecret();
  if (!secret || !token || !token.includes(".")) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expected = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signature, "utf8");
  if (
    expectedBuf.length !== actualBuf.length ||
    !timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as Partial<CollabTokenPayload>;
    if (
      !parsed.userId ||
      !parsed.workspaceId ||
      !parsed.projectId ||
      !parsed.role ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      userId: parsed.userId,
      name: parsed.name ?? "Developer",
      email: parsed.email ?? "",
      avatarColor: parsed.avatarColor ?? "#38bdf8",
      workspaceId: parsed.workspaceId,
      projectId: parsed.projectId,
      role: parsed.role,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}
