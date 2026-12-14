import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { registerSchema } from "@/lib/validators/auth";
import { pickAvatarColor, UserModel } from "@/models/user.model";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Database connection unavailable",
      },
      { status: 503 }
    );
  }

  const { name, username, email, password } = parsed.data;

  const existing = await UserModel.findOne({ email }).select("_id").lean();
  if (existing) {
    return NextResponse.json(
      { error: "An account with this email already exists" },
      { status: 409 }
    );
  }
  const existingUsername = await UserModel.findOne({ username }).select("_id").lean();
  if (existingUsername) {
    return NextResponse.json(
      { error: "That username is already taken" },
      { status: 409 }
    );
  }

  const passwordHash = await hashPassword(password);
  const avatarColor = pickAvatarColor(email);

  try {
    const created = await UserModel.create({
      name,
      username,
      email,
      passwordHash,
      avatarColor,
    });

    return NextResponse.json(
      {
        user: {
          id: created._id.toString(),
          name: created.name,
          email: created.email,
          avatarColor: created.avatarColor,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      return NextResponse.json(
        { error: "An account with this email already exists" },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: "Unable to register user right now" },
      { status: 500 }
    );
  }
}
