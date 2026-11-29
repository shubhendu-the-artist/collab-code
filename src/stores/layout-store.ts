"use client";

import { create } from "zustand";
import type { BottomPanelTab, LeftSidebarTab } from "@/types/domain";

interface LayoutState {
  activeWorkspaceId: string | null;
  leftSidebarOpen: boolean;
  leftSidebarTab: LeftSidebarTab;
  explorerOpen: boolean;
  bottomPanelOpen: boolean;
  bottomPanelTab: BottomPanelTab;
  setActiveWorkspaceId: (workspaceId: string | null) => void;
  setLeftSidebarOpen: (open: boolean) => void;
  toggleLeftSidebar: () => void;
  setLeftSidebarTab: (tab: LeftSidebarTab) => void;
  setExplorerOpen: (open: boolean) => void;
  toggleExplorer: () => void;
  setBottomPanelOpen: (open: boolean) => void;
  toggleBottomPanel: () => void;
  setBottomPanelTab: (tab: BottomPanelTab) => void;
  resetLayout: () => void;
}

const DEFAULT_LAYOUT = {
  activeWorkspaceId: null,
  leftSidebarOpen: true,
  leftSidebarTab: "ai" as LeftSidebarTab,
  explorerOpen: true,
  bottomPanelOpen: true,
  bottomPanelTab: "console" as BottomPanelTab,
};

export const useLayoutStore = create<LayoutState>((set) => ({
  ...DEFAULT_LAYOUT,
  setActiveWorkspaceId: (activeWorkspaceId) => set({ activeWorkspaceId }),
  setLeftSidebarOpen: (leftSidebarOpen) => set({ leftSidebarOpen }),
  toggleLeftSidebar: () =>
    set((state) => ({ leftSidebarOpen: !state.leftSidebarOpen })),
  setLeftSidebarTab: (leftSidebarTab) =>
    set({ leftSidebarTab, leftSidebarOpen: true }),
  setExplorerOpen: (explorerOpen) => set({ explorerOpen }),
  toggleExplorer: () => set((state) => ({ explorerOpen: !state.explorerOpen })),
  setBottomPanelOpen: (bottomPanelOpen) => set({ bottomPanelOpen }),
  toggleBottomPanel: () =>
    set((state) => ({ bottomPanelOpen: !state.bottomPanelOpen })),
  setBottomPanelTab: (bottomPanelTab) =>
    set({ bottomPanelTab, bottomPanelOpen: true }),
  resetLayout: () => set(DEFAULT_LAYOUT),
}));
