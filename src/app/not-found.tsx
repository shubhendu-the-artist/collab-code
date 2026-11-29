import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/feedback/empty-state";

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-lg border border-border bg-card">
        <EmptyState
          icon={FileQuestion}
          title="Page not found"
          description="The workspace or project route you requested does not exist or has moved."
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
