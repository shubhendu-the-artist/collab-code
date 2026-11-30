"use client";

import * as React from "react";
import { Loader2, WifiOff, Terminal } from "lucide-react";

interface PreviewProps {
  html: string | null;
  isLoading: boolean;
  error: string | null;
  frameRef?: React.RefObject<HTMLIFrameElement | null>;
}

export function Preview({
  html,
  isLoading,
  error,
  frameRef,
}: PreviewProps) {
  const [iframeError, setIframeError] = React.useState(false);

  const handleIframeLoad = () => {
    setIframeError(false);
  };

  const handleIframeError = () => {
    setIframeError(true);
  };

  if (!html && !isLoading && !error) {
    return (
      <div className="flex h-full items-center justify-center bg-muted/30 p-6">
        <div className="text-center space-y-4">
          <Terminal className="size-12 text-muted-foreground mx-auto" />
          <div>
            <p className="text-sm font-medium text-foreground">No Preview Available</p>
            <p className="text-xs text-muted-foreground mt-1">
              Open an HTML/JS file and hit Run to see your project preview here.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center bg-muted/30 p-6">
        <div className="text-center space-y-3">
          <Loader2 className="size-8 text-primary animate-spin mx-auto" />
          <p className="text-sm font-medium text-foreground">Starting preview...</p>
          <p className="text-xs text-muted-foreground">Please wait while the preview renders.</p>
        </div>
      </div>
    );
  }

  if (error || iframeError) {
    return (
      <div className="flex h-full items-center justify-center bg-muted/30 p-6">
        <div className="text-center space-y-4">
          <WifiOff className="size-12 text-destructive mx-auto" />
          <div>
            <p className="text-sm font-medium text-foreground">Preview Unavailable</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-xs">
              {error ?? "Failed to load preview."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full min-h-0 bg-background">
      <iframe
        ref={frameRef}
        srcDoc={html ?? undefined}
        className="w-full h-full border-0"
        sandbox="allow-scripts allow-forms allow-popups"
        onLoad={handleIframeLoad}
        onError={handleIframeError}
        title="Project Preview"
      />
      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/80 z-10">
          <Loader2 className="size-8 text-primary animate-spin" />
        </div>
      )}
    </div>
  );
}

interface PreviewController {
  setHtml: (html: string | null) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  refresh: () => void;
}

export function usePreviewController(): PreviewController & { html: string | null; isLoading: boolean; error: string | null } {
  const [html, setHtml] = React.useState<string | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const refresh = React.useCallback(() => {
    setIsLoading(true);
    setError(null);
    // The parent component should handle actual refresh logic
  }, []);

  return { html, isLoading, error, setHtml, setLoading: setIsLoading, setError, refresh };
}