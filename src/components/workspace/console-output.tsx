"use client";

import * as React from "react";
import { ScrollArea } from "@/components/ui/scroll-area";

export interface ConsoleMessage {
  id: number;
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  source?: "browser" | "static-preview" | "webcontainer-preview" | "runtime" | "system";
  time: number;
}

interface ConsoleOutputProps {
  messages: ConsoleMessage[];
  emptyMessage?: string;
}

const SOURCE_LABEL: Record<NonNullable<ConsoleMessage["source"]>, string> = {
  browser: "BROWSER",
  "static-preview": "PREVIEW",
  "webcontainer-preview": "PREVIEW",
  runtime: "RUNTIME",
  system: "SYSTEM",
};

export function ConsoleOutput({
  messages,
  emptyMessage = "No console output yet.",
}: ConsoleOutputProps) {
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  return (
    <ScrollArea
      className="flex-1 min-h-0 p-3 space-y-1.5 font-mono text-xs bg-[#0d1117] text-[#e6edf3]"
    >
      <div ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="text-muted-foreground/50 italic">
            {emptyMessage}
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className="flex items-start gap-2 break-all whitespace-pre-wrap"
            >
              {msg.source ? (
                <span className="shrink-0 text-[10px] text-muted-foreground/60">
                  {SOURCE_LABEL[msg.source]}
                </span>
              ) : null}
              <span className="flex-1">{msg.text}</span>
            </div>
          ))
        )}
      </div>
    </ScrollArea>
  );
}
