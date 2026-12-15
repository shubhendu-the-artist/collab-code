import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { auth } from "./auth";
import type { SessionUser } from "@/types/domain";

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await auth();
  const user = session?.user;

  if (!user?.id || !user.email) {
    return null;
  }

  return {
    id: user.id,
    name: user.name ?? "Developer",
    email: user.email,
    avatarColor: user.avatarColor ?? "#38bdf8",
    avatar: (user as { avatar?: string | null }).avatar ?? null,
  };
}

export async function requirePageUser(
  callbackUrl = "/"
): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }
  return user;
}

export async function requireApiUser(): Promise<
  | { user: SessionUser; errorResponse: null }
  | { user: null; errorResponse: NextResponse }
> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      errorResponse: NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      ),
    };
  }
  return { user, errorResponse: null };
}
