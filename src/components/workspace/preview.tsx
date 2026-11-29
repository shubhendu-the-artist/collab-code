"use client";

import * as React from "react";
import { RefreshCw, Loader2, WifiOff, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";

interface PreviewProps {
  html: string | null;
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export function Preview({ html, isLoading, error, onRefresh }: PreviewProps) {
  const iframeRef = React.useRef<HTMLIFrameElement>(null);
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
          <Button variant="outline" size="sm" onClick={onRefresh}>
            <RefreshCw className="size-3.5 mr-1.5" />
            Refresh
          </Button>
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
          <div className="flex gap-2 justify-center">
            <Button variant="outline" size="sm" onClick={onRefresh}>
              <RefreshCw className="size-3.5 mr-1.5" />
              Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-background">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-3 bg-card/50 text-xs">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-green-500" />
            Live Preview
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={onRefresh} title="Refresh">
            <RefreshCw className="size-3.5" />
          </Button>
        </div>
      </div>
      <div className="flex-1 relative min-h-0">
        <iframe
          ref={iframeRef}
          srcDoc={html ?? undefined}
          className="w-full h-full border-0"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-top-navigation-by-user-activation"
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