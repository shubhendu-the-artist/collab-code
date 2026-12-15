import Link from "next/link";
import { Code2 } from "lucide-react";
import { APP_NAME } from "@/lib/constants";
import { cn } from "@/lib/utils";

interface DevSyncBrandProps {
  href?: string;
  subtitle?: string;
  compact?: boolean;
  className?: string;
}

export function DevSyncBrand({
  href = "/",
  subtitle,
  compact = false,
  className,
}: DevSyncBrandProps) {
  return (
    <Link
      href={href}
      className={cn(
        "group inline-flex items-center gap-2.5 text-foreground transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md",
        className
      )}
    >
      <span
        className={cn(
          "flex items-center justify-center rounded-lg border border-sky-400/30 bg-gradient-to-br from-sky-500/20 via-violet-500/20 to-emerald-500/20 text-sky-300 shadow-xs transition-transform group-hover:scale-105",
          compact ? "size-7" : "size-8"
        )}
      >
        <Code2 className={compact ? "size-4" : "size-4.5"} />
      </span>
      <span className="flex flex-col leading-none">
        <span
          className={cn(
            "gradient-text-brand font-bold tracking-tight",
            compact ? "text-sm" : "text-base"
          )}
        >
          {APP_NAME}
        </span>
        {subtitle ? (
          <span className="mt-0.5 text-[11px] text-muted-foreground">
            {subtitle}
          </span>
        ) : null}
      </span>
    </Link>
  );
}
