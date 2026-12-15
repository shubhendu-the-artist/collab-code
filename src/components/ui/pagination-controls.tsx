"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PaginationControlsProps {
  page: number;
  pageSize: number;
  itemCount: number;
  hasPrev: boolean;
  hasNext: boolean;
  loading?: boolean;
  pageSizeOptions?: number[];
  onPrev: () => void;
  onNext: () => void;
  onPageSizeChange?: (nextSize: number) => void;
  className?: string;
}

export function PaginationControls({
  page,
  pageSize,
  itemCount,
  hasPrev,
  hasNext,
  loading = false,
  pageSizeOptions = [6, 9, 12, 24],
  onPrev,
  onNext,
  onPageSizeChange,
  className,
}: PaginationControlsProps) {
  return (
    <motion.nav
      aria-label="Pagination"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22 }}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/80 px-4 py-2.5 backdrop-blur-sm",
        className
      )}
    >
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span>
          Page <strong className="font-semibold text-foreground">{page}</strong>
          {itemCount > 0 ? (
            <>
              {" "}
              · Showing{" "}
              <strong className="font-medium text-foreground">{itemCount}</strong>{" "}
              {itemCount === 1 ? "item" : "items"}
            </>
          ) : null}
        </span>

        {onPageSizeChange ? (
          <label className="flex items-center gap-1.5">
            <span className="hidden sm:inline">Per page:</span>
            <select
              aria-label="Items per page"
              value={pageSize}
              disabled={loading}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-ring"
            >
              {pageSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasPrev || loading}
          onClick={onPrev}
        >
          <ChevronLeft className="size-3.5" />
          Previous
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasNext || loading}
          onClick={onNext}
        >
          Next
          <ChevronRight className="size-3.5" />
        </Button>
      </div>
    </motion.nav>
  );
}
