"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { AlertCircle, ArrowRight, Loader2, Lock, Mail, User } from "lucide-react";
import { DevSyncBrand } from "@/components/layout/devsync-brand";
import { Button } from "@/components/ui/button";
import { FadeIn } from "@/components/ui/motion";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { loginSchema, registerSchema } from "@/lib/validators/auth";

interface AuthFormProps {
  mode: "login" | "register";
  callbackUrl?: string;
}

function sanitizeCallbackUrl(raw?: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/";
  }
  return raw;
}

export function AuthForm({ mode, callbackUrl }: AuthFormProps) {
  const router = useRouter();
  const safeRedirect = sanitizeCallbackUrl(callbackUrl);

  const [name, setName] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const isRegister = mode === "register";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (isRegister) {
      const parsed = registerSchema.safeParse({ name, username, email, password });
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        setError(firstIssue?.message ?? "Please check your registration details.");
        return;
      }

      setSubmitting(true);
      try {
        const response = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed.data),
        });

        const payload = (await response.json()) as { error?: string };
        if (!response.ok) {
          setError(payload.error ?? "Unable to create account.");
          return;
        }

        const loginResult = await signIn("credentials", {
          email: parsed.data.email,
          password: parsed.data.password,
          redirect: false,
        });

        if (loginResult?.error) {
          router.push("/login");
          return;
        }

        router.push(safeRedirect);
        router.refresh();
      } catch {
        setError("Network error while creating your account.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setError(firstIssue?.message ?? "Enter a valid email and password.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await signIn("credentials", {
        email: parsed.data.email,
        password: parsed.data.password,
        redirect: false,
      });

      if (result?.error) {
        setError("Invalid email or password.");
        return;
      }

      router.push(safeRedirect);
      router.refresh();
    } catch {
      setError("Unable to sign in right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background bg-ide-mesh bg-grid-subtle p-4">
      <FadeIn className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <DevSyncBrand subtitle="Collaborative AI IDE" />
        </div>

        <Card className="overflow-hidden border-white/10 bg-card/90 shadow-2xl shadow-sky-950/30 backdrop-blur-md">
          <div className="h-1 w-full bg-gradient-to-r from-sky-400 via-violet-400 to-emerald-400" />
          <CardHeader>
            <CardTitle className="text-base">
              {isRegister ? "Create your DevSync account" : "Sign in to DevSync"}
            </CardTitle>
            <CardDescription>
              {isRegister
                ? "Collaborate on code in real time with integrated chat and Nemotron AI."
                : "Access your projects and live coding sessions."}
            </CardDescription>
          </CardHeader>

          <form onSubmit={handleSubmit}>
            <CardContent className="space-y-4">
              {error ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-red-300"
                >
                  <AlertCircle className="size-4 shrink-0 text-red-400 mt-0.5" />
                  <span>{error}</span>
                </div>
              ) : null}

              {isRegister ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor="name"
                    className="block text-xs font-medium text-foreground"
                  >
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      required
                      disabled={submitting}
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Ada Lovelace"
                      className="pl-8"
                    />
                  </div>
                </div>
              ) : null}

              {isRegister ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor="username"
                    className="block text-xs font-medium text-foreground"
                  >
                    Username
                  </label>
                  <Input
                    id="username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    required
                    minLength={3}
                    maxLength={30}
                    disabled={submitting}
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="ada-lovelace"
                  />
                </div>
              ) : null}

              <div className="space-y-1.5">
                <label
                  htmlFor="email"
                  className="block text-xs font-medium text-foreground"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    disabled={submitting}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@company.dev"
                    className="pl-8"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="password"
                  className="block text-xs font-medium text-foreground"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="password"
                    name="password"
                    type="password"
                    autoComplete={isRegister ? "new-password" : "current-password"}
                    required
                    minLength={8}
                    disabled={submitting}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Minimum 8 characters"
                    className="pl-8"
                  />
                </div>
              </div>
            </CardContent>

            <CardFooter className="flex flex-col gap-3">
              <Button
                type="submit"
                className="w-full bg-gradient-to-r from-sky-400 to-indigo-400 text-slate-950 font-semibold hover:from-sky-300 hover:to-indigo-300 shadow-md shadow-sky-500/15"
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {isRegister ? "Creating account..." : "Signing in..."}
                  </>
                ) : (
                  <>
                    <span>{isRegister ? "Create Account" : "Sign In"}</span>
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                {isRegister ? (
                  <>
                    Already have an account?{" "}
                    <Link
                      href={
                        safeRedirect !== "/"
                          ? `/login?callbackUrl=${encodeURIComponent(safeRedirect)}`
                          : "/login"
                      }
                      className="text-primary hover:underline font-medium"
                    >
                      Sign in
                    </Link>
                  </>
                ) : (
                  <>
                    New to DevSync?{" "}
                    <Link
                      href={
                        safeRedirect !== "/"
                          ? `/register?callbackUrl=${encodeURIComponent(safeRedirect)}`
                          : "/register"
                      }
                      className="text-primary hover:underline font-medium"
                    >
                      Create an account
                    </Link>
                  </>
                )}
              </p>
            </CardFooter>
          </form>
        </Card>
      </FadeIn>
    </div>
  );
}
