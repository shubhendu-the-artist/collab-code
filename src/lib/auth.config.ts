import type { NextAuthConfig } from "next-auth";

export const authConfig: NextAuthConfig = {
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  pages: {
    signIn: "/login",
  },
  providers: [],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.name = user.name;
        token.email = user.email;
        token.avatarColor = user.avatarColor ?? "#38bdf8";
        token.avatar = (user as { avatar?: string | null }).avatar ?? null;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
        session.user.name = token.name ?? session.user.name ?? "Developer";
        session.user.email = token.email ?? session.user.email ?? "";
        session.user.avatarColor =
          typeof token.avatarColor === "string" ? token.avatarColor : "#38bdf8";
        (session.user as { avatar?: string | null }).avatar =
          typeof token.avatar === "string" ? token.avatar : null;
      }
      return session;
    },
  },
};
