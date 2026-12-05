import {
  WebContainer,
  type WebContainerProcess,
} from "@webcontainer/api";
import { isIgnoredRuntimePath } from "@/lib/constants";
import {
  computeDependenciesHash,
  fastContentFingerprint,
} from "@/lib/deps-hash";
import {
  buildFileSystemTree,
  type VirtualFileEntry,
} from "@/lib/webcontainer-tree";

export { buildFileSystemTree, type VirtualFileEntry };

const DEPS_MARKER_PATH = "/node_modules/.devsync-deps-hash";
const DEFAULT_CONTAINER_WORKDIR = "devsync";

interface WebContainerRuntimeRegistry {
  instance: WebContainer | null;
  bootPromise: Promise<WebContainer> | null;
  mountedProjectId: string | null;
  fileFingerprints: Map<string, string>;
  installedDepsHash: string | null;
  activeProcesses: Set<WebContainerProcess>;
}

type WebContainerGlobal = typeof globalThis & {
  __collabCodeWebContainerRuntime?: WebContainerRuntimeRegistry;
};

const webcontainerGlobal = globalThis as WebContainerGlobal;
const webcontainerRuntime =
  webcontainerGlobal.__collabCodeWebContainerRuntime ??
  (webcontainerGlobal.__collabCodeWebContainerRuntime = {
    instance: null,
    bootPromise: null,
    mountedProjectId: null,
    fileFingerprints: new Map<string, string>(),
    installedDepsHash: null,
    activeProcesses: new Set<WebContainerProcess>(),
  });

export interface IncrementalMountResult {
  mode: "initial-mount" | "project-switch" | "incremental";
  writtenCount: number;
  deletedCount: number;
  durationMs: number;
}

export function isWebContainerSupported(): {
  supported: boolean;
  reason?: string;
} {
  if (typeof window === "undefined") {
    return { supported: false, reason: "WebContainer only runs in the browser." };
  }
  if (!window.crossOriginIsolated) {
    return {
      supported: false,
      reason:
        "Cross-Origin Isolation (COOP/COEP) is not enabled in this browser context.",
    };
  }
  if (typeof SharedArrayBuffer === "undefined") {
    return {
      supported: false,
      reason: "SharedArrayBuffer is unavailable in this browser.",
    };
  }
  return { supported: true };
}

export function trackContainerProcess(proc: WebContainerProcess): void {
  webcontainerRuntime.activeProcesses.add(proc);
  void proc.exit.finally(() => {
    webcontainerRuntime.activeProcesses.delete(proc);
  });
}

export function killTrackedProcess(proc: WebContainerProcess | null): void {
  if (!proc) return;
  webcontainerRuntime.activeProcesses.delete(proc);
  try {
    proc.kill();
  } catch {
    // Ignore already-exited process
  }
}

export function cleanupAllContainerProcesses(): void {
  for (const proc of Array.from(webcontainerRuntime.activeProcesses)) {
    killTrackedProcess(proc);
  }
  webcontainerRuntime.activeProcesses.clear();
}

/**
 * Boots ONE reusable WebContainer instance per browser tab.
 * Never tears down the singleton when switching projects.
 */
export async function bootWebContainer(
  _projectName?: string
): Promise<WebContainer> {
  void _projectName;

  if (webcontainerRuntime.instance) {
    return webcontainerRuntime.instance;
  }

  if (webcontainerRuntime.bootPromise) {
    return webcontainerRuntime.bootPromise;
  }

  const check = isWebContainerSupported();
  if (!check.supported) {
    throw new Error(check.reason ?? "WebContainer is not supported.");
  }

  const attempt = WebContainer.boot({
    coep: "credentialless",
    forwardPreviewErrors: true,
    workdirName: DEFAULT_CONTAINER_WORKDIR,
  })
    .then((instance) => {
      webcontainerRuntime.instance = instance;
      webcontainerRuntime.bootPromise = null;
      return instance;
    })
    .catch((error) => {
      webcontainerRuntime.bootPromise = null;
      if (
        error instanceof Error &&
        error.message === "Only a single WebContainer instance can be booted"
      ) {
        throw new Error(
          "A previous WebContainer runtime is still active. Reload this workspace and run the project again."
        );
      }
      throw error;
    });

  webcontainerRuntime.bootPromise = attempt;
  return attempt;
}

