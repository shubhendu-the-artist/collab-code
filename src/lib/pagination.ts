import { z } from "zod";

const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: z.string().trim().min(1).max(256).optional(),
  offset: z.coerce.number().int().min(0).max(50_000).optional(),
});

export interface PaginationParams {
  limit: number;
  cursor?: string;
  offset: number;
  isPaginatedRequest: boolean;
}

export function parsePaginationParams(
  url: string,
  defaultLimit = 50,
  maxLimit = 200
): PaginationParams {
  const { searchParams } = new URL(url);
  const rawLimit = searchParams.get("limit") ?? undefined;
  const rawCursor = searchParams.get("cursor") ?? undefined;
  const rawOffset = searchParams.get("offset") ?? undefined;

  const parsed = paginationSchema.safeParse({
    limit: rawLimit,
    cursor: rawCursor,
    offset: rawOffset,
  });

  const isPaginatedRequest =
    rawLimit !== undefined || rawCursor !== undefined || rawOffset !== undefined;

  if (!parsed.success) {
    return {
      limit: Math.min(defaultLimit, maxLimit),
      offset: 0,
      isPaginatedRequest,
    };
  }

  return {
    limit: Math.min(parsed.data.limit ?? defaultLimit, maxLimit),
    cursor: parsed.data.cursor,
    offset: parsed.data.offset ?? 0,
    isPaginatedRequest,
  };
}

export function decodeDateCursor(cursor?: string): Date | null {
  if (!cursor) return null;
  const timestamp = Date.parse(cursor);
  if (Number.isNaN(timestamp)) return null;
  return new Date(timestamp);
}
