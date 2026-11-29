"use client";

import * as React from "react";
import { ScrollArea } from "@/components/ui/scroll-area";

export interface ConsoleMessage {
  id: number;
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  time: number;
}

interface ConsoleOutputProps {
  messages: ConsoleMessage[];
}

const LEVEL_LABEL: Record<ConsoleMessage["level"], string> = {
  log: "LOG",
  info: "INFO",
  warn: "WARN",
  error: "ERROR",
  debug: "DEBUG",
};

const LEVEL_CLASS: Record<ConsoleMessage["level"], string> = {
  log: "text-muted-foreground",
  info: "text-blue-400",
  warn: "text-yellow-400",
  error: "text-red-400",
  debug: "text-muted-foreground/70",
};

export function ConsoleOutput({ messages }: ConsoleOutputProps) {
  return (
    <ScrollArea className="flex-1 min-h-0 p-3 space-y-1.5 font-mono text-xs bg-[#0d1117] text-[#e6edf3]">
      {messages.length === 0 ? (
        <div className="text-muted-foreground/50 italic">
          No console output. Open an HTML/JS file and preview to see logs here.
        </div>
      ) : (
        messages.map((msg) => (
          <div
            key={msg.id}
            className="flex items-start gap-2 break-all whitespace-pre-wrap"
          >
            <span
              className={`flex shrink-0 w-12 text-[10px] font-bold uppercase ${LEVEL_CLASS[msg.level]}`}
            >
              {LEVEL_LABEL[msg.level]}
            </span>
            <span className="flex-1">{msg.text}</span>
          </div>
        ))
      )}
    </ScrollArea>
  );
}
