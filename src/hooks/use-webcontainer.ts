"use client";

import * as React from "react";
import type { WebContainer, WebContainerProcess } from "@webcontainer/api";
import { isIgnoredRuntimePath } from "@/lib/constants";
import { getBrowserMemoryUsedMb, type RuntimePerfMetrics } from "@/lib/perf";
import {
  bootWebContainer,
  checkDependenciesNeedInstall,
  deleteEntryFromContainer,
  exportProjectSnapshot,
  getExistingWebContainer,
  installDependencies,
  isWebContainerSupported,
  killTrackedProcess,
  markDependenciesInstalled,
  runContainerCommand,
  startDevServer,
  syncFileToContainer,
  syncProjectFilesIncremental,
  type VirtualFileEntry,
} from "@/lib/webcontainer";
import type {
  ConsoleEntry,
  ProjectRuntimeConfig,
  ServerPortInfo,
  WebContainerRuntimeStatus,
} from "@/types/domain";

export interface ExportedRuntimeSnapshot {
  changedFiles: Array<{ path: string; type: "file" | "folder"; content: string }>;
  allPaths: string[];
}

export interface UseWebContainerOptions {
  projectId?: string;
  projectName?: string;
  onConsoleEntry?: (entry: ConsoleEntry) => void;
  onFilesExported?: (
    snapshot: ExportedRuntimeSnapshot
  ) => void | Promise<void>;
}

const INITIAL_METRICS: RuntimePerfMetrics = {
  bootMs: null,
  mountMs: null,
  installMs: null,
  installSkipped: false,
  previewReadyMs: null,
  collabLatencyMs: null,
  memoryUsedMb: null,
  lastUpdatedAt: null,
};

