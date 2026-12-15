"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  FileCode2,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Plus,
  Play,
  RefreshCw,
  Search,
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
import { useLayoutStore } from "@/stores/layout-store";
import { useRuntimeMetricsStore } from "@/stores/runtime-metrics-store";
import type { FileNode, SaveStatus } from "@/types/domain";
import type * as Monaco from "monaco-editor";
import type { ConsoleMessage } from "@/components/workspace/console-output";
import { VirtualFileTree } from "@/components/workspace/virtual-file-tree";
import { detectLanguageFromFilename } from "@/lib/constants";
import { getTemplateMetadata } from "@/lib/project-template-metadata";
import {
  useWebContainer,
  type ExportedRuntimeSnapshot,
} from "@/hooks/use-webcontainer";
import type {
  CollaboratorPresence,
  ConnectionStatus,
  ConsoleEntry,
  ProjectRuntimeConfig,
  ProjectTemplateId,
  SessionUser,
} from "@/types/domain";
import { useCollab } from "@/hooks/use-collab";
import {
  useProjectSocket,
  type RemoteFileChangeEvent,
} from "@/hooks/use-project-socket";

const ConsoleOutput = dynamic(
  () =>
    import("@/components/workspace/console-output").then(
      (mod) => mod.ConsoleOutput
    ),
  { ssr: false }
);

const Preview = dynamic(
  () =>
    import("@/components/workspace/preview").then((mod) => mod.Preview),
  { ssr: false }
);

const WebContainerTerminal = dynamic(
  () =>
    import("@/components/workspace/webcontainer-terminal").then(
      (mod) => mod.WebContainerTerminal
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center px-4 font-mono text-xs text-muted-foreground">
        Loading terminal...
      </div>
    ),
  }
);

const registeredHtmlCompletionMonaco = new WeakSet<typeof Monaco>();

const PREVIEW_TAB_ID = "__preview__";
const BROWSER_CONSOLE_METHODS = [
  "log",
  "info",
  "warn",
  "error",
  "debug",
] as const;

function formatConsoleValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) {
    return value.stack ?? `${value.name}: ${value.message}`;
  }
  if (typeof value === "undefined") return "undefined";
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "function") return value.name || "[Function]";

  try {
    const seen = new WeakSet<object>();
    const serialized = JSON.stringify(value, (_key, nestedValue: unknown) => {
      if (typeof nestedValue === "bigint") return `${nestedValue}n`;
      if (typeof nestedValue === "object" && nestedValue !== null) {
        if (seen.has(nestedValue)) return "[Circular]";
        seen.add(nestedValue);
      }
      return nestedValue;
    });
    return serialized ?? String(value);
  } catch {
    return String(value);
  }
}

function formatConsoleArguments(values: unknown[]): string {
  return values.map(formatConsoleValue).join(" ").slice(0, 10_000);
}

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
  currentUser?: SessionUser | null;
  projectId?: string;
  onSaveStatusChange: (status: SaveStatus) => void;
  onProjectNameChange: (name: string) => void;
  onProjectTemplateNameChange: (name: string | null) => void;
  onPreviewUrlChange: (url: string | null) => void;
  onCollaborationChange?: (
    status: ConnectionStatus,
    collaborators: CollaboratorPresence[]
  ) => void;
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

