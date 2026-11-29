import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface User {
    id?: string;
    avatarColor?: string;
  }

  interface Session {
    user: {
      id: string;
      avatarColor: string;
    } & DefaultSession["user"];
  }
}
