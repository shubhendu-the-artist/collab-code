import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { WorkspaceRole } from "@/types/domain";

export interface IWorkspace extends Document {
  name: string;
  slug: string;
  description?: string;
  ownerId: mongoose.Types.ObjectId;
  settings: {
    allowPublicProjects: boolean;
    defaultProjectRole: WorkspaceRole;
    requireApprovalForInvites: boolean;
  };
  memberIds: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const workspaceSchema = new Schema<IWorkspace>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 2,
      maxlength: 50,
      match: /^[a-z0-9-]+$/,
      index: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    settings: {
      allowPublicProjects: { type: Boolean, default: false },
      defaultProjectRole: {
        type: String,
        enum: ["owner", "admin", "developer", "viewer"],
        default: "developer",
      },
      requireApprovalForInvites: { type: Boolean, default: true },
    },
    memberIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
        index: true,
      },
    ],
  },
  {
    timestamps: true,
  }
);

workspaceSchema.index({ ownerId: 1, createdAt: -1 });
workspaceSchema.index({ memberIds: 1 });

export const WorkspaceModel: Model<IWorkspace> =
  (mongoose.models.Workspace as Model<IWorkspace> | undefined) ??
  mongoose.model<IWorkspace>("Workspace", workspaceSchema);