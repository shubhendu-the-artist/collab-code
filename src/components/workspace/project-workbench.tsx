"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus,
  Folder,
  FolderOpen,
  Pencil,
  Play,
  RefreshCw,
  Terminal,
  Trash2,
  X,
  Globe,
  ExternalLink,
} from "lucide-react";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLayoutStore } from "@/stores/layout-store";
import type { FileNode, SaveStatus } from "@/types/domain";
import type * as Monaco from "monaco-editor";
import {
  ConsoleOutput,
  type ConsoleMessage,
} from "@/components/workspace/console-output";
import { Preview } from "@/components/workspace/preview";
import {
  detectLanguageFromFilename,
} from "@/lib/constants";

const PREVIEW_TAB_ID = "__preview__";
const HTML_TAGS = [
  "a",
  "abbr",
  "area",
  "article",
  "aside",
  "audio",
  "b",
  "base",
  "blockquote",
  "body",
  "br",
  "button",
  "canvas",
  "caption",
  "cite",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "details",
  "div",
  "dl",
  "dt",
  "embed",
  "em",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hr",
  "html",
  "iframe",
  "img",
  "ins",
  "input",
  "kbd",
  "label",
  "li",
  "link",
  "main",
  "mark",
  "meta",
  "meter",
  "nav",
  "noscript",
  "object",
  "ol",
  "optgroup",
  "option",
  "output",
  "p",
  "picture",
  "pre",
  "progress",
  "q",
  "ruby",
  "s",
  "samp",
  "script",
  "section",
  "select",
  "small",
  "source",
  "span",
  "strong",
  "style",
  "sub",
  "summary",
  "sup",
  "tfoot",
  "table",
  "tbody",
  "td",
  "textarea",
  "th",
  "thead",
  "time",
  "title",
  "track",
  "tr",
  "u",
  "ul",
  "var",
  "video",
  "wbr",
];
const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const MonacoEditor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
      Loading editor...
    </div>
  ),
});

interface ProjectWorkbenchProps {
  workspaceId?: string;
  projectId?: string;
  onSaveStatusChange: (status: SaveStatus) => void;
  onProjectNameChange: (name: string) => void;
  onPreviewUrlChange: (url: string | null) => void;
}

interface EditorDocument {
  id: string;
  name: string;
  path: string;
  language: string;
  content: string;
  savedContent: string;
}

interface ProjectFileResponse extends FileNode {
  content: string;
}

type FileDialogAction =
  | { kind: "create"; type: "file" | "folder"; parentId: string | null }
  | { kind: "rename"; file: FileNode };

function projectApi(workspaceId: string, projectId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
}

async function getErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? fallback;
  } catch {
    return fallback;
  }
}

const BINARY_FILE_EXTENSION =
  /\.(?:png|jpe?g|gif|webp|ico|bmp|svgz|woff2?|ttf|otf|eot|pdf|zip|gz|tar|mp[34]|wav|wasm|exe|dll|so|dylib)$/i;

function isSupportedFile(name: string): boolean {
  return !BINARY_FILE_EXTENSION.test(name);
}

function languageFromName(name: string): string {
  return detectLanguageFromFilename(name);
}

