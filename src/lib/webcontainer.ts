import { WebContainer } from "@webcontainer/api";
import type { FileNode } from "@/types/domain";

interface FileNodeWithContent extends FileNode {
  content?: string;
}

let webcontainerInstance: WebContainer | null = null;
let bootPromise: Promise<WebContainer> | null = null;

export async function getWebContainer(): Promise<WebContainer> {
  if (webcontainerInstance) return webcontainerInstance;
  if (bootPromise) return bootPromise;

  bootPromise = (async () => {
    const instance = await WebContainer.boot();
    webcontainerInstance = instance;
    return instance;
  })();

  return bootPromise;
}

export async function mountProjectFiles(
  webcontainer: WebContainer,
  files: FileNode[],
  basePath = "/project"
): Promise<void> {
  async function writeFiles(nodes: FileNode[], currentPath: string) {
    for (const node of nodes) {
      const fullPath = `${currentPath}/${node.name}`.replace(/\/+/g, "/");
      const nodeWithContent = node as FileNodeWithContent;
      if (node.type === "file" && nodeWithContent.content !== undefined) {
        await webcontainer.fs.writeFile(fullPath, nodeWithContent.content);
      } else if (node.type === "folder" && node.children) {
        await webcontainer.fs.mkdir(fullPath, { recursive: true });
        await writeFiles(node.children, fullPath);
      }
    }
  }

  await webcontainer.fs.mkdir(basePath, { recursive: true });
  await writeFiles(files, basePath);
}

export interface RunCommandOptions {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  onOutput?: (output: string) => void;
  onError?: (error: string) => void;
  onExit?: (code: number) => void;
}

export async function runCommand(
  webcontainer: WebContainer,
  options: RunCommandOptions
): Promise<number> {
  const { command, args = [], cwd = "/project", env = {}, onOutput, onError, onExit } = options;

  const envRecord: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) envRecord[key] = value;
  }
  for (const [key, value] of Object.entries(env)) {
    envRecord[key] = value;
  }

  const spawnedProcess = await webcontainer.spawn(command, args, {
    cwd,
    env: envRecord,
  });

  const output = spawnedProcess.output.getReader();
  const error = spawnedProcess.output.getReader();

  const readStream = async (reader: ReadableStreamDefaultReader<string>, callback: (text: string) => void) => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        callback(value);
      }
    } catch (err) {
      console.error("Stream read error:", err);
    }
  };

  await Promise.all([
    readStream(output as ReadableStreamDefaultReader<string>, (text) => onOutput?.(text)),
    readStream(error as ReadableStreamDefaultReader<string>, (text) => onError?.(text)),
  ]);

  const exitCode = await spawnedProcess.exit;
  onExit?.(exitCode);
  return exitCode;
}

export async function startDevServer(
  webcontainer: WebContainer,
  options: {
    cwd?: string;
    command?: string;
    args?: string[];
    port?: number;
    onOutput?: (output: string) => void;
    onError?: (error: string) => void;
    onReady?: (url: string) => void;
  } = {}
): Promise<{ process: Awaited<ReturnType<WebContainer["spawn"]>>; url: string }> {
  const {
    cwd = "/project",
    command = "npm",
    args = ["run", "dev"],
    port = 3000,
    onOutput,
    onReady,
  } = options;

  const envRecord: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) envRecord[key] = value;
  }
  envRecord.PORT = String(port);

  const spawnedProcess = await webcontainer.spawn(command, args, {
    cwd,
    env: envRecord,
  });

  const output = spawnedProcess.output.getReader();

  let readyUrl = "";
  let readyResolved = false;

  const readOutput = async () => {
    try {
      const stringOutput = output as ReadableStreamDefaultReader<string>;
      while (true) {
        const { done, value } = await stringOutput.read();
        if (done) break;
        onOutput?.(value);

        if (!readyResolved) {
          const urlMatch = value.match(/http:\/\/localhost:(\d+)/);
          if (urlMatch) {
            readyUrl = `http://localhost:${urlMatch[1]}`;
            readyResolved = true;
            onReady?.(readyUrl);
          }
        }
      }
    } catch (err) {
      console.error("Output stream error:", err);
    }
  };

  readOutput();

  if (!readyResolved) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    readyUrl = `http://localhost:${port}`;
    onReady?.(readyUrl);
  }

  return { process: spawnedProcess, url: readyUrl };
}

export function getPreviewUrl(port: number): string {
  return `http://localhost:${port}`;
}

export async function installDependencies(
  webcontainer: WebContainer,
  cwd = "/project",
  onOutput?: (output: string) => void,
  onError?: (error: string) => void
): Promise<number> {
  return runCommand(webcontainer, {
    command: "npm",
    args: ["install"],
    cwd,
    onOutput,
    onError,
  });
}