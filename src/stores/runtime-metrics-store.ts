"use client";

import { create } from "zustand";
import type { RuntimePerfMetrics } from "@/lib/perf";

interface RuntimeMetricsState extends RuntimePerfMetrics {
  activeFilePath: string | null;
  setActiveFilePath: (path: string | null) => void;
  setMetrics: (partial: Partial<RuntimePerfMetrics>) => void;
  resetMetrics: () => void;
}

const INITIAL_STATE: RuntimePerfMetrics = {
  bootMs: null,
  mountMs: null,
  installMs: null,
  installSkipped: false,
  previewReadyMs: null,
  collabLatencyMs: null,
  memoryUsedMb: null,
  lastUpdatedAt: null,
};

export const useRuntimeMetricsStore = create<RuntimeMetricsState>((set) => ({
  ...INITIAL_STATE,
  activeFilePath: null,
  setActiveFilePath: (activeFilePath) => set({ activeFilePath }),
  setMetrics: (partial) => set((state) => ({ ...state, ...partial })),
  resetMetrics: () => set({ ...INITIAL_STATE, activeFilePath: null }),
}));
