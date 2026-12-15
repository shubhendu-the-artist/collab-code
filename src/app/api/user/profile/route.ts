import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireApiUser } from "@/lib/session";
import { UserModel } from "@/models/user.model";
import { profileUpdateSchema } from "@/lib/validators/profile";

export async function PATCH(request: Request) {
  const authResult = await requireApiUser();
  if (authResult.errorResponse) return authResult.errorResponse;
  const { user } = authResult;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const parsed = profileUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return NextResponse.json(
      { error: firstIssue?.message ?? "Invalid profile data" },
      { status: 400 }
    );
  }

  const { name, username, avatar } = parsed.data;

  await connectToDatabase();

  const existingByUsername = await UserModel.findOne({
    username,
    _id: { $ne: user.id },
  });
  if (existingByUsername) {
    return NextResponse.json(
      { error: "Username is already taken" },
      { status: 409 }
    );
  }

  const updated = await UserModel.findByIdAndUpdate(
    user.id,
    { $set: { name, username, avatar } },
    { new: true }
  );

  if (!updated) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json({
    id: updated._id.toString(),
    name: updated.name,
    username: updated.username,
    email: updated.email,
    avatarColor: updated.avatarColor,
    avatar: updated.avatar ?? null,
  });
}
