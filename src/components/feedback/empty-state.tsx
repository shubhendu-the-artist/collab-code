import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-2 px-3 py-6" : "gap-3 px-6 py-10",
        className
      )}
    >
      <div
        className={cn(
          "flex items-center justify-center rounded-lg border border-border bg-secondary/70 text-muted-foreground",
          compact ? "size-9" : "size-11"
        )}
      >
        <Icon className={compact ? "size-4" : "size-5"} />
      </div>
      <div className="space-y-1 max-w-sm">
        <p className={cn("font-medium text-foreground", compact ? "text-xs" : "text-sm")}>
          {title}
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {description}
        </p>
      </div>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}
