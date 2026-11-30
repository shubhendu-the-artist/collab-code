"use client";

import * as React from "react";
import type { WebContainer, WebContainerProcess } from "@webcontainer/api";
import {
  bootWebContainer,
  deleteEntryFromContainer,
  exportProjectSnapshot,
  isWebContainerSupported,
  mountProjectTree,
  runContainerCommand,
  startDevServer,
  syncFileToContainer,
  type VirtualFileEntry,
} from "@/lib/webcontainer";
import type {
  ConsoleEntry,
  ProjectRuntimeConfig,
  ServerPortInfo,
  WebContainerRuntimeStatus,
} from "@/types/domain";

export interface UseWebContainerOptions {
  projectId?: string;
  projectName?: string;
  onConsoleEntry?: (entry: ConsoleEntry) => void;
  onFilesExported?: (
    files: Array<{ path: string; type: "file" | "folder"; content: string }>
  ) => void | Promise<void>;
}

export function useWebContainer({
  projectId,
  projectName,
  onConsoleEntry,
  onFilesExported,
}: UseWebContainerOptions = {}) {
  const [webcontainer, setWebcontainer] = React.useState<WebContainer | null>(
    null
  );
  const [status, setStatus] = React.useState<WebContainerRuntimeStatus>("idle");
  const [error, setError] = React.useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [ports, setPorts] = React.useState<ServerPortInfo[]>([]);
  const [terminalLogs, setTerminalLogs] = React.useState<string[]>([]);

  const containerRef = React.useRef<WebContainer | null>(null);
  const devProcessRef = React.useRef<WebContainerProcess | null>(null);
  const intentionallyStoppedProcessesRef = React.useRef(
    new Set<WebContainerProcess>()
  );
  const logIdRef = React.useRef(1);
  const mountedProjectRef = React.useRef<string | null>(null);
  const listenersCleanupRef = React.useRef<(() => void) | null>(null);
  const filesystemSyncTimerRef = React.useRef<number | null>(null);
  const installInProgressRef = React.useRef<Promise<number> | null>(null);

  const appendLog = React.useCallback(
    (chunk: string) => {
      setTerminalLogs((prev) => [...prev.slice(-400), chunk]);
      onConsoleEntry?.({
        id: logIdRef.current++,
        level: "log",
        text: chunk.replace(/\r?\n$/, ""),
        source: "runtime",
        time: Date.now(),
      });
    },
    [onConsoleEntry]
  );

  const stopServer = React.useCallback(() => {
    if (devProcessRef.current) {
      intentionallyStoppedProcessesRef.current.add(devProcessRef.current);
      try {
        devProcessRef.current.kill();
      } catch {
        // Ignore already-exited process
      }
      devProcessRef.current = null;
    }
    setPreviewUrl(null);
    setPorts([]);
    setStatus((current) => (current === "running" ? "ready" : current));
  }, []);

  React.useEffect(() => {
    return () => {
      stopServer();
      listenersCleanupRef.current?.();
      listenersCleanupRef.current = null;
      if (filesystemSyncTimerRef.current !== null) {
        window.clearTimeout(filesystemSyncTimerRef.current);
      }
    };
  }, [projectId, stopServer]);

  const attachListeners = React.useCallback(
    (instance: WebContainer) => {
      listenersCleanupRef.current?.();
      const unsubServerReady = instance.on("server-ready", (port, url) => {
        setPreviewUrl(url);
        setStatus("running");
        setPorts((prev) => {
          const filtered = prev.filter((p) => p.port !== port);
          return [...filtered, { port, url, status: "ready" }];
        });
      });

      const unsubPort = instance.on("port", (port, type, url) => {
        setPorts((prev) => {
          if (type === "close") {
            return prev.filter((p) => p.port !== port);
          }
          const filtered = prev.filter((p) => p.port !== port);
          return [...filtered, { port, url, status: "open" }];
        });
      });

      const unsubError = instance.on("error", ({ message }) => {
        setError(message);
        setStatus("error");
        appendLog(`[WebContainer Error] ${message}`);
      });

      const unsubPreview = instance.on("preview-message", (message) => {
        const text =
          message.type === "PREVIEW_CONSOLE_ERROR"
            ? message.args.map((arg) => String(arg)).join(" ")
            : message.message ?? "Preview runtime error";
        onConsoleEntry?.({
          id: logIdRef.current++,
          level: "error",
          text,
          source: "webcontainer-preview",
          time: Date.now(),
        });
      });

      const cleanup = () => {
        unsubServerReady();
        unsubPort();
        unsubError();
        unsubPreview();
      };
      listenersCleanupRef.current = cleanup;
      return cleanup;
    },
    [appendLog, onConsoleEntry]
  );

  const ensureBooted = React.useCallback(async (): Promise<WebContainer> => {
    const check = isWebContainerSupported();
    if (!check.supported) {
      const reason =
        check.reason ?? "WebContainer is not supported in this browser.";
      setStatus("unsupported");
      setError(reason);
      throw new Error(reason);
    }

    if (containerRef.current) {
      setStatus("booting");
      setError(null);
      const previousInstance = containerRef.current;
      const instance = await bootWebContainer(projectName);
      if (instance === previousInstance) return instance;

      stopServer();
      mountedProjectRef.current = null;
      containerRef.current = instance;
      setWebcontainer(instance);
      attachListeners(instance);
      return instance;
    }

    setStatus("booting");
    setError(null);
    const instance = await bootWebContainer(projectName);
    containerRef.current = instance;
    setWebcontainer(instance);
    attachListeners(instance);
    return instance;
  }, [attachListeners, projectName, stopServer]);

  React.useEffect(() => {
    if (!webcontainer || !onFilesExported) return;

    let syncInProgress = false;
    let syncPending = false;
    const syncSnapshot = async () => {
      if (syncInProgress) {
        syncPending = true;
        return;
      }
      syncInProgress = true;
      try {
        const snapshot = await exportProjectSnapshot(webcontainer);
        await onFilesExported(snapshot);
      } catch (syncError) {
        const message =
          syncError instanceof Error
            ? syncError.message
            : "Failed to persist runtime file changes";
        setError(message);
        appendLog(`[File sync error] ${message}`);
      } finally {
        syncInProgress = false;
        if (syncPending) {
          syncPending = false;
          scheduleSync();
        }
      }
    };
    const scheduleSync = () => {
      if (filesystemSyncTimerRef.current !== null) {
        window.clearTimeout(filesystemSyncTimerRef.current);
      }
      filesystemSyncTimerRef.current = window.setTimeout(() => {
        void syncSnapshot();
      }, 700);
    };

    let watcher: ReturnType<typeof webcontainer.fs.watch>;
    try {
      watcher = webcontainer.fs.watch("/", { recursive: true }, scheduleSync);
    } catch (watchError) {
      const message =
        watchError instanceof Error
          ? watchError.message
          : "Could not watch runtime files";
      const errorTimer = window.setTimeout(() => {
        setError(message);
        setStatus("error");
        appendLog(`[File watcher error] ${message}`);
      }, 0);
      return () => window.clearTimeout(errorTimer);
    }

    return () => {
      watcher.close();
      if (filesystemSyncTimerRef.current !== null) {
        window.clearTimeout(filesystemSyncTimerRef.current);
        filesystemSyncTimerRef.current = null;
      }
    };
  }, [appendLog, onFilesExported, webcontainer]);

  const runInstall = React.useCallback(
    async (args: string[]): Promise<number> => {
      if (installInProgressRef.current) return installInProgressRef.current;
      const installPromise = (async () => {
        const instance = await ensureBooted();
        setStatus("installing");
        appendLog(`$ npm ${args.join(" ")}`);
        return runContainerCommand(instance, {
          command: "npm",
          args,
          onOutput: appendLog,
        });
      })();
      installInProgressRef.current = installPromise;
      try {
        return await installPromise;
      } finally {
        if (installInProgressRef.current === installPromise) {
          installInProgressRef.current = null;
        }
      }
    },
    [appendLog, ensureBooted]
  );

  const startServer = React.useCallback(
    async (
      instance: WebContainer,
      runtimeConfig?: Partial<ProjectRuntimeConfig>
    ) => {
      stopServer();
      let processForExit: WebContainerProcess | null = null;
      const devCommand = runtimeConfig?.devCommand ?? "npm run dev";
      const [cmd, ...args] = devCommand.trim().split(/\s+/);
      if (!cmd) return;

      setStatus("starting");
      appendLog(`$ ${devCommand}`);
      const proc = await startDevServer(instance, {
        command: cmd,
        args,
        onOutput: appendLog,
        onExit: (code) => {
          appendLog(`[Dev server exited with code ${code}]`);
          if (
            processForExit &&
            intentionallyStoppedProcessesRef.current.has(processForExit)
          ) {
            intentionallyStoppedProcessesRef.current.delete(processForExit);
            return;
          }
          if (code !== 0) {
            const message = `Development server exited with code ${code}`;
            setError(message);
            setStatus("error");
          } else {
            setStatus("ready");
          }
        },
      });
      processForExit = proc;
      devProcessRef.current = proc;
    },
    [appendLog, stopServer]
  );

  const bootAndRun = React.useCallback(
    async (
      entries: VirtualFileEntry[],
      runtimeConfig?: Partial<ProjectRuntimeConfig>,
      options: { install?: boolean; startDev?: boolean } = {
        install: true,
        startDev: true,
      }
    ) => {
      try {
        const instance = await ensureBooted();
        const isProjectSwitch =
          Boolean(projectId) && mountedProjectRef.current !== projectId;

        if (isProjectSwitch) stopServer();
        setStatus("mounting");
        await mountProjectTree(instance, entries, {
          cleanRoot: isProjectSwitch,
        });
        if (projectId) {
          mountedProjectRef.current = projectId;
        }

        const hasPackageJson = entries.some(
          (entry) =>
            entry.type === "file" &&
            entry.path.replace(/^\/+/, "") === "package.json"
        );

        if (options.install && hasPackageJson) {
          const code = await runInstall(["install"]);
          if (code !== 0) {
            throw new Error(`npm install exited with code ${code}`);
          }
        }

        setStatus("ready");

        if (options.startDev && hasPackageJson) {
          await startServer(instance, runtimeConfig);
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to start WebContainer";
        setError(message);
        setStatus("error");
        throw err;
      }
    },
    [ensureBooted, projectId, runInstall, startServer, stopServer]
  );

  const syncFile = React.useCallback(
    async (path: string, content: string) => {
      if (!containerRef.current) return;
      await syncFileToContainer(containerRef.current, path, content);
    },
    []
  );

  const removeEntry = React.useCallback(async (path: string) => {
    if (!containerRef.current) return;
    await deleteEntryFromContainer(containerRef.current, path);
  }, []);

  const runCommand = React.useCallback(
    async (command: string, args: string[] = []): Promise<number> => {
      const instance = await ensureBooted();
      appendLog(`$ ${command} ${args.join(" ")}`.trim());
      const code = await runContainerCommand(instance, {
        command,
        args,
        onOutput: appendLog,
      });
      if (onFilesExported) {
        const exported = await exportProjectSnapshot(instance);
        await onFilesExported(exported);
      }
      return code;
    },
    [appendLog, ensureBooted, onFilesExported]
  );

  const installPackages = React.useCallback(
    async (packages: string[] = []): Promise<number> => {
      const code = await runInstall(
        packages.length ? ["install", ...packages] : ["install"]
      );
      setStatus(devProcessRef.current ? "running" : "ready");
      return code;
    },
    [runInstall]
  );

  const restartServer = React.useCallback(
    async (runtimeConfig?: Partial<ProjectRuntimeConfig>) => {
      const previousInstance = containerRef.current;
      const instance = await ensureBooted();
      if (previousInstance !== instance) return false;
      await startServer(instance, runtimeConfig);
      return true;
    },
    [ensureBooted, startServer]
  );

  const selectPreviewPort = React.useCallback(
    (port: number) => {
      const selected = ports.find((item) => item.port === port);
      if (selected) setPreviewUrl(selected.url);
    },
    [ports]
  );

  const exportFiles = React.useCallback(async () => {
    if (!containerRef.current) return [];
    const snapshot = await exportProjectSnapshot(containerRef.current);
    await onFilesExported?.(snapshot);
    return snapshot;
  }, [onFilesExported]);

  return {
    webcontainer,
    status,
    error,
    previewUrl,
    ports,
    terminalLogs,
    selectPreviewPort,
    bootAndRun,
    restartServer,
    stopServer,
    syncFile,
    removeEntry,
    runCommand,
    installPackages,
    exportFiles,
  };
}
