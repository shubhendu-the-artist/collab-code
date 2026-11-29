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
        "inline-flex items-center gap-2.5 text-foreground hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md",
        className
      )}
    >
      <span
        className={cn(
          "flex items-center justify-center rounded-md border border-primary/30 bg-primary/15 text-primary",
          compact ? "size-7" : "size-8"
        )}
      >
        <Code2 className={compact ? "size-4" : "size-4.5"} />
      </span>
      <span className="flex flex-col leading-none">
        <span className={cn("font-semibold tracking-tight", compact ? "text-sm" : "text-base")}>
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