export function ProjectWorkbench({
  workspaceId,
  projectId,
  onSaveStatusChange,
  onProjectNameChange,
  onPreviewUrlChange,
}: ProjectWorkbenchProps) {
  const {
    explorerOpen,
    bottomPanelOpen,
    toggleBottomPanel,
  } = useLayoutStore();
  const [files, setFiles] = React.useState<FileNode[]>([]);
  const [tabs, setTabs] = React.useState<EditorDocument[]>([]);
  const [activeFileId, setActiveFileId] = React.useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = React.useState<Set<string>>(
    new Set()
  );
  const [selectedFolderId, setSelectedFolderId] = React.useState<string | null>(
    null
  );
  const [loading, setLoading] = React.useState(Boolean(workspaceId && projectId));
  const [error, setError] = React.useState<string | null>(null);
  const [dialogAction, setDialogAction] =
    React.useState<FileDialogAction | null>(null);
  const [dialogName, setDialogName] = React.useState("");
  const [mutationLoading, setMutationLoading] = React.useState(false);
  const [newFileType, setNewFileType] = React.useState<"html" | "css" | "js">(
    "html"
  );

  const [consoleMessages, setConsoleMessages] = React.useState<ConsoleMessage[]>(
    []
  );
  const consoleIdRef = React.useRef(0);
  const [previewHtml, setPreviewHtml] = React.useState<string | null>(null);
  const previewBlobUrlRef = React.useRef<string | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);

  const rootFolder = files.find((file) => file.path === "/");
  const activeTab = tabs.find((tab) => tab.id === activeFileId) ?? null;

  const loadProject = React.useCallback(async () => {
    if (!workspaceId || !projectId) return;
    setLoading(true);
    setError(null);
    try {
      const base = projectApi(workspaceId, projectId);
      const [projectResponse, filesResponse] = await Promise.all([
        fetch(base),
        fetch(`${base}/files`),
      ]);
      if (!projectResponse.ok) {
        throw new Error(await getErrorMessage(projectResponse, "Failed to load project"));
      }
      if (!filesResponse.ok) {
        throw new Error(await getErrorMessage(filesResponse, "Failed to load project files"));
      }
      const projectBody = (await projectResponse.json()) as {
        project: { name: string };
      };
      let filesBody = (await filesResponse.json()) as { files: FileNode[] };
      const rootFolder = filesBody.files.find((file) => file.path === "/");
      if (!rootFolder || rootFolder.children.length === 0) {
        const initializeResponse = await fetch(`${base}/files`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ initializeStarterFiles: true }),
        });
        if (!initializeResponse.ok) {
          throw new Error(
            await getErrorMessage(
              initializeResponse,
              "Failed to initialize project files"
            )
          );
        }

        const refreshedFilesResponse = await fetch(`${base}/files`);
        if (!refreshedFilesResponse.ok) {
          throw new Error(
            await getErrorMessage(
              refreshedFilesResponse,
              "Failed to load initialized project files"
            )
          );
        }
        filesBody = (await refreshedFilesResponse.json()) as {
          files: FileNode[];
        };
      }
      setFiles(filesBody.files);
      onProjectNameChange(projectBody.project.name);
      const root = filesBody.files.find((file) => file.path === "/");
      setSelectedFolderId(root?.id ?? null);
      setExpandedFolders(root ? new Set([root.id]) : new Set());
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Failed to load project"
      );
    } finally {
      setLoading(false);
    }
  }, [onProjectNameChange, projectId, workspaceId]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProject();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProject]);

  React.useEffect(() => {
    function handleConsoleMessage(event: MessageEvent) {
      if (!event.data || event.data.type !== "console") return;
      const { level, text } = event.data;
      if (
        level !== "log" &&
        level !== "info" &&
        level !== "warn" &&
        level !== "error" &&
        level !== "debug"
      ) {
        return;
      }
      setConsoleMessages((current) => {
        const next = [
          ...current,
          {
            id: consoleIdRef.current++,
            level,
            text: String(text ?? ""),
            time: Date.now(),
          },
        ];
        return next.slice(-500);
      });
    }

    window.addEventListener("message", handleConsoleMessage);
    return () => window.removeEventListener("message", handleConsoleMessage);
  }, []);

  const buildPreview = async () => {
    const htmlExtension = (name: string) => name.endsWith(".html");

    const flattenFileNodes = (nodes: FileNode[]): FileNode[] => {
      let result: FileNode[] = [];
      for (const node of nodes) {
        result.push(node);
        if (node.children && node.children.length > 0) {
          result = result.concat(flattenFileNodes(node.children));
        }
      }
      return result;
    };

    const allFiles = flattenFileNodes(files);

    const fetchFileContent = async (fileId: string): Promise<string> => {
      if (!workspaceId || !projectId) return "";
      try {
        const response = await fetch(
          `${projectApi(workspaceId, projectId)}/files/${encodeURIComponent(fileId)}`
        );
        if (!response.ok) return "";
        const body = (await response.json()) as { file: ProjectFileResponse };
        return body.file.content ?? "";
      } catch {
        return "";
      }
    };

    const getFileContent = async (
      file: { id: string; name: string } | undefined
    ): Promise<string> => {
      if (!file) return "";
      const openTab = tabs.find((tab) => tab.id === file.id);
      if (openTab) return openTab.content;
      return fetchFileContent(file.id);
    };

    const htmlFileNode =
      allFiles.find((f) => f.type === "file" && f.name === "index.html") ??
      allFiles.find((f) => f.type === "file" && htmlExtension(f.name));
    const htmlTabFile =
      tabs.find((tab) => htmlExtension(tab.name) || tab.language === "html");
    const htmlFile = htmlFileNode ?? htmlTabFile;

    const htmlContent = htmlFile ? await getFileContent(htmlFile) : "";

    const connectedCssFiles = new Set<string>();
    const connectedJsFiles = new Set<string>();
    if (htmlContent) {
      const linkRegex = /<link[^>]*href=["']([^"']+)["'][^>]*>/gi;
      let linkMatch;
      while ((linkMatch = linkRegex.exec(htmlContent)) !== null) {
        connectedCssFiles.add(linkMatch[1].replace(/^\.\//, ""));
      }
      const scriptRegex = /<script[^>]*src=["']([^"']+)["'][^>]*>/gi;
      let scriptMatch;
      while ((scriptMatch = scriptRegex.exec(htmlContent)) !== null) {
        connectedJsFiles.add(scriptMatch[1].replace(/^\.\//, ""));
      }
    }

    const cssFile = allFiles.find(
      (f) => f.type === "file" && connectedCssFiles.has(f.name)
    );
    const jsFile = allFiles.find(
      (f) => f.type === "file" && connectedJsFiles.has(f.name)
    );

    const [cssContent, jsContent] = await Promise.all([
      getFileContent(cssFile),
      getFileContent(jsFile),
    ]);

    const previewDocument = new DOMParser().parseFromString(
      htmlContent || "<!DOCTYPE html><html><head></head><body></body></html>",
      "text/html"
    );
    const bridgeScript = previewDocument.createElement("script");
    bridgeScript.textContent = `(function(){
  var parent = window.parent;
  function send(level, text){
    parent.postMessage({ type: "console", level: level, text: String(text) }, "*");
  }
  ["log","info","warn","error","debug"].forEach(function(level){
    var original = console[level];
    if (typeof original !== "function") return;
    console[level] = function(){
      var args = Array.prototype.slice.call(arguments);
      var text = args.map(function(value){
        if (typeof value === "object" && value !== null) {
          try { return JSON.stringify(value); } catch(e) { return String(value); }
        }
        return String(value);
      }).join(" ");
      send(level, text);
      original.apply(console, arguments);
    };
  });
  window.addEventListener("error", function(event){
    send("error", String(event.message || event.error || "Error"));
  });
  window.addEventListener("unhandledrejection", function(event){
    send("error", String(event.reason || "Unhandled rejection"));
  });
})();`;
    previewDocument.head.prepend(bridgeScript);

    if (cssContent) {
      const style = previewDocument.createElement("style");
      style.textContent = cssContent;
      previewDocument.head.append(style);
    }

    if (jsContent) {
      const projectScript = previewDocument.createElement("script");
      projectScript.textContent = jsContent.replace(
        /<\/script/gi,
        "<\\/script"
      );
      previewDocument.body.append(projectScript);
    }

    const documentHtml = `<!DOCTYPE html>\n${previewDocument.documentElement.outerHTML}`;

    if (previewBlobUrlRef.current) {
      URL.revokeObjectURL(previewBlobUrlRef.current);
    }
    const blob = new Blob([documentHtml], { type: "text/html" });
    previewBlobUrlRef.current = URL.createObjectURL(blob);

    setPreviewHtml(documentHtml);
    setPreviewLoading(false);
    setPreviewError(null);
  };

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    buildPreview();
  }, [tabs]);

  React.useEffect(() => {
    onPreviewUrlChange(previewHtml);
  }, [previewHtml, onPreviewUrlChange]);

  React.useEffect(() => {
    return () => {
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
        previewBlobUrlRef.current = null;
      }
    };
  }, []);

  React.useEffect(() => {
    if (!activeTab || activeTab.content === activeTab.savedContent) {
      onSaveStatusChange("saved");
      return;
    }

    let cancelled = false;
    const timeout = window.setTimeout(async () => {
      if (!workspaceId || !projectId) return;
      onSaveStatusChange("saving");
      try {
        const response = await fetch(
          `${projectApi(workspaceId, projectId)}/files/${encodeURIComponent(activeTab.id)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: activeTab.content }),
          }
        );
        if (!response.ok) {
          throw new Error(await getErrorMessage(response, "Failed to save file"));
        }
        if (cancelled) return;
        setTabs((current) =>
          current.map((tab) =>
            tab.id === activeTab.id
              ? { ...tab, savedContent: activeTab.content }
              : tab
          )
        );
        setError(null);
        onSaveStatusChange("saved");
      } catch (saveError) {
        if (!cancelled) {
          onSaveStatusChange("error");
          setError(
            saveError instanceof Error ? saveError.message : "Failed to save file"
          );
        }
      }
    }, 750);

    onSaveStatusChange("unsaved");
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [
    activeTab,
    onSaveStatusChange,
    projectId,
    workspaceId,
  ]);

  const refreshFiles = React.useCallback(async () => {
    if (!workspaceId || !projectId) return;
    try {
      const response = await fetch(`${projectApi(workspaceId, projectId)}/files`);
      if (!response.ok) {
        throw new Error(await getErrorMessage(response, "Failed to refresh files"));
      }
      const body = (await response.json()) as { files: FileNode[] };
      setFiles(body.files);
      setError(null);
    } catch (refreshError) {
      setError(
        refreshError instanceof Error
          ? refreshError.message
          : "Failed to refresh files"
      );
    }
  }, [projectId, workspaceId]);

  const refreshAfterAgent = React.useCallback(async () => {
    await refreshFiles();
    if (!workspaceId || !projectId) return;

    const cleanTabs = tabs.filter((tab) => tab.content === tab.savedContent);
    const refreshedTabs = await Promise.all(
      cleanTabs.map(async (tab) => {
        try {
          const response = await fetch(
            `${projectApi(workspaceId, projectId)}/files/${encodeURIComponent(tab.id)}`
          );
          if (!response.ok) return null;
          const body = (await response.json()) as {
            file: ProjectFileResponse;
          };
          return body.file;
        } catch {
          return null;
        }
      })
    );
    const refreshedById = new Map(
      refreshedTabs
        .filter((file): file is ProjectFileResponse => file !== null)
        .map((file) => [file.id, file])
    );
    setTabs((current) =>
      current.map((tab) => {
        const file = refreshedById.get(tab.id);
        if (!file || tab.content !== tab.savedContent) return tab;
        const content = file.content ?? "";
        return {
          ...tab,
          name: file.name,
          path: file.path,
          language: languageFromName(file.name),
          content,
          savedContent: content,
        };
      })
    );
  }, [projectId, refreshFiles, tabs, workspaceId]);

  React.useEffect(() => {
    const handleAgentFinished = () => {
      void refreshAfterAgent();
    };
    window.addEventListener("devsync:ai-agent-finished", handleAgentFinished);
    return () =>
      window.removeEventListener(
        "devsync:ai-agent-finished",
        handleAgentFinished
      );
  }, [refreshAfterAgent]);

  const handleRefreshPreview = React.useCallback(async () => {
    setPreviewLoading(true);
    await buildPreview();
    setPreviewLoading(false);
  }, [buildPreview]);

  const clearConsole = React.useCallback(() => {
    setConsoleMessages([]);
  }, []);

  const openFile = React.useCallback(
    async (file: FileNode) => {
      if (!workspaceId || !projectId) return;
      if (!isSupportedFile(file.name)) {
        setError("This file type is not supported by the editor.");
        return;
      }
      const existing = tabs.find((tab) => tab.id === file.id);
      if (existing) {
        setActiveFileId(file.id);
        return;
      }
      try {
        const response = await fetch(
          `${projectApi(workspaceId, projectId)}/files/${encodeURIComponent(file.id)}`
        );
        if (!response.ok) {
          throw new Error(await getErrorMessage(response, "Failed to open file"));
        }
        const body = (await response.json()) as { file: ProjectFileResponse };
        const document: EditorDocument = {
          id: body.file.id,
          name: body.file.name,
          path: body.file.path,
          language: languageFromName(body.file.name),
          content: body.file.content ?? "",
          savedContent: body.file.content ?? "",
        };
        setTabs((current) =>
          current.some((tab) => tab.id === document.id)
            ? current
            : [...current, document]
        );
        setActiveFileId(document.id);
        onSaveStatusChange("saved");
        setError(null);
      } catch (openError) {
        setError(
          openError instanceof Error ? openError.message : "Failed to open file"
        );
      }
    },
    [onSaveStatusChange, projectId, tabs, workspaceId]
  );

  const closeTab = (tab: EditorDocument) => {
    if (
      tab.content !== tab.savedContent &&
      !window.confirm(`Discard unsaved changes in ${tab.name}?`)
    ) {
      return;
    }
    const nextTabs = tabs.filter((item) => item.id !== tab.id);
    setTabs(nextTabs);
    if (activeFileId === tab.id) {
      const nextActiveTab = nextTabs.at(-1);
      setActiveFileId(nextActiveTab?.id ?? null);
      onSaveStatusChange(
        nextActiveTab && nextActiveTab.content !== nextActiveTab.savedContent
          ? "unsaved"
          : "saved"
      );
    }
  };

  const showFileDialog = (action: FileDialogAction) => {
    setDialogAction(action);
    setDialogName(action.kind === "rename" ? action.file.name : "");
  };

  const submitFileDialog = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workspaceId || !projectId || !dialogAction) return;
    const baseName = dialogName.trim();
    if (!baseName) return;
    const name =
      dialogAction.kind === "create"
        ? baseName.endsWith(`.${newFileType}`)
          ? baseName
          : `${baseName}.${newFileType}`
        : baseName;
    if (
      dialogAction.kind === "create" &&
      dialogAction.type === "file" &&
      !isSupportedFile(name)
    ) {
      setError("Only .html, .css, and .js files can be created.");
      return;
    }

    setMutationLoading(true);
    setError(null);
    try {
      const base = projectApi(workspaceId, projectId);
      const response =
        dialogAction.kind === "create"
          ? await fetch(`${base}/files`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                name,
                type: dialogAction.type,
                parentId: dialogAction.parentId ?? undefined,
              }),
            })
          : await fetch(
              `${base}/files/${encodeURIComponent(dialogAction.file.id)}`,
              {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name }),
              }
            );
      if (!response.ok) {
        throw new Error(await getErrorMessage(response, "File operation failed"));
      }
      const body = (await response.json()) as { file: ProjectFileResponse };
      setDialogAction(null);
      await refreshFiles();
      if (dialogAction.kind === "create" && dialogAction.type === "file") {
        await openFile(body.file);
      } else if (dialogAction.kind === "rename") {
        setTabs((current) =>
          current.map((tab) => {
            if (tab.id === body.file.id) {
              return { ...tab, name: body.file.name, path: body.file.path };
            }
            if (
              dialogAction.file.type === "folder" &&
              tab.path.startsWith(`${dialogAction.file.path}/`)
            ) {
              return {
                ...tab,
                path: `${body.file.path}${tab.path.slice(dialogAction.file.path.length)}`,
              };
            }
            return tab;
          })
        );
      }
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "File operation failed"
      );
    } finally {
      setMutationLoading(false);
    }
  };

  const deleteFile = async (file: FileNode) => {
    if (!workspaceId || !projectId) return;
    if (!window.confirm(`Delete ${file.name}?`)) return;
    setError(null);
    try {
      const response = await fetch(
        `${projectApi(workspaceId, projectId)}/files/${encodeURIComponent(file.id)}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        throw new Error(await getErrorMessage(response, "Failed to delete file"));
      }
      setTabs((current) => current.filter((tab) => tab.id !== file.id));
      setActiveFileId((current) =>
        current === file.id
          ? tabs.filter((tab) => tab.id !== file.id).at(-1)?.id ?? null
          : current
      );
      await refreshFiles();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "Failed to delete file"
      );
    }
  };

  const updateContent = (content: string | undefined) => {
    if (!activeFileId) return;
    setTabs((current) =>
      current.map((tab) =>
        tab.id === activeFileId ? { ...tab, content: content ?? "" } : tab
      )
    );
  };

  if (!workspaceId || !projectId) {
    return (
      <main className="flex min-w-0 flex-1 items-center justify-center bg-background p-6">
        <EmptyState
          icon={FolderOpen}
          title="Choose a project"
          description="Open a project from the dashboard to browse and edit its files."
        />
      </main>
    );
  }

  return (
    <>
      {explorerOpen ? (
        <aside className="flex h-52 w-full shrink-0 flex-col border-b border-border bg-card/50 lg:h-auto lg:w-60 lg:border-b-0 lg:border-r">
          <div className="flex h-9 items-center justify-between border-b border-border px-3">
            <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Explorer
            </span>
            <div className="flex items-center gap-0.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    aria-label="New file"
                  >
                    <FilePlus className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuLabel>New file</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => {
                      setNewFileType("html");
                      showFileDialog({
                        kind: "create",
                        type: "file",
                        parentId: selectedFolderId ?? rootFolder?.id ?? null,
                      });
                    }}
                  >
                    HTML file (.html)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setNewFileType("css");
                      showFileDialog({
                        kind: "create",
                        type: "file",
                        parentId: selectedFolderId ?? rootFolder?.id ?? null,
                      });
                    }}
                  >
                    CSS file (.css)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setNewFileType("js");
                      showFileDialog({
                        kind: "create",
                        type: "file",
                        parentId: selectedFolderId ?? rootFolder?.id ?? null,
                      });
                    }}
                  >
                    JavaScript file (.js)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                aria-label="Refresh files"
                disabled={!rootFolder}
                onClick={() => void refreshFiles()}
              >
                <RefreshCw className="size-3.5" />
              </Button>
            </div>
          </div>
          {error ? (
            <p role="alert" className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
              {error}
            </p>
          ) : null}
          <ScrollArea className="min-h-0 flex-1">
            {loading ? (
              <p className="p-3 text-xs text-muted-foreground">Loading files...</p>
            ) : rootFolder ? (
              <div className="p-1.5">
                <FileTreeRow
                  file={rootFolder}
                  level={0}
                  expandedFolders={expandedFolders}
                  selectedFolderId={selectedFolderId}
                  activeFileId={activeFileId}
                  onToggle={(id) =>
                    setExpandedFolders((current) => {
                      const next = new Set(current);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  onSelectFolder={(id) => setSelectedFolderId(id)}
                  onOpenFile={(file) => void openFile(file)}
                  onRename={(file) =>
                    showFileDialog({ kind: "rename", file })
                  }
                  onDelete={(file) => void deleteFile(file)}
                />
              </div>
            ) : (
              <EmptyState
                compact
                icon={FolderOpen}
                title="No files yet"
                description="Create a file or folder to get started."
              />
            )}
          </ScrollArea>
        </aside>
      ) : null}

      <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <div className="flex h-9 shrink-0 items-center gap-1 overflow-hidden border-b border-border bg-card/40 px-2">
          <div className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {tabs.length === 0 ? (
              <span className="px-2 text-xs text-muted-foreground">No files open</span>
            ) : (
              tabs.map((tab) => (
              <div
                key={tab.id}
                className={`inline-flex h-full shrink-0 items-center gap-1.5 border border-b-0 px-2 text-xs ${
                  activeFileId === tab.id
                    ? "border-border bg-background text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-accent/50"
                }`}
              >
                <button
                  type="button"
                  title={tab.path}
                  className="flex h-full items-center gap-1.5"
                  onClick={() => {
                    setActiveFileId(tab.id);
                    onSaveStatusChange(
                      tab.content !== tab.savedContent ? "unsaved" : "saved"
                    );
                  }}
                >
                  <FileCode2 className="size-3.5 text-primary" />
                  <span>{tab.name}</span>
                  {tab.content !== tab.savedContent ? (
                    <span aria-label="Unsaved changes" className="size-1.5 rounded-full bg-primary" />
                  ) : null}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${tab.name}`}
                  className="rounded p-0.5 hover:bg-accent"
                  onClick={() => closeTab(tab)}
                >
                  <X className="size-3" />
                </button>
              </div>
              ))
            )}
            {previewHtml && (
              <div
                key={PREVIEW_TAB_ID}
                className={`inline-flex h-full shrink-0 items-center gap-1.5 border border-b-0 px-2 text-xs ${
                  activeFileId === PREVIEW_TAB_ID
                    ? "border-border bg-background text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-accent/50"
                }`}
              >
                <button
                  type="button"
                  className="flex h-full items-center gap-1.5"
                  onClick={() => {
                    setActiveFileId(PREVIEW_TAB_ID);
                    onSaveStatusChange("saved");
                  }}
                >
                  <Globe className="size-3.5 text-primary" />
                  <span>Browser Output</span>
                </button>
                <button
                  type="button"
                  aria-label="Close preview tab"
                  className="rounded p-0.5 hover:bg-accent"
                  onClick={() => {
                    setActiveFileId(tabs.at(-1)?.id ?? tabs[0]?.id ?? null);
                  }}
                >
                  <X className="size-3" />
                </button>
              </div>
            )}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                clearConsole();
                void handleRefreshPreview();
                setActiveFileId(PREVIEW_TAB_ID);
              }}
              disabled={false}
              title="Run / Show preview"
            >
              <Play className="size-3.5 mr-1.5" />
              Run
            </Button>
          </div>
        </div>

        {error ? (
          <p role="alert" className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <div className="min-h-0 flex-1">
          {activeFileId === PREVIEW_TAB_ID ? (
            <div className="flex h-full flex-col min-w-0">
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-card/50 px-3 text-xs">
                <span className="font-medium text-foreground">Browser Output</span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      void handleRefreshPreview();
                    }}
                    disabled={previewLoading}
                    title="Refresh preview"
                  >
                    <RefreshCw className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      if (previewBlobUrlRef.current) {
                        window.open(previewBlobUrlRef.current, "_blank", "noopener,noreferrer");
                      }
                    }}
                    disabled={!previewHtml || previewLoading}
                    title="Open in new tab"
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      setActiveFileId(tabs.at(-1)?.id ?? tabs[0]?.id ?? null);
                    }}
                    title="Close preview tab"
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              </div>
              <div className="flex-1 min-h-0 relative overflow-hidden">
                <Preview
                  html={previewHtml}
                  isLoading={previewLoading}
                  error={previewError}
                  onRefresh={handleRefreshPreview}
                />
              </div>
            </div>
          ) : activeTab ? (
            <MonacoEditor
              height="100%"
              language={activeTab.language}
              value={activeTab.content}
              theme="vs-dark"
              onChange={updateContent}
              onMount={(editor, monaco) => {
                const model = editor.getModel();
                if (!model) return undefined;

                const disposable = monaco.languages.registerCompletionItemProvider(
                  ["html", "javascript", "typescript", "css", "json", "text", "plaintext"],
                  {
                    triggerCharacters: ["<"],
                    provideCompletionItems: (
                      model: Monaco.editor.ITextModel,
                      position: Monaco.Position
                    ) => {
                      if (model.getLanguageId() === "html") {
                        const linePrefix = model
                          .getLineContent(position.lineNumber)
                          .slice(0, position.column - 1);
                        const tagPrefix = /<\/?[a-zA-Z]?[\w-]*$/.exec(
                          linePrefix
                        );
                        if (tagPrefix) {
                          const tagStartColumn =
                            tagPrefix.index +
                            (tagPrefix[0].startsWith("</") ? 3 : 2);
                          const tagRange = {
                            startLineNumber: position.lineNumber,
                            endLineNumber: position.lineNumber,
                            startColumn: tagStartColumn,
                            endColumn: position.column,
                          };
                          return {
                            suggestions: HTML_TAGS.map((tag) => ({
                              label: tag,
                              kind: monaco.languages.CompletionItemKind.Keyword,
                              insertText: tag,
                              range: tagRange,
                            })),
                          };
                        }
                      }

                      return { suggestions: [] };
                    },
                  }
                );

                const autoCloseDisposable = editor.onKeyUp((event) => {
                  if (
                    event.browserEvent.key !== ">" ||
                    model.getLanguageId() !== "html"
                  ) {
                    return;
                  }

                  const position = editor.getPosition();
                  if (!position) return;

                  const linePrefix = model
                    .getLineContent(position.lineNumber)
                    .slice(0, position.column - 1);
                  const openingTag = /<([A-Za-z][\w:-]*)\b[^<>]*>$/.exec(
                    linePrefix
                  );
                  if (
                    !openingTag ||
                    /\/\s*>$/.test(linePrefix) ||
                    VOID_HTML_TAGS.has(openingTag[1].toLowerCase())
                  ) {
                    return;
                  }

                  const lineCount = model.getLineCount();
                  const remainingText = model.getValueInRange(
                    new monaco.Range(
                      position.lineNumber,
                      position.column,
                      lineCount,
                      model.getLineMaxColumn(lineCount)
                    )
                  );
                  const closingTagPattern = new RegExp(
                    `^\\s*</${openingTag[1]}\\s*>`,
                    "i"
                  );
                  if (closingTagPattern.test(remainingText)) return;

                  editor.executeEdits("html-auto-close-tag", [
                    {
                      range: new monaco.Range(
                        position.lineNumber,
                        position.column,
                        position.lineNumber,
                        position.column
                      ),
                      text: `</${openingTag[1]}>`,
                      forceMoveMarkers: true,
                    },
                  ]);
                  editor.setPosition(position);
                });

                return () => {
                  disposable.dispose();
                  autoCloseDisposable.dispose();
                };
              }}
              options={{
                automaticLayout: true,
                fontFamily: "var(--font-mono)",
                fontSize: 13,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                tabSize: 2,
                wordWrap: "on",
                padding: { top: 12 },
                wordBasedSuggestions: "allDocuments",
                suggest: {
                  insertMode: "insert",
                },
                parameterHints: { enabled: true },
                hover: { enabled: "on" },
              }}
            />
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <EmptyState
                icon={FileCode2}
                title="Open a file to start coding"
                description="Select a file in the explorer. Changes are saved automatically."
              />
            </div>
          )}
        </div>

        {bottomPanelOpen ? (
          <section className="flex h-48 shrink-0 flex-col border-t border-border bg-card">
            <div className="flex items-center justify-between border-b border-border px-2.5 py-1">
              <div className="flex items-center gap-1.5">
                <Terminal className="size-3.5 text-primary" />
                <span className="text-[11px] font-medium text-foreground">Console</span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-6"
                  onClick={clearConsole}
                  title="Clear console"
                >
                  <Trash2 className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-6"
                  aria-label="Close bottom panel"
                  onClick={toggleBottomPanel}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            </div>
            <ConsoleOutput messages={consoleMessages} />
          </section>
        ) : null}
      </main>

      <Dialog
        open={dialogAction !== null}
        onOpenChange={(open) => {
          if (!open && !mutationLoading) setDialogAction(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialogAction?.kind === "rename"
                ? "Rename"
                : `Create ${dialogAction?.type ?? "file"}`}
            </DialogTitle>
            <DialogDescription>
              Enter a name. Path separators are not allowed.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitFileDialog} className="mt-4 space-y-3">
            <Input
              autoFocus
              value={dialogName}
              onChange={(event) => setDialogName(event.target.value)}
              aria-label="File or folder name"
              maxLength={255}
              required
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDialogAction(null)}
                disabled={mutationLoading}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={mutationLoading}>
                {mutationLoading ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FileTreeRow({
  file,
  level,
  expandedFolders,
  selectedFolderId,
  activeFileId,
  onToggle,
  onSelectFolder,
  onOpenFile,
  onRename,
  onDelete,
}: {
  file: FileNode;
  level: number;
  expandedFolders: Set<string>;
  selectedFolderId: string | null;
  activeFileId: string | null;
  onToggle: (id: string) => void;
  onSelectFolder: (id: string) => void;
  onOpenFile: (file: FileNode) => void;
  onRename: (file: FileNode) => void;
  onDelete: (file: FileNode) => void;
}) {
  const isFolder = file.type === "folder";
  const expanded = expandedFolders.has(file.id);
  const isRoot = file.path === "/";
  const displayName = file.name;

  return (
    <>
      <div
        className={`group flex h-7 items-center gap-1 rounded px-1 text-xs ${
          isFolder && selectedFolderId === file.id
            ? "bg-accent text-foreground"
            : !isFolder && activeFileId === file.id
              ? "bg-accent/70 text-foreground"
              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        }`}
        style={{ paddingLeft: `${level * 12 + 4}px` }}
      >
        {isFolder ? (
          <button
            type="button"
            aria-label={`${expanded ? "Collapse" : "Expand"} ${displayName}`}
            className="flex min-w-0 flex-1 items-center gap-1 text-left"
            onClick={() => {
              onSelectFolder(file.id);
              onToggle(file.id);
            }}
          >
            {expanded ? (
              <ChevronDown className="size-3 shrink-0" />
            ) : (
              <ChevronRight className="size-3 shrink-0" />
            )}
            {expanded ? (
              <FolderOpen className="size-3.5 shrink-0 text-amber-300" />
            ) : (
              <Folder className="size-3.5 shrink-0 text-amber-300" />
            )}
            <span className="truncate">{displayName}</span>
          </button>
        ) : (
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            onClick={() => onOpenFile(file)}
          >
            <span className="w-3 shrink-0" />
            <FileCode2 className="size-3.5 shrink-0 text-sky-400" />
            <span className="truncate">{displayName}</span>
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
      {isFolder && expanded
        ? file.children.map((child) => (
            <FileTreeRow
              key={child.id}
              file={child}
              level={level + 1}
              expandedFolders={expandedFolders}
              selectedFolderId={selectedFolderId}
              activeFileId={activeFileId}
              onToggle={onToggle}
              onSelectFolder={onSelectFolder}
              onOpenFile={onOpenFile}
              onRename={onRename}
              onDelete={onDelete}
            />
          ))
        : null}
    </>
  );
}
