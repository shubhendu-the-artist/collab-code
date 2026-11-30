import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IActivity extends Document {
  workspaceId: mongoose.Types.ObjectId;
  projectId?: mongoose.Types.ObjectId;
  actorId: mongoose.Types.ObjectId;
  action: string;
  targetType: "workspace" | "project" | "file" | "group" | "member" | "ai";
  targetId?: string;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const activitySchema = new Schema<IActivity>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      index: true,
    },
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    action: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    targetType: {
      type: String,
      enum: ["workspace", "project", "file", "group", "member", "ai"],
      required: true,
    },
    targetId: {
      type: String,
      trim: true,
      maxlength: 64,
    },
    summary: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    metadata: {
      type: Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
  }
);

activitySchema.index({ workspaceId: 1, createdAt: -1 });
activitySchema.index({ projectId: 1, createdAt: -1 });

export const ActivityModel: Model<IActivity> =
  (mongoose.models.Activity as Model<IActivity> | undefined) ??
  mongoose.model<IActivity>("Activity", activitySchema);
