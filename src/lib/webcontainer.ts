import {
  WebContainer,
  type FileSystemTree,
  type WebContainerProcess,
} from "@webcontainer/api";
import { isIgnoredRuntimePath } from "@/lib/constants";

interface WebContainerRuntimeRegistry {
  instance: WebContainer | null;
  bootPromise: Promise<WebContainer> | null;
  bootingWorkdirName: string | null;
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
    bootingWorkdirName: null,
  });

export interface VirtualFileEntry {
  path: string;
  type: "file" | "folder";
  content?: string;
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

function getWorkdirName(instance: WebContainer): string {
  const normalizedPath = instance.workdir.replace(/[\\/]+$/, "");
  const segments = normalizedPath.split(/[\\/]/);
  return segments[segments.length - 1] ?? "";
}

export async function bootWebContainer(
  projectName?: string
): Promise<WebContainer> {
  const cleanedWorkdirName = projectName
    ?.trim()
    .replace(/[\\/\x00-\x1f\x7f]/g, "-")
    .replace(/^\.+$/, "");
  const requestedWorkdirName = cleanedWorkdirName || null;
  const targetWorkdirName = requestedWorkdirName ?? "project";

  if (
    webcontainerRuntime.instance &&
    (!requestedWorkdirName ||
      getWorkdirName(webcontainerRuntime.instance) === requestedWorkdirName)
  ) {
    return webcontainerRuntime.instance;
  }

  if (webcontainerRuntime.bootPromise) {
    if (
      !requestedWorkdirName ||
      webcontainerRuntime.bootingWorkdirName === targetWorkdirName
    ) {
      return webcontainerRuntime.bootPromise;
    }

    const pendingBoot = webcontainerRuntime.bootPromise;
    try {
      await pendingBoot;
    } catch {
      // The request that started this boot reports its own failure.
    }
    return bootWebContainer(projectName);
  }

  if (webcontainerRuntime.instance) {
    webcontainerRuntime.instance.teardown();
    webcontainerRuntime.instance = null;
  }

  const check = isWebContainerSupported();
  if (!check.supported) {
    throw new Error(check.reason ?? "WebContainer is not supported.");
  }

  webcontainerRuntime.bootingWorkdirName = targetWorkdirName;
  const attempt = WebContainer.boot({
    coep: "credentialless",
    forwardPreviewErrors: true,
    workdirName: targetWorkdirName,
  })
    .then((instance) => {
      const actualWorkdirName = getWorkdirName(instance);
      if (actualWorkdirName !== targetWorkdirName) {
        instance.teardown();
        throw new Error(
          `WebContainer opened "${actualWorkdirName}" instead of "${targetWorkdirName}".`
        );
      }
      webcontainerRuntime.instance = instance;
      webcontainerRuntime.bootPromise = null;
      webcontainerRuntime.bootingWorkdirName = null;
      return instance;
    })
    .catch((error) => {
      webcontainerRuntime.bootPromise = null;
      webcontainerRuntime.bootingWorkdirName = null;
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

export async function clearWebContainerRoot(
  webcontainer: WebContainer
): Promise<void> {
  const entries = await webcontainer.fs.readdir("/", { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "." || entry.name === "..") continue;
    await webcontainer.fs.rm(`/${entry.name}`, {
      recursive: true,
      force: true,
    });
  }
}

export async function mountProjectTree(
  webcontainer: WebContainer,
  entries: VirtualFileEntry[],
  options: { cleanRoot?: boolean } = {}
): Promise<void> {
  if (options.cleanRoot) {
    await clearWebContainerRoot(webcontainer);
  }
  const tree = buildFileSystemTree(entries);
  await webcontainer.mount(tree);
}

export async function syncFileToContainer(
  webcontainer: WebContainer,
  virtualPath: string,
  content: string
): Promise<void> {
  const normalized = `/${virtualPath.replace(/^\/+/, "")}`;
  if (normalized === "/" || isIgnoredRuntimePath(normalized)) return;

  const parentDir = normalized.slice(0, normalized.lastIndexOf("/"));
  if (parentDir && parentDir !== "/") {
    await webcontainer.fs.mkdir(parentDir, { recursive: true });
  }
  await webcontainer.fs.writeFile(normalized, content);
}

export async function deleteEntryFromContainer(
  webcontainer: WebContainer,
  virtualPath: string
): Promise<void> {
  const normalized = `/${virtualPath.replace(/^\/+/, "")}`;
  if (normalized === "/") return;
  await webcontainer.fs.rm(normalized, { recursive: true, force: true });
}

export async function exportProjectSnapshot(
  webcontainer: WebContainer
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
        results.push({ path: fullPath, type: "folder", content: "" });
        await walk(fullPath);
      } else if (entry.isFile()) {
        const content = await webcontainer.fs.readFile(fullPath, "utf8");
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
    env,
  });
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
    onOutput?: (output: string) => void;
    onSpawn?: (process: WebContainerProcess) => void;
  } = {}
): Promise<number> {
  return runContainerCommand(webcontainer, {
    command: "npm",
    args: ["install"],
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
    env,
  });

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
