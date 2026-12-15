import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "./auth.config";
import { connectToDatabase } from "./db";
import { verifyPassword } from "./password";
import { loginSchema } from "./validators/auth";
import { UserModel } from "@/models/user.model";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "Email & Password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const parsed = loginSchema.safeParse(credentials);
        if (!parsed.success) {
          return null;
        }

        await connectToDatabase();

        const user = await UserModel.findOne({ email: parsed.data.email }).select(
          "+passwordHash"
        );
        if (!user) {
          return null;
        }

        const isValid = await verifyPassword(
          parsed.data.password,
          user.passwordHash
        );
        if (!isValid) {
          return null;
        }

        await UserModel.updateOne(
          { _id: user._id },
          { $set: { lastActiveAt: new Date() } }
        );

        return {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          avatarColor: user.avatarColor,
          avatar: user.avatar,
        };
      },
    }),
  ],
});
