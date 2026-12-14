import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { ProjectRole } from "@/types/domain";

export interface IMembership extends Document {
  userId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  role: ProjectRole;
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
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ["owner", "admin", "editor", "viewer"],
      required: true,
      default: "editor",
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

membershipSchema.index({ userId: 1, projectId: 1 }, { unique: true });
membershipSchema.index({ projectId: 1, role: 1 });

export const MembershipModel: Model<IMembership> =
  (mongoose.models.Membership as Model<IMembership> | undefined) ??
  mongoose.model<IMembership>("Membership", membershipSchema);