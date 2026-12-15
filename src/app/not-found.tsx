import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/feedback/empty-state";

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background bg-ide-mesh bg-grid-subtle p-6">
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-white/10 bg-card/90 shadow-2xl backdrop-blur-md">
        <div className="h-1 w-full bg-gradient-to-r from-rose-400 via-amber-400 to-sky-400" />
        <EmptyState
          icon={FileQuestion}
          title="Page not found"
          description="The project route you requested does not exist or has moved."
          action={
            <Button asChild size="sm">
              <Link href="/">Return to Dashboard</Link>
            </Button>
          }
        />
      </div>
    </div>
  );
}
