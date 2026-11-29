import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IProject extends Document {
  workspaceId: mongoose.Types.ObjectId;
  groupId?: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  settings: {
    isPublic: boolean;
    defaultBranch: string;
    enableAiAssistant: boolean;
    enableRealtimeCollab: boolean;
  };
  rootFolderId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const projectSchema = new Schema<IProject>(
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
      lowercase: true,
      trim: true,
      minlength: 2,
      maxlength: 50,
      match: /^[a-z0-9-]+$/,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    settings: {
      isPublic: { type: Boolean, default: false },
      defaultBranch: { type: String, default: "main" },
      enableAiAssistant: { type: Boolean, default: true },
      enableRealtimeCollab: { type: Boolean, default: true },
    },
    rootFolderId: {
      type: Schema.Types.ObjectId,
      ref: "ProjectFile",
    },
  },
  {
    timestamps: true,
  }
);

projectSchema.index({ workspaceId: 1, slug: 1 }, { unique: true });
projectSchema.index({ workspaceId: 1, createdAt: -1 });
projectSchema.index({ groupId: 1, createdAt: -1 });

export const ProjectModel: Model<IProject> =
  (mongoose.models.Project as Model<IProject> | undefined) ??
  mongoose.model<IProject>("Project", projectSchema);