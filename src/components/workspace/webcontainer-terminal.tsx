"use client";

import * as React from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import type { WebContainer, WebContainerProcess } from "@webcontainer/api";
import "@xterm/xterm/css/xterm.css";

interface WebContainerTerminalProps {
  webcontainer: WebContainer | null;
  initialCwd?: string;
  onProcessExit?: (exitCode: number) => void;
  className?: string;
}

export function WebContainerTerminal({
  webcontainer,
  initialCwd = "/project",
  onProcessExit,
  className = "",
}: WebContainerTerminalProps) {
  const terminalRef = React.useRef<HTMLDivElement>(null);
  const xtermRef = React.useRef<Terminal | null>(null);
  const fitAddonRef = React.useRef<FitAddon | null>(null);
  const currentProcessRef = React.useRef<WebContainerProcess | null>(null);
  const outputReaderRef = React.useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const [isInitialized, setIsInitialized] = React.useState(false);

  const initializeTerminal = React.useCallback(() => {
    if (!terminalRef.current || isInitialized) return;

    const xterm = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", monospace',
      fontSize: 13,
      lineHeight: 1.5,
      theme: {
        background: "#0d1117",
        foreground: "#e6edf3",
        cursor: "#58a6ff",
        black: "#161b22",
        red: "#f85149",
        green: "#3fb950",
        yellow: "#d29922",
        blue: "#58a6ff",
        magenta: "#bc8cff",
        cyan: "#39c5cf",
        white: "#e6edf3",
        brightBlack: "#6e7681",
        brightRed: "#ff7b72",
        brightGreen: "#56d364",
        brightYellow: "#e3b341",
        brightBlue: "#79c0ff",
        brightMagenta: "#d2a8ff",
        brightCyan: "#56d4dd",
        brightWhite: "#ffffff",
      },
      allowProposedApi: true,
      convertEol: true,
      scrollback: 10000,
      tabStopWidth: 4,
      macOptionIsMeta: true,
      macOptionClickForcesSelection: true,
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();

    xterm.loadAddon(fitAddon);
    xterm.loadAddon(webLinksAddon);

    xterm.open(terminalRef.current);
    fitAddon.fit();

    xtermRef.current = xterm;
    fitAddonRef.current = fitAddon;

    xterm.onKey(({ key }) => {
      if (currentProcessRef.current) {
        const writer = currentProcessRef.current.input.getWriter();
        writer.write(`${key}\r`);
        writer.releaseLock();
      }
    });

    xterm.onData((data) => {
      if (currentProcessRef.current) {
        const writer = currentProcessRef.current.input.getWriter();
        writer.write(data);
        writer.releaseLock();
      }
    });

    const handleResize = () => {
      fitAddon.fit();
    };

    window.addEventListener("resize", handleResize);
    setIsInitialized(true);

    return () => {
      window.removeEventListener("resize", handleResize);
      if (currentProcessRef.current) {
        currentProcessRef.current.kill();
        currentProcessRef.current = null;
      }
      if (outputReaderRef.current) {
        outputReaderRef.current.cancel();
        outputReaderRef.current = null;
      }
      xterm.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
      setIsInitialized(false);
    };
  }, [isInitialized]);

  React.useEffect(() => {
    initializeTerminal();
  }, [initializeTerminal]);

  const readProcessOutput = React.useCallback(async (process: WebContainerProcess, xterm: Terminal) => {
    const reader = process.output.getReader() as ReadableStreamDefaultReader<string>;
    outputReaderRef.current = reader as unknown as ReadableStreamDefaultReader<Uint8Array> | null;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        xterm.write(value);
      }
    } catch (err) {
      if (err instanceof Error && err.name !== "AbortError") {
        console.error("Output stream error:", err);
      }
    } finally {
      outputReaderRef.current = null;
    }
  }, []);

  const runCommand = React.useCallback(
    async (command: string, args: string[] = [], options: { cwd?: string; env?: Record<string, string> } = {}) => {
      if (!webcontainer || !xtermRef.current) return;

      const { cwd: commandCwd = initialCwd, env = {} } = options;

      if (currentProcessRef.current) {
        currentProcessRef.current.kill();
      }
      if (outputReaderRef.current) {
        outputReaderRef.current.cancel();
      }

      xtermRef.current.writeln(`\r\n$ ${command} ${args.join(" ")}\r`);

      try {
        const spawnedProcess: WebContainerProcess = await webcontainer.spawn(command, args, {
          cwd: commandCwd,
          env: { ...process.env, ...env, TERM: "xterm-256color", COLUMNS: String(xtermRef.current.cols), ROWS: String(xtermRef.current.rows) },
        });

        currentProcessRef.current = spawnedProcess;
        readProcessOutput(spawnedProcess, xtermRef.current);

        const exitCode = await spawnedProcess.exit;
        onProcessExit?.(exitCode);
        xtermRef.current.writeln(`\r\n[Process exited with code ${exitCode}]`);
        currentProcessRef.current = null;
      } catch (error) {
        xtermRef.current.writeln(`\r\n[Error: ${error instanceof Error ? error.message : "Unknown error"}]`);
        currentProcessRef.current = null;
      }
    },
    [webcontainer, initialCwd, onProcessExit, readProcessOutput]
  );

  const startShell = React.useCallback(async () => {
    if (!webcontainer || !xtermRef.current) return;

    if (currentProcessRef.current) {
      currentProcessRef.current.kill();
    }
    if (outputReaderRef.current) {
      outputReaderRef.current.cancel();
    }

    try {
      const spawnedProcess: WebContainerProcess = await webcontainer.spawn("bash", [], {
        cwd: initialCwd,
        env: { ...process.env, TERM: "xterm-256color", COLUMNS: String(xtermRef.current.cols), ROWS: String(xtermRef.current.rows) },
      });

      currentProcessRef.current = spawnedProcess;
      readProcessOutput(spawnedProcess, xtermRef.current);

      const exitCode = await spawnedProcess.exit;
      onProcessExit?.(exitCode);
      currentProcessRef.current = null;
    } catch (error) {
      xtermRef.current?.writeln(`\r\n[Error starting shell: ${error instanceof Error ? error.message : "Unknown error"}]`);
    }
  }, [webcontainer, initialCwd, onProcessExit, readProcessOutput]);

  const clear = React.useCallback(() => {
    xtermRef.current?.clear();
  }, []);

  const reset = React.useCallback(() => {
    xtermRef.current?.reset();
  }, []);

  const focus = React.useCallback(() => {
    xtermRef.current?.focus();
  }, []);

  const sendCtrlC = React.useCallback(() => {
    if (currentProcessRef.current) {
      const writer = currentProcessRef.current.input.getWriter();
      writer.write("\x03");
      writer.releaseLock();
    }
  }, []);

  return (
    <div
      ref={terminalRef}
      className={`h-full w-full ${className}`}
      style={{ minHeight: "200px", backgroundColor: "#0d1117" }}
      tabIndex={0}
      onClick={focus}
    />
  );
}

export interface TerminalActions {
  runCommand: (command: string, args?: string[], options?: { cwd?: string; env?: Record<string, string> }) => Promise<void>;
  startShell: () => Promise<void>;
  clear: () => void;
  reset: () => void;
  focus: () => void;
  sendCtrlC: () => void;
  isConnected: boolean;
}

export function useWebContainerTerminal(): TerminalActions {
  const _runCommand = React.useCallback(async () => {}, []);
  const _startShell = React.useCallback(async () => {}, []);
  const _clear = React.useCallback(() => {}, []);
  const _reset = React.useCallback(() => {}, []);
  const _focus = React.useCallback(() => {}, []);
  const _sendCtrlC = React.useCallback(() => {}, []);

  return { runCommand: _runCommand, startShell: _startShell, clear: _clear, reset: _reset, focus: _focus, sendCtrlC: _sendCtrlC, isConnected: false };
}