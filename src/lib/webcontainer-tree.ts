import type { FileSystemTree } from "@webcontainer/api";
import { isIgnoredRuntimePath } from "@/lib/constants";

export interface VirtualFileEntry {
  path: string;
  type: "file" | "folder";
  content?: string;
}

export function buildFileSystemTree(
  entries: VirtualFileEntry[]
): FileSystemTree {
  const root: FileSystemTree = {};

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/^\/+/, "");
    if (!cleanPath || isIgnoredRuntimePath(`/${cleanPath}`)) continue;

    const segments = cleanPath.split("/").filter(Boolean);
    if (segments.length === 0) continue;

    let cursor: FileSystemTree = root;
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i];
      const isLast = i === segments.length - 1;

      if (isLast && entry.type === "file") {
        cursor[segment] = {
          file: { contents: entry.content ?? "" },
        };
      } else {
        const existing = cursor[segment];
        if (!existing || !("directory" in existing)) {
          cursor[segment] = { directory: {} };
        }
        const dirNode = cursor[segment];
        if ("directory" in dirNode) {
          cursor = dirNode.directory;
        }
      }
    }
  }

  return root;
}