export async function getWebContainer(): Promise<WebContainer> {
  return bootWebContainer();
}

export function getExistingWebContainer(): WebContainer | null {
  return webcontainerRuntime.instance;
}

export function getMountedProjectId(): string | null {
  return webcontainerRuntime.mountedProjectId;
}

export function getRuntimeFingerprints(): Map<string, string> {
  return webcontainerRuntime.fileFingerprints;
}

export function recordRuntimeFileFingerprint(
  virtualPath: string,
  content: string
): void {
  const normalized = `/${virtualPath.replace(/^\/+/, "")}`;
  webcontainerRuntime.fileFingerprints.set(
    normalized,
    fastContentFingerprint(content)
  );
}

export async function clearWebContainerRoot(
  webcontainer: WebContainer,
  options: { preserveNodeModules?: boolean } = {}
): Promise<void> {
  const entries = await webcontainer.fs.readdir("/", { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    if (options.preserveNodeModules && entry.name === "node_modules") continue;
    await webcontainer.fs.rm(`/${entry.name}`, {
      recursive: true,
      force: true,
    });
  }
}

export async function mountProjectTree(
  webcontainer: WebContainer,
  entries: VirtualFileEntry[],
  options: { cleanRoot?: boolean; preserveNodeModules?: boolean } = {}
): Promise<void> {
  if (options.cleanRoot) {
    await clearWebContainerRoot(webcontainer, {
      preserveNodeModules: options.preserveNodeModules,
    });
  }
  const tree = buildFileSystemTree(entries);
  await webcontainer.mount(tree);
}

/**
 * Mounts initial project tree once per project, and uses incremental file writes/deletes
 * for all subsequent updates on the same project.
 */
export async function syncProjectFilesIncremental(
  webcontainer: WebContainer,
  projectId: string,
  entries: VirtualFileEntry[]
): Promise<IncrementalMountResult> {
  const start = performance.now();
  const nextFingerprints = new Map<string, string>();
  const normalizedEntries: Array<{ path: string; content: string }> = [];

  for (const entry of entries) {
    if (entry.type !== "file") continue;
    const normalized = `/${entry.path.replace(/^\/+/, "")}`;
    if (normalized === "/" || isIgnoredRuntimePath(normalized)) continue;
    const content = entry.content ?? "";
    nextFingerprints.set(normalized, fastContentFingerprint(content));
    normalizedEntries.push({ path: normalized, content });
  }

  const previousProjectId = webcontainerRuntime.mountedProjectId;
  const isInitialMount = previousProjectId === null;
  const isProjectSwitch =
    previousProjectId !== null && previousProjectId !== projectId;

  if (isInitialMount || isProjectSwitch) {
    const pkgEntry = normalizedEntries.find((e) => e.path === "/package.json");
    const lockEntry = normalizedEntries.find(
      (e) => e.path === "/package-lock.json"
    );
    const targetDepsHash = computeDependenciesHash(
      pkgEntry?.content,
      lockEntry?.content
    );
    const canReuseNodeModules =
      isProjectSwitch &&
      Boolean(targetDepsHash) &&
      webcontainerRuntime.installedDepsHash === targetDepsHash;

    if (isProjectSwitch) {
      cleanupAllContainerProcesses();
      if (!canReuseNodeModules) {
        webcontainerRuntime.installedDepsHash = null;
      }
    }

    await mountProjectTree(
      webcontainer,
      normalizedEntries.map((e) => ({
        path: e.path,
        type: "file" as const,
        content: e.content,
      })),
      {
        cleanRoot: isProjectSwitch,
        preserveNodeModules: canReuseNodeModules,
      }
    );

    webcontainerRuntime.mountedProjectId = projectId;
    webcontainerRuntime.fileFingerprints = nextFingerprints;

    return {
      mode: isProjectSwitch ? "project-switch" : "initial-mount",
      writtenCount: normalizedEntries.length,
      deletedCount: 0,
      durationMs: Math.round(performance.now() - start),
    };
  }

  // Same project: perform incremental diff writes & deletes
  const prevFingerprints = webcontainerRuntime.fileFingerprints;
  let deletedCount = 0;
  let writtenCount = 0;

  for (const oldPath of prevFingerprints.keys()) {
    if (!nextFingerprints.has(oldPath)) {
      await deleteEntryFromContainer(webcontainer, oldPath);
      prevFingerprints.delete(oldPath);
      deletedCount += 1;
    }
  }

  for (const entry of normalizedEntries) {
    const nextFp = nextFingerprints.get(entry.path)!;
    if (prevFingerprints.get(entry.path) === nextFp) {
      continue;
    }
    await syncFileToContainer(webcontainer, entry.path, entry.content);
    prevFingerprints.set(entry.path, nextFp);
    writtenCount += 1;
  }

  return {
    mode: "incremental",
    writtenCount,
    deletedCount,
    durationMs: Math.round(performance.now() - start),
  };
}

export async function checkDependenciesNeedInstall(
  webcontainer: WebContainer,
  packageJsonContent?: string,
  lockfileContent?: string
): Promise<{ needed: boolean; hash: string | null }> {
  const targetHash = computeDependenciesHash(packageJsonContent, lockfileContent);
  if (!targetHash) {
    return { needed: false, hash: null };
  }

  try {
    const nodeModulesEntries = await webcontainer.fs.readdir("/node_modules");
    if (nodeModulesEntries.length === 0) {
      webcontainerRuntime.installedDepsHash = null;
      return { needed: true, hash: targetHash };
    }
  } catch {
    webcontainerRuntime.installedDepsHash = null;
    return { needed: true, hash: targetHash };
  }

  if (webcontainerRuntime.installedDepsHash === targetHash) {
    return { needed: false, hash: targetHash };
  }

  try {
    const storedHash = (
      await webcontainer.fs.readFile(DEPS_MARKER_PATH, "utf8")
    ).trim();
    if (storedHash === targetHash) {
      webcontainerRuntime.installedDepsHash = targetHash;
      return { needed: false, hash: targetHash };
    }
  } catch {
    // Marker doesn't exist yet
  }

  return { needed: true, hash: targetHash };
}

export async function markDependenciesInstalled(
  webcontainer: WebContainer,
  hash: string | null
): Promise<void> {
  if (!hash) return;
  webcontainerRuntime.installedDepsHash = hash;
  try {
    await webcontainer.fs.mkdir("/node_modules", { recursive: true });
    await webcontainer.fs.writeFile(DEPS_MARKER_PATH, hash);
  } catch {
    // Ignore if node_modules wasn't created (e.g., package.json has 0 deps)
  }
}

export async function syncFileToContainer(
  webcontainer: WebContainer,
  virtualPath: string,
  content: string
): Promise<void> {
  const normalized = `/${virtualPath.replace(/^\/+/, "")}`;
  if (normalized === "/" || isIgnoredRuntimePath(normalized)) return;

  const nextFp = fastContentFingerprint(content);
  if (webcontainerRuntime.fileFingerprints.get(normalized) === nextFp) {
    return;
  }

  const parentDir = normalized.slice(0, normalized.lastIndexOf("/"));
  if (parentDir && parentDir !== "/") {
    await webcontainer.fs.mkdir(parentDir, { recursive: true });
  }
  await webcontainer.fs.writeFile(normalized, content);
  webcontainerRuntime.fileFingerprints.set(normalized, nextFp);
}

export async function deleteEntryFromContainer(
  webcontainer: WebContainer,
  virtualPath: string
): Promise<void> {
  const normalized = `/${virtualPath.replace(/^\/+/, "")}`;
  if (normalized === "/") return;
  await webcontainer.fs.rm(normalized, { recursive: true, force: true });
  webcontainerRuntime.fileFingerprints.delete(normalized);
  for (const key of Array.from(webcontainerRuntime.fileFingerprints.keys())) {
    if (key.startsWith(`${normalized}/`)) {
      webcontainerRuntime.fileFingerprints.delete(key);
    }
  }
}

export async function exportProjectSnapshot(
  webcontainer: WebContainer,
  options: { onlyChanged?: boolean } = {}
): Promise<Array<{ path: string; type: "file" | "folder"; content: string }>> {
  const results: Array<{ path: string; type: "file" | "folder"; content: string }> =
    [];

  async function walk(dirPath: string) {
    const entries = await webcontainer.fs.readdir(dirPath, {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const fullPath =
        dirPath === "/" ? `/${entry.name}` : `${dirPath}/${entry.name}`;
      if (isIgnoredRuntimePath(fullPath)) continue;

      if (entry.isDirectory()) {
        if (!options.onlyChanged) {
          results.push({ path: fullPath, type: "folder", content: "" });
        }
        await walk(fullPath);
      } else if (entry.isFile()) {
        const content = await webcontainer.fs.readFile(fullPath, "utf8");
        const fp = fastContentFingerprint(content);
        if (
          options.onlyChanged &&
          webcontainerRuntime.fileFingerprints.get(fullPath) === fp
        ) {
          continue;
        }
        webcontainerRuntime.fileFingerprints.set(fullPath, fp);
        results.push({ path: fullPath, type: "file", content });
      }
    }
  }

  await walk("/");
  return results;
}

export interface RunCommandOptions {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  onOutput?: (output: string) => void;
  onExit?: (code: number) => void;
  onSpawn?: (process: WebContainerProcess) => void;
}

export async function runContainerCommand(
  webcontainer: WebContainer,
  options: RunCommandOptions
): Promise<number> {
  const {
    command,
    args = [],
    cwd = "/",
    env = {},
    onOutput,
    onExit,
    onSpawn,
  } = options;

  const spawnedProcess = await webcontainer.spawn(command, args, {
    cwd,
    env: {
      NEXT_TELEMETRY_DISABLED: "1",
      ...env,
    },
  });
  trackContainerProcess(spawnedProcess);
  onSpawn?.(spawnedProcess);

  const reader = spawnedProcess.output.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      onOutput?.(value);
    }
  } catch (err) {
    if (err instanceof Error && err.name !== "AbortError") {
      onOutput?.(`\r\n[Stream error: ${err.message}]\r\n`);
    }
  } finally {
    reader.releaseLock();
  }

  const exitCode = await spawnedProcess.exit;
  onExit?.(exitCode);
  return exitCode;
}

