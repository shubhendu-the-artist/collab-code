"use client";

import { useEffect } from "react";
import { ErrorState } from "@/components/feedback/error-state";

export default function GlobalSegmentError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  const message =
    error instanceof Error
      ? error.message
      : "An unexpected error occurred while rendering this page.";

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md">
        <ErrorState
          title="Application error"
          description={message}
          onRetry={() => retry()}
        />
      </div>
    </div>
  );
}
