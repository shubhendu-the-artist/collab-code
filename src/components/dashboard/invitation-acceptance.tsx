"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, Users } from "lucide-react";
import { DevSyncBrand } from "@/components/layout/devsync-brand";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { ProjectRole } from "@/types/domain";

interface InvitationDetails {
  projects: Array<{ id: string; name: string; slug: string }>;
  email: string;
  role: ProjectRole;
  invitedBy: { name: string; email: string } | null;
  expiresAt: string;
}

interface InvitationAcceptanceProps {
  token: string;
  userEmail: string;
}

export function InvitationAcceptance({
  token,
  userEmail,
}: InvitationAcceptanceProps) {
  const router = useRouter();
  const [invitation, setInvitation] =
    React.useState<InvitationDetails | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [accepting, setAccepting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    void fetch(`/api/invitations/${encodeURIComponent(token)}`)
      .then(async (response) => {
        const body = (await response.json()) as {
          invitation?: InvitationDetails;
          error?: string;
        };
        if (!response.ok) throw new Error(body.error ?? "Unable to load invitation");
        if (active) setInvitation(body.invitation ?? null);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Unable to load invitation"
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const acceptInvitation = async () => {
    setAccepting(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/invitations/${encodeURIComponent(token)}`,
        { method: "POST" }
      );
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Unable to accept invitation");
      router.replace("/");
      router.refresh();
    } catch (acceptError) {
      setError(
        acceptError instanceof Error
          ? acceptError.message
          : "Unable to accept invitation"
      );
    } finally {
      setAccepting(false);
    }
  };

  const emailMatches =
    invitation?.email.toLowerCase() === userEmail.toLowerCase();

  return (
    <main className="flex min-h-screen items-center justify-center bg-background bg-ide-mesh bg-grid-subtle p-4">
      <Card className="w-full max-w-md overflow-hidden border-white/10 bg-card/90 shadow-2xl backdrop-blur-md">
        <div className="h-1 w-full bg-gradient-to-r from-emerald-400 via-sky-400 to-violet-400" />
        <CardHeader className="items-center text-center">
          <DevSyncBrand subtitle="Project invitation" />
          <div className="mt-4 flex size-12 items-center justify-center rounded-xl border border-violet-400/30 bg-gradient-to-br from-violet-500/20 to-sky-500/20 text-violet-300">
            {invitation ? (
              <Users className="size-5" />
            ) : (
              <Loader2 className="size-5 animate-spin" />
            )}
          </div>
          <CardTitle className="text-base">
            {loading
              ? "Checking invitation..."
              : invitation
                ? `Join ${invitation.projects.map((project) => project.name).join(", ")}`
                : "Invitation unavailable"}
          </CardTitle>
          <CardDescription>
            {invitation
              ? `You were invited as ${invitation.role} to the listed project${invitation.projects.length === 1 ? "" : "s"}.`
              : "The invitation may be expired, revoked, or invalid."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {invitation ? (
            <div className="rounded-md border border-border bg-background/60 p-3 text-xs text-muted-foreground">
              <p>
                Signed in as{" "}
                <span className="font-medium text-foreground">{userEmail}</span>
              </p>
              <p className="mt-1">
                Expires {new Date(invitation.expiresAt).toLocaleString()}
              </p>
            </div>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}
          {invitation && !emailMatches ? (
            <p role="alert" className="text-xs text-destructive">
              This invitation is for a different email address. Sign in with{" "}
              {invitation.email} to accept it.
            </p>
          ) : null}
          {invitation && emailMatches ? (
            <Button
              className="w-full"
              disabled={accepting || loading}
              onClick={() => void acceptInvitation()}
            >
              {accepting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <CheckCircle2 className="size-4" />
              )}
              {accepting ? "Accepting..." : "Accept invitation"}
            </Button>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
