"use client";

import * as React from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import type { WebContainer, WebContainerProcess } from "@webcontainer/api";
import "@xterm/xterm/css/xterm.css";

interface WebContainerTerminalProps {
  webcontainer: WebContainer | null;
  projectName?: string;
  isActive?: boolean;
  initialCwd?: string;
  onProcessExit?: (exitCode: number) => void;
  className?: string;
}

export interface WebContainerTerminalHandle {
  runCommand: (
    command: string,
    args?: string[],
    options?: { cwd?: string; env?: Record<string, string> }
  ) => Promise<void>;
  startShell: () => Promise<void>;
  clear: () => void;
  reset: () => void;
  focus: () => void;
  sendCtrlC: () => void;
}

export const WebContainerTerminal = React.forwardRef<
  WebContainerTerminalHandle,
  WebContainerTerminalProps
>(function WebContainerTerminal(
  {
    webcontainer,
    projectName,
    isActive = true,
    initialCwd = "/",
    onProcessExit,
    className = "",
  },
  ref
) {
  const terminalRef = React.useRef<HTMLDivElement>(null);
  const xtermRef = React.useRef<Terminal | null>(null);
  const fitAddonRef = React.useRef<FitAddon | null>(null);
  const currentProcessRef = React.useRef<WebContainerProcess | null>(null);
  const outputReaderRef =
    React.useRef<ReadableStreamDefaultReader<string> | null>(null);
  const inputWriterRef =
    React.useRef<WritableStreamDefaultWriter<string> | null>(null);

  React.useEffect(() => {
    if (!terminalRef.current) return;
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
    xterm.focus();
    fitAddon.fit();

    xtermRef.current = xterm;
    fitAddonRef.current = fitAddon;

    xterm.onData((data) => {
      const writer = inputWriterRef.current;
      if (writer) {
        void writer.write(data).catch((error: unknown) => {
          if (error instanceof Error) {
            console.error("Terminal input error:", error);
          }
        });
      }
    });

    const handleResize = () => {
      if (!terminalRef.current?.offsetWidth || !terminalRef.current.offsetHeight) {
        return;
      }
      fitAddon.fit();
      currentProcessRef.current?.resize({
        cols: xterm.cols,
        rows: xterm.rows,
      });
    };

    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
      if (currentProcessRef.current) {
        currentProcessRef.current.kill();
        currentProcessRef.current = null;
      }
      if (inputWriterRef.current) {
        inputWriterRef.current.releaseLock();
        inputWriterRef.current = null;
      }
      if (outputReaderRef.current) {
        void outputReaderRef.current.cancel();
        outputReaderRef.current = null;
      }
      xterm.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, []);

  React.useEffect(() => {
    if (!isActive) return;
    const frame = window.requestAnimationFrame(() => {
      const terminal = xtermRef.current;
      const fitAddon = fitAddonRef.current;
      if (!terminal || !fitAddon || !terminalRef.current?.offsetWidth) return;
      fitAddon.fit();
      currentProcessRef.current?.resize({
        cols: terminal.cols,
        rows: terminal.rows,
      });
      terminal.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isActive]);

  const readProcessOutput = React.useCallback(async (process: WebContainerProcess, xterm: Terminal) => {
    const reader = process.output.getReader();
    outputReaderRef.current = reader;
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
      reader.releaseLock();
      if (outputReaderRef.current === reader) {
        outputReaderRef.current = null;
      }
    }
  }, []);

  const runCommand = React.useCallback(
    async (command: string, args: string[] = [], options: { cwd?: string; env?: Record<string, string> } = {}) => {
      if (!webcontainer || !xtermRef.current) return;

      const { cwd: commandCwd = initialCwd, env = {} } = options;

      if (currentProcessRef.current) {
        currentProcessRef.current.kill();
        currentProcessRef.current = null;
      }
      if (inputWriterRef.current) {
        inputWriterRef.current.releaseLock();
        inputWriterRef.current = null;
      }
      if (outputReaderRef.current) {
        void outputReaderRef.current.cancel();
      }

      xtermRef.current.writeln(`\r\n$ ${command} ${args.join(" ")}\r`);

      try {
        const spawnedProcess: WebContainerProcess = await webcontainer.spawn(
          command,
          args,
          {
            cwd: commandCwd,
            env: {
              ...env,
              TERM: "xterm-256color",
              COLUMNS: String(xtermRef.current.cols),
              ROWS: String(xtermRef.current.rows),
            },
            terminal: {
              cols: xtermRef.current.cols,
              rows: xtermRef.current.rows,
            },
          }
        );

        currentProcessRef.current = spawnedProcess;
        const inputWriter = spawnedProcess.input.getWriter();
        inputWriterRef.current = inputWriter;
        readProcessOutput(spawnedProcess, xtermRef.current);

        const exitCode = await spawnedProcess.exit;
        onProcessExit?.(exitCode);
        xtermRef.current.writeln(`\r\n[Process exited with code ${exitCode}]`);
        if (currentProcessRef.current === spawnedProcess) {
          currentProcessRef.current = null;
        }
        if (inputWriterRef.current === inputWriter) {
          inputWriter.releaseLock();
          inputWriterRef.current = null;
        }
      } catch (error) {
        xtermRef.current.writeln(`\r\n[Error: ${error instanceof Error ? error.message : "Unknown error"}]`);
        if (currentProcessRef.current) {
          currentProcessRef.current = null;
        }
        inputWriterRef.current?.releaseLock();
        inputWriterRef.current = null;
      }
    },
    [webcontainer, initialCwd, onProcessExit, readProcessOutput]
  );

  const startShell = React.useCallback(async () => {
    if (!webcontainer || !xtermRef.current) return;
    if (currentProcessRef.current) return;
    if (outputReaderRef.current) {
      void outputReaderRef.current.cancel();
    }

    const shellName = projectName?.replace(/[\r\n\x00-\x1f\x7f]/g, "").trim();
    const shellPrompt = shellName ? `${shellName} > ` : "jsh > ";

    try {
      const spawnedProcess: WebContainerProcess = await webcontainer.spawn(
        "jsh",
        [],
        {
          cwd: initialCwd,
          env: {
            TERM: "xterm-256color",
            COLUMNS: String(xtermRef.current.cols),
            ROWS: String(xtermRef.current.rows),
            PS1: shellPrompt,
            HOSTNAME: shellName ?? "jsh",
            USER: shellName ?? "root",
            LOGNAME: shellName ?? "root",
          },
          terminal: {
            cols: xtermRef.current.cols,
            rows: xtermRef.current.rows,
          },
        }
      );

      currentProcessRef.current = spawnedProcess;
      const inputWriter = spawnedProcess.input.getWriter();
      inputWriterRef.current = inputWriter;
      readProcessOutput(spawnedProcess, xtermRef.current);

      const exitCode = await spawnedProcess.exit;
      onProcessExit?.(exitCode);
      if (currentProcessRef.current === spawnedProcess) {
        currentProcessRef.current = null;
      }
      if (inputWriterRef.current === inputWriter) {
        inputWriter.releaseLock();
        inputWriterRef.current = null;
      }
    } catch (error) {
      xtermRef.current?.writeln(`\r\n[Error starting shell: ${error instanceof Error ? error.message : "Unknown error"}]`);
    }
  }, [webcontainer, initialCwd, projectName, onProcessExit, readProcessOutput]);

  React.useEffect(() => {
    if (!webcontainer || !projectName?.trim()) return;
    void startShell();
  }, [projectName, startShell, webcontainer]);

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
    if (inputWriterRef.current) void inputWriterRef.current.write("\x03");
  }, []);

  React.useImperativeHandle(
    ref,
    () => ({
      runCommand,
      startShell,
      clear,
      reset,
      focus,
      sendCtrlC,
    }),
    [runCommand, startShell, clear, reset, focus, sendCtrlC]
  );

  return (
    <>
      <style>{`
        .terminal-up-shift .xterm-viewport {
          transform: translateY(-18px);
        }
      `}</style>
      <div
        ref={terminalRef}
        className={`terminal-up-shift h-full w-full ${className}`}
        style={{
          minHeight: 0,
          backgroundColor: "#0d1117",
          marginTop: "-8px",
        }}
        tabIndex={0}
        onClick={focus}
      />
    </>
  );
});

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