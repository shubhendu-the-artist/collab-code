import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { ProjectRole } from "@/types/domain";

export interface IInvitation extends Document {
  projectIds: mongoose.Types.ObjectId[];
  email: string;
  role: Exclude<ProjectRole, "owner">;
  token: string;
  invitedBy: mongoose.Types.ObjectId;
  acceptedBy?: mongoose.Types.ObjectId;
  acceptedAt?: Date;
  expiresAt: Date;
  isRevoked: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const invitationSchema = new Schema<IInvitation>(
  {
    projectIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "Project" }],
      required: true,
      validate: {
        validator: (projectIds: mongoose.Types.ObjectId[]) =>
          projectIds.length > 0,
        message: "An invitation must include at least one project",
      },
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    role: {
      type: String,
      enum: ["admin", "editor", "viewer"],
      required: true,
      default: "editor",
    },
    token: {
      type: String,
      required: true,
    },
    invitedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    acceptedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    acceptedAt: {
      type: Date,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

invitationSchema.index({ projectIds: 1, email: 1, isRevoked: 1 });
invitationSchema.index({ token: 1 }, { unique: true });
invitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const InvitationModel: Model<IInvitation> =
  (mongoose.models.Invitation as Model<IInvitation> | undefined) ??
  mongoose.model<IInvitation>("Invitation", invitationSchema);