export function useWebContainer({
  projectId,
  projectName,
  onConsoleEntry,
  onFilesExported,
}: UseWebContainerOptions = {}) {
  const [webcontainer, setWebcontainer] = React.useState<WebContainer | null>(
    () => getExistingWebContainer()
  );
  const [status, setStatus] = React.useState<WebContainerRuntimeStatus>(() =>
    getExistingWebContainer() ? "ready" : "idle"
  );
  const [error, setError] = React.useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [ports, setPorts] = React.useState<ServerPortInfo[]>([]);
  const [terminalLogs, setTerminalLogs] = React.useState<string[]>([]);
  const [metrics, setMetrics] =
    React.useState<RuntimePerfMetrics>(INITIAL_METRICS);

  const containerRef = React.useRef<WebContainer | null>(
    getExistingWebContainer()
  );
  const devProcessRef = React.useRef<WebContainerProcess | null>(null);
  const intentionallyStoppedProcessesRef = React.useRef(
    new Set<WebContainerProcess>()
  );
  const logIdRef = React.useRef(1);
  const listenersCleanupRef = React.useRef<(() => void) | null>(null);
  const filesystemSyncTimerRef = React.useRef<number | null>(null);
  const installInProgressRef = React.useRef<Promise<number> | null>(null);
  const runStartTimeRef = React.useRef<number | null>(null);
  const onConsoleEntryRef = React.useRef(onConsoleEntry);
  const onFilesExportedRef = React.useRef(onFilesExported);
  React.useEffect(() => {
    onConsoleEntryRef.current = onConsoleEntry;
    onFilesExportedRef.current = onFilesExported;
  }, [onConsoleEntry, onFilesExported]);

  const appendLog = React.useCallback((chunk: string) => {
    setTerminalLogs((prev) => [...prev.slice(-400), chunk]);
    onConsoleEntryRef.current?.({
      id: logIdRef.current++,
      level: "log",
      text: chunk.replace(/\r?\n$/, ""),
      source: "runtime",
      time: Date.now(),
    });
  }, []);

  const stopServer = React.useCallback(() => {
    if (devProcessRef.current) {
      intentionallyStoppedProcessesRef.current.add(devProcessRef.current);
      killTrackedProcess(devProcessRef.current);
      devProcessRef.current = null;
    }
    setPreviewUrl(null);
    setPorts([]);
    setStatus((current) =>
      current === "running" || current === "starting" ? "ready" : current
    );
  }, []);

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
        if (runStartTimeRef.current !== null) {
          const previewReadyMs = Math.round(
            performance.now() - runStartTimeRef.current
          );
          runStartTimeRef.current = null;
          setMetrics((prev) => ({
            ...prev,
            previewReadyMs,
            memoryUsedMb: getBrowserMemoryUsedMb(),
            lastUpdatedAt: Date.now(),
          }));
        }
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
        onConsoleEntryRef.current?.({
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
    [appendLog]
  );

  // Attach listeners if singleton container already exists on mount
  React.useEffect(() => {
    const existing = getExistingWebContainer();
    if (existing) {
      containerRef.current = existing;
      attachListeners(existing);
    }
    return () => {
      stopServer();
      listenersCleanupRef.current?.();
      listenersCleanupRef.current = null;
      if (filesystemSyncTimerRef.current !== null) {
        window.clearTimeout(filesystemSyncTimerRef.current);
        filesystemSyncTimerRef.current = null;
      }
    };
  }, [attachListeners, projectId, stopServer]);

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
      setError(null);
      return containerRef.current;
    }

    const bootStart = performance.now();
    setStatus("booting");
    setError(null);
    const instance = await bootWebContainer(projectName);
    const bootMs = Math.round(performance.now() - bootStart);
    containerRef.current = instance;
    setWebcontainer(instance);
    attachListeners(instance);
    setMetrics((prev) => ({
      ...prev,
      bootMs,
      memoryUsedMb: getBrowserMemoryUsedMb(),
      lastUpdatedAt: Date.now(),
    }));
    return instance;
  }, [attachListeners, projectName]);

  const collectSnapshot = React.useCallback(
    async (instance: WebContainer): Promise<ExportedRuntimeSnapshot> => {
      const [allSnapshot, changedFiles] = await Promise.all([
        exportProjectSnapshot(instance, { onlyChanged: false }).then((items) =>
          items.filter((i) => i.path !== "/").map((i) => i.path)
        ),
        exportProjectSnapshot(instance, { onlyChanged: true }),
      ]);
      return {
        changedFiles: changedFiles.filter((f) => f.type === "file"),
        allPaths: allSnapshot,
      };
    },
    []
  );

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
        const snapshot = await collectSnapshot(webcontainer);
        if (snapshot.changedFiles.length > 0 || snapshot.allPaths.length > 0) {
          await onFilesExportedRef.current?.(snapshot);
        }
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
    const scheduleSync = (_event?: string, filename?: string | Uint8Array | null) => {
      if (typeof filename === "string" && filename.length > 0) {
        const normalized = `/${filename.replace(/^\/+/, "")}`;
        if (
          isIgnoredRuntimePath(normalized) ||
          normalized.endsWith(".devsync-deps-hash")
        ) {
          return;
        }
      }
      if (filesystemSyncTimerRef.current !== null) {
        window.clearTimeout(filesystemSyncTimerRef.current);
      }
      filesystemSyncTimerRef.current = window.setTimeout(() => {
        void syncSnapshot();
      }, 750);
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
  }, [appendLog, collectSnapshot, onFilesExported, webcontainer]);

  const runInstall = React.useCallback(
    async (packages: string[] = []): Promise<number> => {
      if (installInProgressRef.current) return installInProgressRef.current;
      const installPromise = (async () => {
        const instance = await ensureBooted();
        setStatus("installing");
        const start = performance.now();
        const label = packages.length
          ? `$ npm install ${packages.join(" ")}`
          : "$ npm install --no-audit --no-fund --prefer-offline";
        appendLog(label);
        const code = await installDependencies(instance, {
          packages,
          onOutput: appendLog,
        });
        const installMs = Math.round(performance.now() - start);
        setMetrics((prev) => ({
          ...prev,
          installMs,
          installSkipped: false,
          memoryUsedMb: getBrowserMemoryUsedMb(),
          lastUpdatedAt: Date.now(),
        }));
        return code;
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
      runStartTimeRef.current = performance.now();
      try {
        const instance = await ensureBooted();
        const targetProjectId = projectId ?? "default";

        setStatus("mounting");
        const mountResult = await syncProjectFilesIncremental(
          instance,
          targetProjectId,
          entries
        );
        setMetrics((prev) => ({
          ...prev,
          mountMs: mountResult.durationMs,
          memoryUsedMb: getBrowserMemoryUsedMb(),
          lastUpdatedAt: Date.now(),
        }));

        const pkgEntry = entries.find(
          (entry) =>
            entry.type === "file" &&
            entry.path.replace(/^\/+/, "") === "package.json"
        );
        const lockEntry = entries.find(
          (entry) =>
            entry.type === "file" &&
            entry.path.replace(/^\/+/, "") === "package-lock.json"
        );

        if (options.install && pkgEntry) {
          const depCheck = await checkDependenciesNeedInstall(
            instance,
            pkgEntry.content,
            lockEntry?.content
          );
          if (depCheck.needed) {
            const code = await runInstall([]);
            if (code !== 0) {
              throw new Error(`npm install exited with code ${code}`);
            }
            await markDependenciesInstalled(instance, depCheck.hash);
          } else {
            appendLog("[Dependencies unchanged — skipping npm install]");
            setMetrics((prev) => ({
              ...prev,
              installMs: 0,
              installSkipped: true,
              lastUpdatedAt: Date.now(),
            }));
          }
        }

        setStatus("ready");

        if (options.startDev && pkgEntry) {
          await startServer(instance, runtimeConfig);
        } else if (runStartTimeRef.current !== null) {
          const previewReadyMs = Math.round(
            performance.now() - runStartTimeRef.current
          );
          runStartTimeRef.current = null;
          setMetrics((prev) => ({
            ...prev,
            previewReadyMs,
            memoryUsedMb: getBrowserMemoryUsedMb(),
            lastUpdatedAt: Date.now(),
          }));
        }
      } catch (err) {
        runStartTimeRef.current = null;
        const message =
          err instanceof Error ? err.message : "Failed to start WebContainer";
        setError(message);
        setStatus("error");
        throw err;
      }
    },
    [appendLog, ensureBooted, projectId, runInstall, startServer]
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
      if (onFilesExportedRef.current) {
        const snapshot = await collectSnapshot(instance);
        await onFilesExportedRef.current(snapshot);
      }
      return code;
    },
    [appendLog, collectSnapshot, ensureBooted]
  );

  const installPackages = React.useCallback(
    async (packages: string[] = []): Promise<number> => {
      const instance = await ensureBooted();
      const code = await runInstall(packages);
      if (code === 0) {
        try {
          const pkgContent = await instance.fs.readFile("/package.json", "utf8");
          const lockContent = await instance.fs
            .readFile("/package-lock.json", "utf8")
            .catch(() => undefined);
          const depCheck = await checkDependenciesNeedInstall(
            instance,
            pkgContent,
            lockContent
          );
          await markDependenciesInstalled(instance, depCheck.hash);
        } catch {
          // Ignore if package.json not present
        }
      }
      setStatus(devProcessRef.current ? "running" : "ready");
      return code;
    },
    [ensureBooted, runInstall]
  );

  const restartServer = React.useCallback(
    async (runtimeConfig?: Partial<ProjectRuntimeConfig>) => {
      runStartTimeRef.current = performance.now();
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
    if (!containerRef.current) return { changedFiles: [], allPaths: [] };
    const snapshot = await collectSnapshot(containerRef.current);
    await onFilesExportedRef.current?.(snapshot);
    return snapshot;
  }, [collectSnapshot]);

  return {
    webcontainer,
    status,
    error,
    previewUrl,
    ports,
    terminalLogs,
    metrics,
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
