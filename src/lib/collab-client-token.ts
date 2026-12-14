"use client";

export interface CollabTokenInfo {
  token: string;
  url: string;
  socketUrl: string;
  expiresAtMs: number;
}

const tokenCache = new Map<string, CollabTokenInfo>();
const inflightRequests = new Map<string, Promise<CollabTokenInfo>>();

function decodeTokenExpMs(token: string): number {
  try {
    const encoded = token.split(".")[0];
    if (!encoded) return Date.now() + 5 * 60_000;
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(base64)) as { exp?: number };
    if (typeof json.exp === "number") {
      return json.exp * 1000;
    }
  } catch {
    // Fall back to short TTL
  }
  return Date.now() + 5 * 60_000;
}

export async function getCachedCollabToken(
  projectId: string
): Promise<CollabTokenInfo> {
  const key = projectId;
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAtMs - Date.now() > 120_000) {
    return cached;
  }

  const inflight = inflightRequests.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    const res = await fetch("/api/collab/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId }),
    });
    if (!res.ok) {
      let message = `Failed to obtain collaboration token (${res.status})`;
      try {
        const body = (await res.json()) as { error?: unknown };
        if (typeof body.error === "string" && body.error.length > 0) {
          message = body.error;
        }
      } catch {
        // Keep the status-based message when the response is not JSON.
      }
      throw new Error(message);
    }
    const data = (await res.json()) as {
      token: string;
      url: string;
      socketUrl?: string;
    };
    const info: CollabTokenInfo = {
      token: data.token,
      url: data.url,
      socketUrl:
        data.socketUrl ??
        (typeof window !== "undefined"
          ? `${window.location.protocol}//${window.location.hostname}:3001`
          : "http://localhost:3001"),
      expiresAtMs: decodeTokenExpMs(data.token),
    };
    tokenCache.set(key, info);
    return info;
  })();

  inflightRequests.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inflightRequests.get(key) === promise) {
      inflightRequests.delete(key);
    }
  }
}

export function invalidateCollabToken(projectId: string) {
  tokenCache.delete(projectId);
}