export async function installDependencies(
  webcontainer: WebContainer,
  options: {
    cwd?: string;
    packages?: string[];
    onOutput?: (output: string) => void;
    onSpawn?: (process: WebContainerProcess) => void;
  } = {}
): Promise<number> {
  const args =
    options.packages && options.packages.length > 0
      ? ["install", "--no-audit", "--no-fund", "--prefer-offline", ...options.packages]
      : ["install", "--no-audit", "--no-fund", "--prefer-offline", "--loglevel=error"];
  return runContainerCommand(webcontainer, {
    command: "npm",
    args,
    cwd: options.cwd ?? "/",
    onOutput: options.onOutput,
    onSpawn: options.onSpawn,
  });
}

export async function startDevServer(
  webcontainer: WebContainer,
  options: {
    cwd?: string;
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    onOutput?: (output: string) => void;
    onExit?: (code: number) => void;
  } = {}
): Promise<WebContainerProcess> {
  const {
    cwd = "/",
    command = "npm",
    args = ["run", "dev"],
    env = {},
    onOutput,
    onExit,
  } = options;

  const spawnedProcess = await webcontainer.spawn(command, args, {
    cwd,
    env: {
      NEXT_TELEMETRY_DISABLED: "1",
      ...env,
    },
  });
  trackContainerProcess(spawnedProcess);

  const reader = spawnedProcess.output.getReader();
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        onOutput?.(value);
      }
    } catch {
      // Stream closed when process is killed
    } finally {
      reader.releaseLock();
    }
  })();

  void spawnedProcess.exit.then((code) => {
    onExit?.(code);
  });

  return spawnedProcess;
}
