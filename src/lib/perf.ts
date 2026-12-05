"use client";

export interface RuntimePerfMetrics {
  bootMs: number | null;
  mountMs: number | null;
  installMs: number | null;
  installSkipped: boolean;
  previewReadyMs: number | null;
  collabLatencyMs: number | null;
  memoryUsedMb: number | null;
  lastUpdatedAt: number | null;
}

export function getBrowserMemoryUsedMb(): number | null {
  if (typeof performance === "undefined") return null;
  const perfWithMemory = performance as Performance & {
    memory?: { usedJSHeapSize: number };
  };
  if (!perfWithMemory.memory?.usedJSHeapSize) return null;
  return Math.round((perfWithMemory.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
}
