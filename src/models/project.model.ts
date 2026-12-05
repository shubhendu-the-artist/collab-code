 import mongoose, { Schema, type Document, type Model } from "mongoose";
import {
  PROJECT_TEMPLATE_IDS,
  type ProjectFramework,
  type ProjectLanguageVariant,
  type ProjectRuntimeConfig,
  type ProjectTemplateId,
} from "@/types/domain";

export interface IProject extends Document {
  workspaceId: mongoose.Types.ObjectId;
  groupId?: mongoose.Types.ObjectId;
  name: string;
  slug: string;
  description?: string;
  template: ProjectTemplateId;
  languageVariant: ProjectLanguageVariant;
  framework: ProjectFramework;
  isEmpty: boolean;
  aiGenerated: boolean;
  runtimeConfig: ProjectRuntimeConfig;
  settings: {
    isPublic: boolean;
    defaultBranch: string;
    enableAiAssistant: boolean;
    enableRealtimeCollab: boolean;
  };
  rootFolderId?: mongoose.Types.ObjectId;
  depsHash?: string;
  aiSummary?: string;
  aiSummaryHash?: string;
  aiSummaryUpdatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const projectSchema = new Schema<IProject>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
    },
    groupId: {
      type: Schema.Types.ObjectId,
      ref: "Group",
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
    template: {
      type: String,
      enum: PROJECT_TEMPLATE_IDS,
      default: "static-html",
    },
    languageVariant: {
      type: String,
      enum: ["js", "ts"],
      default: "js",
    },
    framework: {
      type: String,
      enum: ["static", "react", "vue", "nextjs", "express"],
      default: "static",
    },
    isEmpty: {
      type: Boolean,
      default: false,
    },
    aiGenerated: {
      type: Boolean,
      default: false,
    },
    runtimeConfig: {
      devCommand: { type: String, trim: true, maxlength: 120 },
      installCommand: { type: String, trim: true, maxlength: 120 },
      testCommand: { type: String, trim: true, maxlength: 120 },
      defaultPort: { type: Number, min: 0, max: 65535 },
      previewPath: { type: String, trim: true, maxlength: 200 },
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
    depsHash: {
      type: String,
      trim: true,
      maxlength: 64,
    },
    aiSummary: {
      type: String,
      maxlength: 12000,
    },
    aiSummaryHash: {
      type: String,
      trim: true,
      maxlength: 64,
    },
    aiSummaryUpdatedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

projectSchema.index({ workspaceId: 1, slug: 1 }, { unique: true });
projectSchema.index({ workspaceId: 1, updatedAt: -1 });
projectSchema.index({ workspaceId: 1, createdAt: -1 });
projectSchema.index({ groupId: 1, createdAt: -1 });

export const ProjectModel: Model<IProject> =
  (mongoose.models.Project as Model<IProject> | undefined) ??
  mongoose.model<IProject>("Project", projectSchema);
