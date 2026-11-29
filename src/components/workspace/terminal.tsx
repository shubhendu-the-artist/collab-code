"use client";

import * as React from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";

interface WebContainerTerminalProps {
  onProcessExit?: (exitCode: number) => void;
  initialCommand?: string;
}

export function WebContainerTerminal({
  initialCommand = "",
}: WebContainerTerminalProps) {
  const terminalRef = React.useRef<HTMLDivElement>(null);
  const xtermRef = React.useRef<Terminal | null>(null);
  const fitAddonRef = React.useRef<FitAddon | null>(null);
  const webLinksAddonRef = React.useRef<WebLinksAddon | null>(null);
  const searchAddonRef = React.useRef<SearchAddon | null>(null);
  const [isInitialized, setIsInitialized] = React.useState(false);

  React.useEffect(() => {
    if (!terminalRef.current || isInitialized) return;

    const xterm = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", "Fira Code", monospace',
      fontSize: 13,
      lineHeight: 1.5,
      theme: {
        background: "#1e1e1e",
        foreground: "#d4d4d4",
        cursor: "#ffffff",
        black: "#1e1e1e",
        red: "#f44747",
        green: "#6a9955",
        yellow: "#dcdcaa",
        blue: "#569cd6",
        magenta: "#c586c0",
        cyan: "#4ec9b0",
        white: "#d4d4d4",
        brightBlack: "#858585",
        brightRed: "#f44747",
        brightGreen: "#6a9955",
        brightYellow: "#dcdcaa",
        brightBlue: "#569cd6",
        brightMagenta: "#c586c0",
        brightCyan: "#4ec9b0",
        brightWhite: "#e0e0e0",
      },
      allowProposedApi: true,
      convertEol: true,
      scrollback: 10000,
      tabStopWidth: 4,
    });

    const fitAddon = new FitAddon();
    const webLinksAddon = new WebLinksAddon();
    const searchAddon = new SearchAddon();

    xterm.loadAddon(fitAddon);
    xterm.loadAddon(webLinksAddon);
    xterm.loadAddon(searchAddon);

    xterm.open(terminalRef.current);
    fitAddon.fit();

    xtermRef.current = xterm;
    fitAddonRef.current = fitAddon;
    webLinksAddonRef.current = webLinksAddon;
    searchAddonRef.current = searchAddon;

    if (initialCommand) {
      xterm.write(initialCommand + "\r");
    }

    const handleResize = () => {
      fitAddon.fit();
    };

    window.addEventListener("resize", handleResize);
    setIsInitialized(true);

    return () => {
      window.removeEventListener("resize", handleResize);
      xterm.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
      webLinksAddonRef.current = null;
      searchAddonRef.current = null;
      setIsInitialized(false);
    };
  }, [initialCommand, isInitialized]);

  return (
    <div
      ref={terminalRef}
      className="h-full w-full"
      style={{ minHeight: "200px" }}
      tabIndex={0}
    />
  );
}

export interface TerminalController {
  write: (data: string) => void;
  writeln: (data: string) => void;
  clear: () => void;
  reset: () => void;
  focus: () => void;
  findNext: (term: string, options?: { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean }) => boolean | undefined;
  findPrevious: (term: string, options?: { caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean }) => boolean | undefined;
}

export function useTerminalController(): TerminalController {
  const write = React.useCallback((data: string) => {
    // This will be implemented when connected to WebContainer
    console.log("Terminal write:", data);
  }, []);

  const writeln = React.useCallback((data: string) => {
    write(data + "\r\n");
  }, [write]);

  const clear = React.useCallback(() => {
    console.log("Terminal clear");
  }, []);

  const reset = React.useCallback(() => {
    console.log("Terminal reset");
  }, []);

  const focus = React.useCallback(() => {
    console.log("Terminal focus");
  }, []);

  const findNext = React.useCallback(() => false, []);
  const findPrevious = React.useCallback(() => false, []);

  return { write, writeln, clear, reset, focus, findNext, findPrevious };
}