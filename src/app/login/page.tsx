import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AuthForm } from "@/components/auth/auth-form";
import { LoadingState } from "@/components/feedback/loading-state";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Sign In",
};

async function LoginContent({
  searchParams,
}: {
  searchParams: PageProps<"/login">["searchParams"];
}) {
  const user = await getCurrentUser();
  const params = await searchParams;
  const rawCallback = params.callbackUrl;
  const callbackUrl = typeof rawCallback === "string" ? rawCallback : undefined;

  if (user) {
    redirect(
      callbackUrl && callbackUrl.startsWith("/") && !callbackUrl.startsWith("//")
        ? callbackUrl
        : "/"
    );
  }

  return <AuthForm mode="login" callbackUrl={callbackUrl} />;
}

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <Suspense fallback={<LoadingState label="Loading sign in..." />}>
      <LoginContent searchParams={props.searchParams} />
    </Suspense>
  );
}
