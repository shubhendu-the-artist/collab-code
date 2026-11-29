import { Suspense } from "react";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AuthForm } from "@/components/auth/auth-form";
import { LoadingState } from "@/components/feedback/loading-state";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Create Account",
};

async function RegisterContent({
  searchParams,
}: {
  searchParams: PageProps<"/register">["searchParams"];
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

  return <AuthForm mode="register" callbackUrl={callbackUrl} />;
}

export default function RegisterPage(props: PageProps<"/register">) {
  return (
    <Suspense fallback={<LoadingState label="Loading registration..." />}>
      <RegisterContent searchParams={props.searchParams} />
    </Suspense>
  );
}