function projectApi(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}`;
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

function resolveLocalProjectPath(
  sourcePath: string,
  reference: string
): string | null {
  const trimmed = reference.trim();
  if (!trimmed || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(trimmed)) {
    return null;
  }
  const target = trimmed.split(/[?#]/, 1)[0].replace(/\\/g, "/");
  const segments = target.startsWith("/")
    ? []
    : sourcePath.split("/").slice(1, -1);
  for (const segment of target.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.length ? `/${segments.join("/")}` : null;
}

export function ProjectWorkbench({
  currentUser,
  projectId,
  onSaveStatusChange,
  onProjectNameChange,
  onProjectTemplateNameChange,
  onPreviewUrlChange,
  onCollaborationChange,
}: ProjectWorkbenchProps) {
  const {
    explorerOpen,
    bottomPanelOpen,
    bottomPanelTab,
    toggleBottomPanel,
    setBottomPanelTab,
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
  const [loading, setLoading] = React.useState(Boolean(projectId));
  const [error, setError] = React.useState<string | null>(null);
  const [dialogAction, setDialogAction] =
    React.useState<FileDialogAction | null>(null);
  const [dialogName, setDialogName] = React.useState("");
  const [mutationLoading, setMutationLoading] = React.useState(false);
  const [newFileType, setNewFileType] = React.useState<"" | "html" | "css" | "js">("");

  const [consoleMessages, setConsoleMessages] = React.useState<ConsoleMessage[]>(
    []
  );
  const [browserConsoleMessages, setBrowserConsoleMessages] = React.useState<
    ConsoleMessage[]
  >([]);
  const consoleIdRef = React.useRef(0);
  const [previewHtml, setPreviewHtml] = React.useState<string | null>(null);
  const staticPreviewFrameRef = React.useRef<HTMLIFrameElement | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [previewRoute, setPreviewRoute] = React.useState<{
    projectId: string | null;
    path: string;
  }>({ projectId: null, path: "/" });
  const [previewAddressDraft, setPreviewAddressDraft] = React.useState<
    string | null
  >(null);
  const [previewAddressError, setPreviewAddressError] = React.useState<
    string | null
  >(null);
  const [previewPortDraft, setPreviewPortDraft] = React.useState<string>("");
  const [projectTemplate, setProjectTemplate] =
    React.useState<ProjectTemplateId>("static-html");
  const [projectRealtimeCollab, setProjectRealtimeCollab] =
    React.useState(true);
  const [readOnly, setReadOnly] = React.useState(false);
  const [projectName, setProjectName] = React.useState<string | null>(null);
  const [editorReady, setEditorReady] = React.useState(false);
  const [editorModelVersion, setEditorModelVersion] = React.useState(0);
  const [runtimeConfig, setRuntimeConfig] =
    React.useState<ProjectRuntimeConfig | undefined>();
  const [runtimeLoadedProjectId, setRuntimeLoadedProjectId] = React.useState<
    string | null
  >(null);
  const nextTerminalIdRef = React.useRef(2);
  const [terminalState, setTerminalState] = React.useState<{
    terminals: Array<{ id: number }>;
    activeTerminalId: number | null;
  }>({
    terminals: [{ id: 1 }],
    activeTerminalId: 1,
  });
  const [terminalPanelMounted, setTerminalPanelMounted] = React.useState(
    () => bottomPanelTab === "terminal"
  );
  const runtimeProjectIdRef = React.useRef<string | null>(null);
  const runtimeTrackedPathsRef = React.useRef<Set<string>>(new Set());
  const editorRef =
    React.useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const editorModelRef = React.useRef<Monaco.editor.ITextModel | null>(null);
  const collabBindingCleanupRef = React.useRef<(() => void) | null>(null);
  const liveContentByTabRef = React.useRef<Map<string, string>>(new Map());
  const contentFlushTimerRef = React.useRef<number | null>(null);
  const setRuntimeMetrics = useRuntimeMetricsStore((state) => state.setMetrics);
  const setStoreActiveFilePath = useRuntimeMetricsStore(
    (state) => state.setActiveFilePath
  );

  const rootFolder = files.find((file) => file.path === "/");
  const activeTab = tabs.find((tab) => tab.id === activeFileId) ?? null;
  const projectCategory = getTemplateMetadata(projectTemplate).category;

  const loadProject = React.useCallback(async () => {
    if (!projectId) {
      onProjectTemplateNameChange(null);
      return;
    }
    setLoading(true);
    setError(null);
    onProjectTemplateNameChange(null);
    try {
      const base = projectApi(projectId);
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
        project: {
          name: string;
          template?: ProjectTemplateId;
          runtimeConfig?: ProjectRuntimeConfig;
          isEmpty?: boolean;
          settings?: { enableRealtimeCollab?: boolean };
        };
        role?: string;
      };
      const template = projectBody.project.template ?? "static-html";
      setProjectTemplate(template);
      onProjectTemplateNameChange(getTemplateMetadata(template).name);
      setProjectName(projectBody.project.name);
      setRuntimeConfig(projectBody.project.runtimeConfig);
      setProjectRealtimeCollab(
        projectBody.project.settings?.enableRealtimeCollab !== false
      );
      setReadOnly(projectBody.role === "viewer");
      let filesBody = (await filesResponse.json()) as { files: FileNode[] };
      const rootFolder = filesBody.files.find((file) => file.path === "/");
      if (
        !rootFolder ||
        (!projectBody.project.isEmpty && rootFolder.children.length === 0)
      ) {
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
  }, [
    onProjectNameChange,
    onProjectTemplateNameChange,
    projectId,
  ]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProject();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProject]);

  React.useEffect(() => {
    function handleConsoleMessage(event: MessageEvent) {
      if (event.source !== staticPreviewFrameRef.current?.contentWindow) return;
      if (event.origin !== "null" && event.origin !== window.location.origin) {
        return;
      }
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
      const message: ConsoleMessage = {
        id: consoleIdRef.current++,
        level,
        text: String(text ?? ""),
        source: "static-preview",
        time: Date.now(),
      };
      setBrowserConsoleMessages((current) => {
        const next = [...current, message];
        return next.slice(-500);
      });
    }

    window.addEventListener("message", handleConsoleMessage);
    return () => window.removeEventListener("message", handleConsoleMessage);
  }, []);

  React.useEffect(() => {
    const originalMethods = new Map<
      (typeof BROWSER_CONSOLE_METHODS)[number],
      Console[(typeof BROWSER_CONSOLE_METHODS)[number]]
    >();
    const pendingMessages: ConsoleMessage[] = [];
    let flushTimer: number | null = null;

    const queueMessage = (
      level: ConsoleMessage["level"],
      text: string
    ) => {
      pendingMessages.push({
        id: consoleIdRef.current++,
        level,
        text: text.slice(0, 10_000),
        source: "browser",
        time: Date.now(),
      });
      if (flushTimer !== null) return;
      flushTimer = window.setTimeout(() => {
        flushTimer = null;
        const batch = pendingMessages.splice(0);
        setBrowserConsoleMessages((current) =>
          [...current, ...batch].slice(-500)
        );
      }, 0);
    };

    for (const method of BROWSER_CONSOLE_METHODS) {
      const original = console[method];
      originalMethods.set(method, original);
      console[method] = (...values) => {
        original.apply(console, values);
        queueMessage(method, formatConsoleArguments(values));
      };
    }

    const handleWindowError = (event: ErrorEvent) => {
      const location =
        event.filename && event.lineno
          ? ` (${event.filename}:${event.lineno}${event.colno ? `:${event.colno}` : ""})`
          : "";
      queueMessage(
        "error",
        `${event.message || "Uncaught frontend error"}${location}${
          event.error instanceof Error && event.error.stack
            ? `\n${event.error.stack}`
            : ""
        }`
      );
    };
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      queueMessage(
        "error",
        `Unhandled promise rejection: ${formatConsoleValue(event.reason)}`
      );
    };

    window.addEventListener("error", handleWindowError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    return () => {
      if (flushTimer !== null) window.clearTimeout(flushTimer);
      window.removeEventListener("error", handleWindowError);
      window.removeEventListener(
        "unhandledrejection",
        handleUnhandledRejection
      );
      for (const [method, original] of originalMethods) {
        console[method] = original;
      }
    };
  }, []);

  const buildPreview = React.useCallback(async () => {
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
    const storedPreviewPath =
      previewRoute.projectId === projectId ? previewRoute.path : "/";
    let staticRoutePath =
      projectCategory === "static"
        ? storedPreviewPath.split(/[?#]/, 1)[0] || "/"
        : "/";
    try {
      staticRoutePath = decodeURIComponent(staticRoutePath);
    } catch {
      setPreviewHtml(null);
      setPreviewError("The static preview path is not a valid URL.");
      setPreviewLoading(false);
      return;
    }

    const requestedHtmlPaths =
      staticRoutePath === "/"
        ? []
        : /\.html$/i.test(staticRoutePath)
          ? [staticRoutePath]
          : [
              `${staticRoutePath.replace(/\/+$/, "")}.html`,
              `${staticRoutePath.replace(/\/+$/, "")}/index.html`,
            ];
    const requestedHtmlFile = requestedHtmlPaths
      .map((path) => allFiles.find((file) => file.type === "file" && file.path === path))
      .find((file) => file !== undefined);
    if (staticRoutePath !== "/" && !requestedHtmlFile) {
      setPreviewHtml(null);
      setPreviewError(`No static HTML page exists at ${staticRoutePath}.`);
      setPreviewLoading(false);
      return;
    }

    const fetchFileContent = async (fileId: string): Promise<string> => {
      if (!projectId) return "";
      try {
        const response = await fetch(
          `${projectApi(projectId)}/files/${encodeURIComponent(fileId)}`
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
      requestedHtmlFile ??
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
        const path = resolveLocalProjectPath(htmlFile?.path ?? "/", linkMatch[1]);
        if (path) connectedCssFiles.add(path);
      }
      const scriptRegex = /<script[^>]*src=["']([^"']+)["'][^>]*>/gi;
      let scriptMatch;
      while ((scriptMatch = scriptRegex.exec(htmlContent)) !== null) {
        const path = resolveLocalProjectPath(htmlFile?.path ?? "/", scriptMatch[1]);
        if (path) connectedJsFiles.add(path);
      }
    }

    const cssFile = allFiles.find(
      (f) => f.type === "file" && connectedCssFiles.has(f.path)
    );
    const jsFile = allFiles.find(
      (f) => f.type === "file" && connectedJsFiles.has(f.path)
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

    setPreviewHtml(documentHtml);
    setPreviewLoading(false);
    setPreviewError(null);
  }, [files, previewRoute, projectCategory, projectId, tabs]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void buildPreview();
  }, [buildPreview]);

  React.useEffect(() => {
    onPreviewUrlChange(previewHtml);
  }, [previewHtml, onPreviewUrlChange]);

  React.useEffect(() => {
    if (!activeTab || activeTab.content === activeTab.savedContent) {
      onSaveStatusChange("saved");
      return;
    }

    let cancelled = false;
    const timeout = window.setTimeout(async () => {
      if (!projectId) return;
      onSaveStatusChange("saving");
      try {
        const response = await fetch(
          `${projectApi(projectId)}/files/${encodeURIComponent(activeTab.id)}`,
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
  ]);

  const refreshFiles = React.useCallback(async () => {
    if (!projectId) return;
    try {
      const response = await fetch(`${projectApi(projectId)}/files`);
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
  }, [projectId]);

  const persistRuntimeSnapshot = React.useCallback(
    async (snapshot: ExportedRuntimeSnapshot) => {
      if (!projectId) return;
      const isAllowedRuntimePath = (filePath: string) =>
        !/(?:^|\/)(?:\.env[^/]*|\.npmrc|\.pypirc|id_rsa|id_ed25519)(?:\/|$)/i.test(
          filePath
        ) && !/\.(?:pem|p12|pfx|key|keystore)$/i.test(filePath);

      const currentPaths = new Set(
        snapshot.allPaths.filter(isAllowedRuntimePath)
      );
      const removedPaths = [...runtimeTrackedPathsRef.current].filter(
        (path) => !currentPaths.has(path)
      );
      const upserts = snapshot.changedFiles
        .filter((entry) => entry.type === "file" && isAllowedRuntimePath(entry.path))
        .map((entry) => ({ path: entry.path, content: entry.content }));

      if (upserts.length === 0 && removedPaths.length === 0) {
        return;
      }

      const syncUrl = `${projectApi(projectId)}/files/sync`;
      const sendBatches = async <T,>(
        values: T[],
        size: number,
        bodyForBatch: (batch: T[]) => unknown
      ) => {
        for (let index = 0; index < values.length; index += size) {
          const response = await fetch(syncUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyForBatch(values.slice(index, index + size))),
          });
          if (!response.ok) {
            throw new Error(
              await getErrorMessage(response, "Failed to synchronize runtime files")
            );
          }
        }
      };

      await sendBatches(upserts, 100, (batch) => ({
        upserts: batch,
        source: "webcontainer",
      }));
      await sendBatches(removedPaths, 100, (batch) => ({
        deletes: batch,
        source: "webcontainer",
      }));
      runtimeTrackedPathsRef.current = currentPaths;
      await refreshFiles();
    },
    [projectId, refreshFiles]
  );

  const {
    webcontainer,
    status: runtimeStatus,
    error: runtimeError,
    previewUrl,
    ports,
    metrics: runtimeMetrics,
    selectPreviewPort,
    bootAndRun,
    restartServer,
    stopServer,
    syncFile: syncRuntimeFile,
    removeEntry: removeRuntimeEntry,
    installPackages,
  } = useWebContainer({
    projectId,
    projectName: projectName ?? undefined,
    onConsoleEntry: React.useCallback((entry: ConsoleEntry) => {
      if (entry.source === "webcontainer-preview") {
        setBrowserConsoleMessages((current) =>
          [
            ...current,
            {
              id: consoleIdRef.current++,
              level: entry.level,
              text: entry.text,
              source: entry.source,
              time: entry.time,
            },
          ].slice(-500)
        );
        return;
      }

      setConsoleMessages((current) =>
        [
          ...current,
          {
            id: consoleIdRef.current++,
            level: entry.level,
            text: entry.text,
            source: entry.source ?? "runtime",
            time: entry.time,
          },
        ].slice(-500)
      );
    }, []),
    onFilesExported: readOnly ? undefined : persistRuntimeSnapshot,
  });

  const {
    connectionStatus: collabConnectionStatus,
    isSynced: collabIsSynced,
    collaborators: collabCollaborators,
    error: collabError,
    syncLatencyMs: collabSyncLatencyMs,
    bindMonaco,
  } = useCollab({
    projectId,
    fileId: activeTab?.id,
    filePath: activeTab?.path,
    currentUser,
    enabled: projectRealtimeCollab,
  });

  React.useEffect(() => {
    setRuntimeMetrics({
      ...runtimeMetrics,
      collabLatencyMs: collabSyncLatencyMs ?? runtimeMetrics.collabLatencyMs,
    });
  }, [collabSyncLatencyMs, runtimeMetrics, setRuntimeMetrics]);

  React.useEffect(() => {
    setStoreActiveFilePath(activeTab?.path ?? null);
  }, [activeTab?.path, setStoreActiveFilePath]);
  const displayedError =
    error ?? (collabError ? `Collaboration: ${collabError}` : null);

  React.useEffect(() => {
    onCollaborationChange?.(
      collabConnectionStatus,
      collabCollaborators
    );
  }, [
    collabCollaborators,
    collabConnectionStatus,
    onCollaborationChange,
  ]);

  React.useEffect(() => {
    collabBindingCleanupRef.current?.();
    collabBindingCleanupRef.current = null;
    if (
      !collabIsSynced ||
      !editorReady ||
      !editorRef.current ||
      !editorModelRef.current
    ) {
      return;
    }

    let cancelled = false;
    void bindMonaco(editorRef.current, editorModelRef.current)
      .then((cleanup) => {
        if (cancelled) cleanup();
        else collabBindingCleanupRef.current = cleanup;
      })
      .catch((bindingError: unknown) => {
        setError(
          bindingError instanceof Error
            ? `Collaboration binding failed: ${bindingError.message}`
            : "Collaboration binding failed."
        );
      });

    return () => {
      cancelled = true;
      collabBindingCleanupRef.current?.();
      collabBindingCleanupRef.current = null;
    };
  }, [
    activeTab?.id,
    bindMonaco,
    collabIsSynced,
    editorReady,
    editorModelVersion,
  ]);

  React.useEffect(() => {
    if (
      !activeTab ||
      activeTab.content !== activeTab.savedContent ||
      runtimeProjectIdRef.current !== projectId
    ) {
      return;
    }
    void syncRuntimeFile(activeTab.path, activeTab.content).catch(
      (runtimeSyncError: unknown) => {
        setError(
          runtimeSyncError instanceof Error
            ? `Saved to project storage, but runtime sync failed: ${runtimeSyncError.message}`
            : "Saved to project storage, but runtime sync failed."
        );
      }
    );
  }, [
    activeTab,
    activeTab?.content,
    activeTab?.path,
    activeTab?.savedContent,
    projectId,
    syncRuntimeFile,
  ]);

  const syncPersistedFilesToRuntime = React.useCallback(async () => {
    if (
      !projectId ||
      runtimeProjectIdRef.current !== projectId
    ) {
      return;
    }
    const response = await fetch(
      `${projectApi(projectId)}/files?includeContent=true`
    );
    if (!response.ok) {
      throw new Error(
        await getErrorMessage(response, "Failed to load project files for runtime sync")
      );
    }
    const body = (await response.json()) as {
      flatFiles?: ProjectFileResponse[];
    };
    const projectFiles = (body.flatFiles ?? []).filter(
      (file) =>
        file.type === "file" &&
        !/(?:^|\/)(?:\.env[^/]*|\.npmrc|\.pypirc|id_rsa|id_ed25519)(?:\/|$)/i.test(
          file.path
        ) &&
        !/\.(?:pem|p12|pfx|key|keystore)$/i.test(file.path)
    );
    const currentPaths = new Set(projectFiles.map((file) => file.path));
    for (const oldPath of runtimeTrackedPathsRef.current) {
      if (!currentPaths.has(oldPath)) await removeRuntimeEntry(oldPath);
    }
    for (const file of projectFiles) {
      await syncRuntimeFile(file.path, file.content ?? "");
    }
    runtimeTrackedPathsRef.current = currentPaths;
  }, [projectId, removeRuntimeEntry, syncRuntimeFile]);

  const refreshAfterAgent = React.useCallback(async () => {
    await refreshFiles();
    if (!projectId) return;
    try {
      await syncPersistedFilesToRuntime();
    } catch (syncError) {
      setError(
        syncError instanceof Error
          ? `AI changes were saved, but runtime sync failed: ${syncError.message}`
          : "AI changes were saved, but runtime sync failed."
      );
    }

    const cleanTabs = tabs.filter((tab) => tab.content === tab.savedContent);
    const refreshedTabs = await Promise.all(
      cleanTabs.map(async (tab) => {
        try {
          const response = await fetch(
            `${projectApi(projectId)}/files/${encodeURIComponent(tab.id)}`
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
  }, [projectId, refreshFiles, syncPersistedFilesToRuntime, tabs]);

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

  const { emitFilesChanged } = useProjectSocket({
    projectId,
    enabled: projectRealtimeCollab,
    onFilesChanged: React.useCallback(
      (evt: RemoteFileChangeEvent) => {
        if (evt.updatedByUserId === currentUser?.id) return;
        void refreshFiles();
        if (runtimeProjectIdRef.current === projectId) {
          void syncPersistedFilesToRuntime();
        }
      },
      [currentUser?.id, projectId, refreshFiles, syncPersistedFilesToRuntime]
    ),
  });

  const currentPreviewRoute =
    previewRoute.projectId === projectId ? previewRoute.path : "/";
  const selectedPreviewPort = ports.find(
    (port) => port.url === previewUrl
  )?.port;
  const runtimePreviewAddress = React.useMemo(() => {
    if (!previewUrl) return "";
    const url = new URL(currentPreviewRoute, previewUrl);
    return url.toString();
  }, [currentPreviewRoute, previewUrl]);
  const handlePreviewNavigation = React.useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const isStaticProject = projectCategory === "static";
      if (!previewUrl && !isStaticProject) {
        setPreviewAddressError("Run the project before navigating preview routes.");
        return;
      }

      try {
        const baseUrl = new URL(
          previewUrl ?? "http://devsync-static-preview.local/"
        );
        const targetUrl = new URL(
          previewAddressDraft ?? currentPreviewRoute,
          baseUrl
        );
        if (
          targetUrl.origin !== baseUrl.origin ||
          targetUrl.username ||
          targetUrl.password
        ) {
          throw new Error("The address must stay on the running preview.");
        }

        setPreviewRoute({
          projectId: projectId ?? null,
          path: `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`,
        });
        if (isStaticProject) setPreviewLoading(true);
        setPreviewAddressDraft(null);
        setPreviewAddressError(null);
      } catch {
        setPreviewAddressError(
          "Enter a route on this preview, such as /dashboard."
        );
      }
    },
    [
      currentPreviewRoute,
      previewAddressDraft,
      previewUrl,
      projectCategory,
      projectId,
    ]
  );

  const handleRefreshPreview = React.useCallback(async () => {
    setPreviewAddressError(null);
    await buildPreview();
  }, [buildPreview]);

  const handlePortChange = React.useCallback(() => {
    const port = Number(previewPortDraft.trim());
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setPreviewAddressError("Enter a valid port number between 1 and 65535.");
      return;
    }
    if (!ports.some((availablePort) => availablePort.port === port)) {
      setPreviewAddressError(
        `Port ${port} is not currently available in the WebContainer preview.`
      );
      return;
    }
    selectPreviewPort(port);
    setPreviewPortDraft("");
    setPreviewAddressError(null);
  }, [ports, previewPortDraft, selectPreviewPort]);

  const handleOpenPreview = React.useCallback(() => {
    if (!previewUrl) return;

    let targetUrl: URL;
    try {
      targetUrl = new URL(runtimePreviewAddress);
    } catch {
      setPreviewAddressError("The preview URL is invalid.");
      return;
    }
    if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") {
      setPreviewAddressError("The preview URL must use HTTP or HTTPS.");
      return;
    }

    const previewWindow = window.open("about:blank", "_blank");
    if (!previewWindow) {
      setPreviewAddressError("Allow pop-ups to open the preview in a new tab.");
      return;
    }

    previewWindow.opener = null;
    previewWindow.document.title = `${projectName ?? "Project"} Preview`;
    previewWindow.document.documentElement.style.height = "100%";
    previewWindow.document.body.style.height = "100%";
    previewWindow.document.body.style.margin = "0";

    const iframe = previewWindow.document.createElement("iframe");
    iframe.title = "WebContainer application preview";
    iframe.src = targetUrl.toString();
    iframe.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-forms allow-popups"
    );
    iframe.style.border = "0";
    iframe.style.height = "100%";
    iframe.style.width = "100%";
    previewWindow.document.body.append(iframe);
    setPreviewAddressError(null);
  }, [previewUrl, projectName, runtimePreviewAddress]);

  const clearConsole = React.useCallback(() => {
    setConsoleMessages([]);
  }, []);
  const clearBrowserConsole = React.useCallback(() => {
    setBrowserConsoleMessages([]);
  }, []);
  const createTerminal = React.useCallback(() => {
    const id = nextTerminalIdRef.current++;
    setTerminalState((current) => ({
      terminals: [...current.terminals, { id }],
      activeTerminalId: id,
    }));
  }, []);
  const deleteActiveTerminal = React.useCallback(() => {
    const activeId = terminalState.activeTerminalId;
    if (activeId === null) return;

    setTerminalState((current) => {
      const activeIndex = current.terminals.findIndex(
        (terminal) => terminal.id === activeId
      );
      if (activeIndex === -1) return current;

      const terminals = current.terminals.filter(
        (terminal) => terminal.id !== activeId
      );
      const nextActive =
        terminals[Math.max(0, activeIndex - 1)]?.id ?? null;
      return {
        terminals,
        activeTerminalId:
          current.activeTerminalId === activeId
            ? nextActive
            : current.activeTerminalId,
      };
    });
  }, [terminalState.activeTerminalId]);

  const handleRunProject = React.useCallback(async () => {
    if (!projectId) return;
    clearConsole();
    clearBrowserConsole();
    setError(null);
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      if (
        runtimeProjectIdRef.current === projectId &&
        projectCategory !== "static"
      ) {
        setActiveFileId(PREVIEW_TAB_ID);
        for (const tab of tabs) {
          const latest = liveContentByTabRef.current.get(tab.id) ?? tab.content;
          await syncRuntimeFile(tab.path, latest);
        }
        const restarted = await restartServer(runtimeConfig);
        if (restarted) {
          setRuntimeLoadedProjectId(projectId);
          return;
        }
      }

      const response = await fetch(
        `${projectApi(projectId)}/files?includeContent=true`
      );
      if (!response.ok) {
        throw new Error(await getErrorMessage(response, "Failed to load project files"));
      }
      const body = (await response.json()) as {
        flatFiles?: ProjectFileResponse[];
      };
      const flatFiles = body.flatFiles ?? [];
      const hasPackageJson = flatFiles.some(
        (file) => file.type === "file" && file.path === "/package.json"
      );
      setActiveFileId(PREVIEW_TAB_ID);

      const entries = flatFiles
        .filter((file) => file.type === "file")
        .map((file) => ({
          path: file.path,
          type: "file" as const,
          content: file.content ?? "",
        }));
      runtimeTrackedPathsRef.current = new Set(
        entries
          .filter(
            (entry) =>
              !/(?:^|\/)(?:\.env[^/]*|\.npmrc|\.pypirc|id_rsa|id_ed25519)(?:\/|$)/i.test(
                entry.path
              ) &&
              !/\.(?:pem|p12|pfx|key|keystore)$/i.test(entry.path)
          )
          .map((entry) => entry.path)
      );

      if (projectCategory === "static") {
        // Static site: build the iframe preview, but still boot the browser
        // runtime so the project gets a terminal (no install, no dev server).
        await buildPreview();
        await bootAndRun(entries, runtimeConfig, {
          install: false,
          startDev: false,
        });
        runtimeProjectIdRef.current = projectId;
        setRuntimeLoadedProjectId(projectId);
        return;
      }

      if (!hasPackageJson) {
        throw new Error(
          `The ${projectCategory} project category requires a package.json to run.`
        );
      }

      await bootAndRun(entries, runtimeConfig, {
        install: true,
        startDev: true,
      });
      runtimeProjectIdRef.current = projectId;
      setRuntimeLoadedProjectId(projectId);
    } catch (runError) {
      const message =
        runError instanceof Error ? runError.message : "Failed to run project";
      setError(message);
      setPreviewError(message);
    } finally {
      setPreviewLoading(false);
    }
  }, [
    bootAndRun,
    buildPreview,
    clearBrowserConsole,
    clearConsole,
    projectId,
    projectCategory,
    restartServer,
    runtimeConfig,
    syncRuntimeFile,
    tabs,
  ]);

  const handleInstallDependencies = React.useCallback(async () => {
    try {
      const code = await installPackages();
      if (code !== 0) {
        throw new Error(`npm install exited with code ${code}`);
      }
    } catch (installError) {
      setError(
        installError instanceof Error
          ? installError.message
          : "Dependency installation failed"
      );
    }
  }, [installPackages]);

  const openFile = React.useCallback(
    async (file: FileNode) => {
      if (!projectId) return;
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
          `${projectApi(projectId)}/files/${encodeURIComponent(file.id)}`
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
    [onSaveStatusChange, projectId, tabs]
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
    if (!projectId || !dialogAction) return;
    const baseName = dialogName.trim();
    if (!baseName) return;
    const name =
      dialogAction.kind === "create" &&
      dialogAction.type === "file" &&
      newFileType
        ? baseName.endsWith(`.${newFileType}`)
          ? baseName
          : `${baseName}.${newFileType}`
        : baseName;
    if (
      dialogAction.kind === "create" &&
      dialogAction.type === "file" &&
      !isSupportedFile(name)
    ) {
      setError("This file type is not supported by the editor.");
      return;
    }

    setMutationLoading(true);
    setError(null);
    try {
      const base = projectApi(projectId);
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
      await syncPersistedFilesToRuntime();
      emitFilesChanged([body.file.path]);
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
    if (!projectId) return;
    if (!window.confirm(`Delete ${file.name}?`)) return;
    setError(null);
    try {
      const response = await fetch(
        `${projectApi(projectId)}/files/${encodeURIComponent(file.id)}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        throw new Error(await getErrorMessage(response, "Failed to delete file"));
      }
      const deletedTabIds = new Set(
        tabs
          .filter(
            (tab) =>
              tab.id === file.id ||
              (file.type === "folder" &&
                tab.path.startsWith(`${file.path.replace(/\/$/, "")}/`))
          )
          .map((tab) => tab.id)
      );
      setTabs((current) =>
        current.filter((tab) => !deletedTabIds.has(tab.id))
      );
      setActiveFileId((current) =>
        current && deletedTabIds.has(current)
          ? tabs.find((tab) => !deletedTabIds.has(tab.id))?.id ?? null
          : current
      );
      await refreshFiles();
      await syncPersistedFilesToRuntime();
      emitFilesChanged([], [file.path]);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "Failed to delete file"
      );
    }
  };

  React.useEffect(() => {
    return () => {
      if (contentFlushTimerRef.current !== null) {
        window.clearTimeout(contentFlushTimerRef.current);
      }
    };
  }, []);

  const updateContent = React.useCallback(
    (content: string | undefined) => {
      if (!activeFileId) return;
      const targetTabId = activeFileId;
      const nextValue = content ?? "";
      liveContentByTabRef.current.set(targetTabId, nextValue);
      onSaveStatusChange("unsaved");

      if (contentFlushTimerRef.current !== null) {
        window.clearTimeout(contentFlushTimerRef.current);
      }
      contentFlushTimerRef.current = window.setTimeout(() => {
        contentFlushTimerRef.current = null;
        const latest = liveContentByTabRef.current.get(targetTabId);
        if (latest === undefined) return;
        setTabs((current) =>
          current.map((tab) =>
            tab.id === targetTabId ? { ...tab, content: latest } : tab
          )
        );
      }, 200);
    },
    [activeFileId, onSaveStatusChange]
  );

  if (!projectId) {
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
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                aria-label="New file"
                onClick={() => {
                  setNewFileType("");
                  showFileDialog({
                    kind: "create",
                    type: "file",
                    parentId: selectedFolderId ?? rootFolder?.id ?? null,
                  });
                }}
              >
                <FilePlus className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                aria-label="New folder"
                onClick={() => {
                  setNewFileType("");
                  showFileDialog({
                    kind: "create",
                    type: "folder",
                    parentId: selectedFolderId ?? rootFolder?.id ?? null,
                  });
                }}
              >
                <FolderPlus className="size-3.5" />
              </Button>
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
          {displayedError ? (
            <p role="alert" className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
              {displayedError}
            </p>
          ) : null}
          <div className="min-h-0 flex-1 overflow-hidden">
            {loading ? (
              <p className="p-3 text-xs text-muted-foreground">Loading files...</p>
            ) : rootFolder ? (
              <VirtualFileTree
                rootFolder={rootFolder}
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
            ) : (
              <EmptyState
                compact
                icon={FolderOpen}
                title="No files yet"
                description="Create a file or folder to get started."
              />
            )}
          </div>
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
                className={`inline-flex h-full shrink-0 items-center gap-1.5 border border-b-0 px-2.5 text-xs transition-colors ${
                  activeFileId === tab.id
                    ? "border-border border-t-2 border-t-sky-400 bg-background text-foreground"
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
            <span
              className={`hidden rounded-full px-2 py-1 text-[10px] sm:inline ${
                runtimeStatus === "error" || runtimeStatus === "unsupported"
                  ? "bg-destructive/15 text-destructive"
                  : runtimeStatus === "running"
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-muted text-muted-foreground"
              }`}
              role="status"
            >
              {runtimeStatus === "unsupported"
                ? "Runtime unsupported"
                : runtimeStatus === "error"
                  ? "Runtime error"
                  : runtimeStatus === "installing"
                    ? "Installing"
                    : runtimeStatus === "booting"
                      ? "Starting runtime"
                      : runtimeStatus === "mounting"
                        ? "Loading files"
                        : runtimeStatus === "starting"
                          ? "Starting server"
                        : runtimeStatus === "running"
                          ? "Running"
                          : runtimeStatus}
            </span>
            {runtimeLoadedProjectId === projectId &&
            (runtimeStatus === "ready" || runtimeStatus === "running") ? (
              <Button
                variant="outline"
                size="sm"
                className="border-sky-400/30 text-sky-300 hover:bg-sky-500/15"
                onClick={() => void handleInstallDependencies()}
                title="Install dependencies in this browser runtime"
              >
                Install
              </Button>
            ) : null}
            {runtimeStatus === "running" || runtimeStatus === "starting" ? (
              <Button
                variant="outline"
                size="sm"
                className="border-rose-400/30 text-rose-300 hover:bg-rose-500/15"
                onClick={stopServer}
                title="Stop development server"
              >
                Stop
              </Button>
            ) : null}
            <Button
              variant="default"
              size="sm"
              className="bg-emerald-500 text-slate-950 font-semibold hover:bg-emerald-400 shadow-sm shadow-emerald-500/20"
              onClick={() => void handleRunProject()}
              disabled={
                loading ||
                !projectName ||
                runtimeStatus === "booting" ||
                runtimeStatus === "mounting" ||
                runtimeStatus === "installing" ||
                runtimeStatus === "starting"
              }
              title="Run / Show preview"
            >
              <Play className="size-3.5 mr-1.5" />
              Run
            </Button>
          </div>
        </div>

        {displayedError ? (
          <p role="alert" className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {displayedError}
          </p>
        ) : null}

        <div className="min-h-0 flex-1">
          {activeFileId === PREVIEW_TAB_ID ? (
            <div className="flex h-full flex-col min-w-0">
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-card/50 px-3 text-xs">
                <span className="flex shrink-0 items-center gap-1.5 font-medium text-foreground">
                  <span className="size-2 rounded-full bg-green-500" />
                  Live Preview
                </span>
                <form
                  className="flex min-w-0 flex-1 items-center gap-1 px-2"
                  onSubmit={handlePreviewNavigation}
                >
                  <Input
                    type="text"
                    aria-label="Preview port"
                    placeholder="port"
                    className="h-7 w-[56px] font-mono text-[11px] px-1.5"
                    value={
                      previewPortDraft ||
                      (selectedPreviewPort ? String(selectedPreviewPort) : "")
                    }
                    onChange={(event) => setPreviewPortDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        handlePortChange();
                      }
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void handlePortChange()}
                    disabled={previewLoading}
                    title="Go to port"
                  >
                    <Search className="size-3.5" />
                  </Button>
                  <Input
                    aria-label="Preview address"
                    autoComplete="off"
                    className="h-7 min-w-0 flex-1 font-mono text-[11px]"
                    onChange={(event) =>
                      setPreviewAddressDraft(event.target.value)
                    }
                    placeholder={
                      projectCategory === "static"
                        ? "Enter a page, such as /about.html"
                        : previewUrl
                          ? "Enter a route, such as /dashboard"
                          : "Run the project to access routes"
                    }
                    spellCheck={false}
                    value={
                      previewAddressDraft ??
                      (previewUrl
                        ? currentPreviewRoute
                        : projectCategory === "static"
                          ? currentPreviewRoute
                          : "")
                    }
                  />
                  <Button
                    type="submit"
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2"
                  >
                    Go
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => void handleRefreshPreview()}
                    disabled={previewLoading}
                    title="Refresh preview"
                  >
                    <RefreshCw className="size-3.5" />
                  </Button>
                </form>
                <div className="flex shrink-0 items-center gap-1">
                  {previewUrl && ports.length > 1 ? (
                    <select
                      aria-label="Preview port"
                      value={previewUrl}
                      onChange={(event) => {
                        const selected = ports.find(
                          (port) => port.url === event.target.value
                        );
                        if (selected) {
                          selectPreviewPort(selected.port);
                          setPreviewPortDraft("");
                          setPreviewAddressError(null);
                        }
                      }}
                      className="h-7 max-w-36 rounded border border-border bg-background px-1.5 text-[11px]"
                    >
                      {ports.map((port) => (
                        <option key={port.port} value={port.url}>
                          Port {port.port}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {previewUrl ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={handleOpenPreview}
                      title="Open in new tab"
                      aria-label="Open preview in new tab"
                    >
                      <ExternalLink className="size-3.5" />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled
                      title="Open in new tab"
                      aria-label="Open preview in new tab"
                    >
                      <ExternalLink className="size-3.5" />
                    </Button>
                  )}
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
              {previewAddressError ? (
                <p
                  className="border-b border-destructive/30 bg-destructive/10 px-3 py-1 text-[11px] text-destructive"
                  role="alert"
                >
                  {previewAddressError}
                </p>
              ) : null}
              <div className="flex-1 min-h-0 relative overflow-hidden">
                {previewUrl ? (
                  <iframe
                    id="devsync-runtime-preview"
                    src={runtimePreviewAddress}
                    className="h-full w-full border-0 bg-white"
                    style={{ colorScheme: "light" }}
                    sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                    title="WebContainer application preview"
                  />
                ) : (
                  <Preview
                    html={previewHtml}
                    isLoading={
                      previewLoading ||
                      (runtimeLoadedProjectId === projectId &&
                        runtimeStatus === "starting")
                    }
                    error={previewError ?? runtimeError}
                    frameRef={staticPreviewFrameRef}
                  />
                )}
              </div>
            </div>
          ) : activeTab ? (
            <MonacoEditor
              height="100%"
              path={activeTab.path}
              language={activeTab.language}
              defaultValue={activeTab.content}
              theme="vs-dark"
              onChange={updateContent}
              onMount={(editor, monaco) => {
                const model = editor.getModel();
                if (!model) return undefined;
                editorRef.current = editor;
                editorModelRef.current = model;
                setEditorReady(true);
                const modelChangeDisposable = editor.onDidChangeModel(() => {
                  editorModelRef.current = editor.getModel();
                  setEditorModelVersion((version) => version + 1);
                });

                if (!registeredHtmlCompletionMonaco.has(monaco)) {
                  registeredHtmlCompletionMonaco.add(monaco);
                  monaco.languages.registerCompletionItemProvider(
                    ["html", "javascript", "typescript", "css", "json", "text", "plaintext"],
                    {
                      triggerCharacters: Array.from(
                        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-<"
                      ),
                      provideCompletionItems: (
                        currentModel: Monaco.editor.ITextModel,
                        position: Monaco.Position
                      ) => {
                        if (currentModel.getLanguageId() === "html") {
                          const linePrefix = currentModel
                            .getLineContent(position.lineNumber)
                            .slice(0, position.column - 1);
                          const isInsideTag =
                            linePrefix.lastIndexOf("<") >
                            linePrefix.lastIndexOf(">");
                          const tagPrefix = isInsideTag
                            ? /<\/?([a-zA-Z]?[\w-]*)$/.exec(linePrefix)
                            : null;
                          if (tagPrefix) {
                            const typedTag = tagPrefix[1];
                            const tagRange = {
                              startLineNumber: position.lineNumber,
                              endLineNumber: position.lineNumber,
                              startColumn:
                                linePrefix.length - typedTag.length + 1,
                              endColumn: position.column,
                            };
                            return {
                              suggestions: HTML_TAGS.filter((tag) =>
                                tag.startsWith(typedTag.toLowerCase())
                              ).map((tag) => ({
                                label: tag,
                                kind: monaco.languages.CompletionItemKind.Keyword,
                                insertText: tag,
                                range: tagRange,
                              })),
                            };
                          }

                          const bareTagPrefix = /(?:^|\s)([a-zA-Z][\w-]*)$/.exec(
                            linePrefix
                          );
                          if (bareTagPrefix) {
                            const typedTag = bareTagPrefix[1];
                            const tagRange = {
                              startLineNumber: position.lineNumber,
                              endLineNumber: position.lineNumber,
                              startColumn: position.column - typedTag.length,
                              endColumn: position.column,
                            };
                            return {
                              suggestions: HTML_TAGS.filter((tag) =>
                                tag.startsWith(typedTag.toLowerCase())
                              ).map((tag) => ({
                                label: `<${tag}></${tag}>`,
                                filterText: tag,
                                kind: monaco.languages.CompletionItemKind.Snippet,
                                insertText: `<${tag}>$0</${tag}>`,
                                insertTextRules:
                                  monaco.languages.CompletionItemInsertTextRule
                                    .InsertAsSnippet,
                                range: tagRange,
                              })),
                            };
                          }
                        }

                        return { suggestions: [] };
                      },
                    }
                  );
                }

                const autoCloseDisposable = editor.onKeyUp((event) => {
                  const currentModel = editor.getModel();
                  if (
                    !currentModel ||
                    event.browserEvent.key !== ">" ||
                    currentModel.getLanguageId() !== "html"
                  ) {
                    return;
                  }

                  const position = editor.getPosition();
                  if (!position) return;

                  const linePrefix = currentModel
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

                  const lineCount = currentModel.getLineCount();
                  const remainingText = currentModel.getValueInRange(
                    new monaco.Range(
                      position.lineNumber,
                      position.column,
                      lineCount,
                      currentModel.getLineMaxColumn(lineCount)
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
                  modelChangeDisposable.dispose();
                  autoCloseDisposable.dispose();
                  collabBindingCleanupRef.current?.();
                  collabBindingCleanupRef.current = null;
                  editorRef.current = null;
                  editorModelRef.current = null;
                  setEditorReady(false);
                };
              }}
              options={{
                readOnly,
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
                hover: { enabled: true },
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

        <section
          hidden={!bottomPanelOpen}
          className="flex h-52 shrink-0 flex-col border-t border-border bg-card overflow-hidden"
        >
            <div className="flex items-center justify-between border-b border-border px-2.5 py-1">
              <div className="flex items-center gap-1">
                {(["terminal", "console", "browser-console"] as const).map(
                  (tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={`rounded px-2 py-1 text-[11px] capitalize ${
                      bottomPanelTab === tab
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => {
                      if (tab === "terminal") setTerminalPanelMounted(true);
                      setBottomPanelTab(tab);
                    }}
                  >
                    {tab === "browser-console" ? "Browser Console" : tab}
                  </button>
                  )
                )}
              </div>
              <div className="flex items-center gap-1">
                {bottomPanelTab === "console" ||
                bottomPanelTab === "browser-console" ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    onClick={
                      bottomPanelTab === "browser-console"
                        ? clearBrowserConsole
                        : clearConsole
                    }
                    title="Clear console"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-6"
                  aria-label="Minimize bottom panel"
                  title="Minimize bottom panel"
                  onClick={toggleBottomPanel}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            </div>
            <div
              className="flex min-h-0 flex-1 overflow-hidden"
              hidden={bottomPanelTab !== "terminal"}
            >
              {terminalPanelMounted ? (
                <>
                  <div className="relative min-w-0 flex-1 overflow-hidden">
                    {terminalState.activeTerminalId === null ? (
                      <div className="flex h-full items-center px-4 font-mono text-xs text-muted-foreground">
                        No terminal is open. Create one to start a shell.
                      </div>
                    ) : !webcontainer ? (
                      <div className="flex h-full items-center px-4 font-mono text-xs text-muted-foreground">
                        {runtimeError ??
                          (runtimeStatus === "booting"
                            ? "Starting the browser runtime..."
                            : "Click Run to mount the project and start its browser runtime.")}
                      </div>
                    ) : !projectName ? (
                      <div className="flex h-full items-center px-4 font-mono text-xs text-muted-foreground">
                        Loading project details...
                      </div>
                    ) : (
                      terminalState.terminals.map((terminal) => {
                        const isActive =
                          bottomPanelOpen &&
                          bottomPanelTab === "terminal" &&
                          terminalState.activeTerminalId === terminal.id;
                        return (
                          <div
                            key={`${terminal.id}:${projectName}`}
                            className="absolute inset-0 overflow-hidden"
                            hidden={!isActive}
                          >
                            <WebContainerTerminal
                              webcontainer={webcontainer}
                              projectName={projectName}
                              isActive={isActive}
                              className="min-h-0 flex-1"
                            />
                          </div>
                        );
                      })
                    )}
                  </div>
                  <aside className="flex w-40 shrink-0 flex-col border-l border-border bg-background/40">
                    <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-2">
                      <span className="text-[11px] font-medium text-muted-foreground">
                        Terminals
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="size-6"
                          aria-label="Create terminal"
                          title="Create terminal"
                          onClick={createTerminal}
                        >
                          <Plus className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="size-6"
                          aria-label="Delete active terminal"
                          title="Delete active terminal"
                          disabled={terminalState.activeTerminalId === null}
                          onClick={deleteActiveTerminal}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                    <div
                      className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-1"
                      role="tablist"
                      aria-label="Project terminals"
                    >
                      {terminalState.terminals.map((terminal) => (
                        <button
                          key={terminal.id}
                          type="button"
                          role="tab"
                          aria-selected={
                            terminalState.activeTerminalId === terminal.id
                          }
                          className={`w-full rounded px-2 py-1.5 text-left text-[11px] ${
                            terminalState.activeTerminalId === terminal.id
                              ? "bg-accent text-foreground"
                              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                          }`}
                          onClick={() =>
                            setTerminalState((current) => ({
                              ...current,
                              activeTerminalId: terminal.id,
                            }))
                          }
                        >
                          Terminal {terminal.id}
                        </button>
                      ))}
                      {terminalState.terminals.length === 0 ? (
                        <p className="px-2 py-2 text-[11px] text-muted-foreground">
                          No terminals
                        </p>
                      ) : null}
                    </div>
                  </aside>
                </>
              ) : null}
            </div>
            {bottomPanelTab === "browser-console" ? (
              <ConsoleOutput
                messages={browserConsoleMessages}
                emptyMessage="No frontend browser logs yet."
              />
            ) : bottomPanelTab === "console" ? (
              <ConsoleOutput
                messages={consoleMessages}
                emptyMessage="No preview or runtime output yet."
              />
            ) : null}
          </section>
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
