import { Suspense } from "react";
import { redirect } from "next/navigation";
import { InvitationAcceptance } from "@/components/dashboard/invitation-acceptance";
import { LoadingState } from "@/components/feedback/loading-state";
import { getCurrentUser } from "@/lib/session";

async function InvitationPageContent({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const user = await getCurrentUser();
  if (!user) {
    const callbackUrl = `/invite/${encodeURIComponent(token)}`;
    redirect(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }
  return <InvitationAcceptance token={token} userEmail={user.email} />;
}

export default function InvitationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense fallback={<LoadingState label="Loading invitation..." />}>
      <InvitationPageContent params={params} />
    </Suspense>
  );
}
