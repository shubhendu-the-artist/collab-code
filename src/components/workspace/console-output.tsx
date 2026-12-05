"use client";

import * as React from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export interface ConsoleMessage {
  id: number;
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  source?:
    | "browser"
    | "static-preview"
    | "webcontainer-preview"
    | "runtime"
    | "system";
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
  const stickToBottomRef = React.useRef(true);

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 22,
    overscan: 15,
  });

  const handleScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 36;
  }, []);

  React.useEffect(() => {
    if (messages.length > 0 && stickToBottomRef.current) {
      virtualizer.scrollToIndex(messages.length - 1, { align: "end" });
    }
  }, [messages.length, virtualizer]);

  if (messages.length === 0) {
    return (
      <div className="flex-1 min-h-0 overflow-auto p-3 font-mono text-xs bg-[#0d1117] text-[#e6edf3]">
        <div className="text-muted-foreground/50 italic">{emptyMessage}</div>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      onScroll={handleScroll}
      className="flex-1 min-h-0 overflow-auto p-3 font-mono text-xs bg-[#0d1117] text-[#e6edf3]"
    >
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: "100%",
          position: "relative",
        }}
      >
        {virtualizer.getVirtualItems().map((virtualRow) => {
          const msg = messages[virtualRow.index];
          return (
            <div
              key={msg.id}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${virtualRow.start}px)`,
              }}
              className="flex items-start gap-2 py-0.5 break-all whitespace-pre-wrap"
            >
              {msg.source ? (
                <span className="shrink-0 text-[10px] text-muted-foreground/60">
                  {SOURCE_LABEL[msg.source]}
                </span>
              ) : null}
              <span
                className={`flex-1 ${
                  msg.level === "error"
                    ? "text-red-400"
                    : msg.level === "warn"
                      ? "text-amber-300"
                      : ""
                }`}
              >
                {msg.text}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
