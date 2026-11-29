import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { WorkspaceRole } from "@/types/domain";

export type InvitationScope = "workspace" | "group" | "project";

export interface IInvitation extends Document {
  workspaceId: mongoose.Types.ObjectId;
  groupId?: mongoose.Types.ObjectId;
  projectId?: mongoose.Types.ObjectId;
  scope: InvitationScope;
  email: string;
  role: WorkspaceRole;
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
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    groupId: {
      type: Schema.Types.ObjectId,
      ref: "Group",
      index: true,
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      index: true,
    },
    scope: {
      type: String,
      enum: ["workspace", "group", "project"],
      required: true,
      default: "workspace",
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
      enum: ["owner", "admin", "developer", "viewer"],
      required: true,
      default: "developer",
    },
    token: {
      type: String,
      required: true,
      unique: true,
      index: true,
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
      index: true,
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

invitationSchema.index({ workspaceId: 1, email: 1, isRevoked: 1 });
invitationSchema.index({ token: 1 }, { unique: true });
invitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const InvitationModel: Model<IInvitation> =
  (mongoose.models.Invitation as Model<IInvitation> | undefined) ??
  mongoose.model<IInvitation>("Invitation", invitationSchema);