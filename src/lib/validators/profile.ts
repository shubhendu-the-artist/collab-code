import { z } from "zod";

export const profileUpdateSchema = z.object({
  name: z.string().min(2, { message: "Name must be at least 2 characters" }).max(60),
  username: z.string().trim().toLowerCase().min(3).max(30).regex(/^[a-z0-9_-]+$/),
  avatar: z.string().url({ message: "Avatar must be a valid image URL" }).optional().nullable(),
});

export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
