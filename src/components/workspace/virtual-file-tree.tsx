"use client";

import * as React from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Pencil,
  Trash2,
} from "lucide-react";
import type { FileNode } from "@/types/domain";

interface FlatTreeItem {
  node: FileNode;
  depth: number;
  isExpanded: boolean;
}

interface VirtualFileTreeProps {
  rootFolder: FileNode;
  expandedFolders: Set<string>;
  selectedFolderId: string | null;
  activeFileId: string | null;
  onToggle: (id: string) => void;
  onSelectFolder: (id: string) => void;
  onOpenFile: (file: FileNode) => void;
  onRename: (file: FileNode) => void;
  onDelete: (file: FileNode) => void;
}

export function flattenVisibleFileTree(
  rootFolder: FileNode,
  expandedFolders: Set<string>
): FlatTreeItem[] {
  const result: FlatTreeItem[] = [];
  const visit = (node: FileNode, depth: number) => {
    const isFolder = node.type === "folder";
    const isExpanded = isFolder && expandedFolders.has(node.id);
    result.push({ node, depth, isExpanded });
    if (isExpanded && node.children.length > 0) {
      for (const child of node.children) {
        visit(child, depth + 1);
      }
    }
  };
  visit(rootFolder, 0);
  return result;
}

const FileTreeItemRow = React.memo(function FileTreeItemRow({
  item,
  isSelectedFolder,
  isActiveFile,
  onToggle,
  onSelectFolder,
  onOpenFile,
  onRename,
  onDelete,
}: {
  item: FlatTreeItem;
  isSelectedFolder: boolean;
  isActiveFile: boolean;
  onToggle: (id: string) => void;
  onSelectFolder: (id: string) => void;
  onOpenFile: (file: FileNode) => void;
  onRename: (file: FileNode) => void;
  onDelete: (file: FileNode) => void;
}) {
  const { node: file, depth, isExpanded } = item;
  const isFolder = file.type === "folder";
  const isRoot = file.path === "/";

  return (
    <div
      className={`group flex h-7 items-center gap-1 rounded px-1 text-xs ${
        isFolder && isSelectedFolder
          ? "bg-accent text-foreground"
          : !isFolder && isActiveFile
            ? "bg-accent/70 text-foreground"
            : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
      }`}
      style={{ paddingLeft: `${depth * 12 + 4}px` }}
    >
      {isFolder ? (
        <button
          type="button"
          aria-label={`${isExpanded ? "Collapse" : "Expand"} ${file.name}`}
          className="flex min-w-0 flex-1 items-center gap-1 text-left"
          onClick={() => {
            onSelectFolder(file.id);
            onToggle(file.id);
          }}
        >
          {isExpanded ? (
            <ChevronDown className="size-3 shrink-0" />
          ) : (
            <ChevronRight className="size-3 shrink-0" />
          )}
          {isExpanded ? (
            <FolderOpen className="size-3.5 shrink-0 text-amber-300" />
          ) : (
            <Folder className="size-3.5 shrink-0 text-amber-300" />
          )}
          <span className="truncate">{file.name}</span>
        </button>
      ) : (
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          onClick={() => onOpenFile(file)}
        >
          <span className="w-3 shrink-0" />
          <FileCode2 className="size-3.5 shrink-0 text-sky-400" />
          <span className="truncate">{file.name}</span>
        </button>
      )}
      {!isRoot ? (
        <span className="hidden shrink-0 items-center group-hover:flex">
          <button
            type="button"
            aria-label={`Rename ${file.name}`}
            className="rounded p-1 hover:bg-background"
            onClick={() => onRename(file)}
          >
            <Pencil className="size-3" />
          </button>
          <button
            type="button"
            aria-label={`Delete ${file.name}`}
            className="rounded p-1 text-destructive hover:bg-background"
            onClick={() => onDelete(file)}
          >
            <Trash2 className="size-3" />
          </button>
        </span>
      ) : null}
    </div>
  );
});

export function VirtualFileTree({
  rootFolder,
  expandedFolders,
  selectedFolderId,
  activeFileId,
  onToggle,
  onSelectFolder,
  onOpenFile,
  onRename,
  onDelete,
}: VirtualFileTreeProps) {
  const parentRef = React.useRef<HTMLDivElement | null>(null);

  const flatItems = React.useMemo(
    () => flattenVisibleFileTree(rootFolder, expandedFolders),
    [rootFolder, expandedFolders]
  );

  const rowVirtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 28,
    overscan: 12,
  });

  return (
    <div ref={parentRef} className="h-full w-full overflow-auto p-1.5">
      <div
        style={{
          height: `${rowVirtualizer.getTotalSize()}px`,
          width: "100%",
          position: "relative",
        }}
      >
        {rowVirtualizer.getVirtualItems().map((virtualRow) => {
          const item = flatItems[virtualRow.index];
          return (
            <div
              key={item.node.id}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              <FileTreeItemRow
                item={item}
                isSelectedFolder={selectedFolderId === item.node.id}
                isActiveFile={activeFileId === item.node.id}
                onToggle={onToggle}
                onSelectFolder={onSelectFolder}
                onOpenFile={onOpenFile}
                onRename={onRename}
                onDelete={onDelete}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
