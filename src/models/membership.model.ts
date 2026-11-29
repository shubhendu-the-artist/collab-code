import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { WorkspaceRole } from "@/types/domain";

export interface IMembership extends Document {
  userId: mongoose.Types.ObjectId;
  workspaceId: mongoose.Types.ObjectId;
  groupId?: mongoose.Types.ObjectId;
  role: WorkspaceRole;
  joinedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const membershipSchema = new Schema<IMembership>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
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
    role: {
      type: String,
      enum: ["owner", "admin", "developer", "viewer"],
      required: true,
      default: "developer",
    },
    joinedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

membershipSchema.index(
  { userId: 1, workspaceId: 1, groupId: 1 },
  { unique: true, sparse: true }
);
membershipSchema.index({ workspaceId: 1, role: 1 });
membershipSchema.index({ groupId: 1, role: 1 });

export const MembershipModel: Model<IMembership> =
  (mongoose.models.Membership as Model<IMembership> | undefined) ??
  mongoose.model<IMembership>("Membership", membershipSchema);