import mongoose, { Schema, type Document, type Model } from "mongoose";

export type FileNodeType = "file" | "folder";

export interface IProjectFile extends Document {
  projectId: mongoose.Types.ObjectId;
  parentId?: mongoose.Types.ObjectId;
  name: string;
  path: string;
  type: FileNodeType;
  language?: string;
  content: string;
  sizeBytes?: number;
  contentHash?: string;
  yjsDocId?: string;
  isDeleted: boolean;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const projectFileSchema = new Schema<IProjectFile>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
    },
    parentId: {
      type: Schema.Types.ObjectId,
      ref: "ProjectFile",
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 255,
    },
    path: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["file", "folder"],
      required: true,
    },
    language: {
      type: String,
      trim: true,
      maxlength: 30,
    },
    content: {
      type: String,
      default: "",
    },
    sizeBytes: {
      type: Number,
      min: 0,
    },
    contentHash: {
      type: String,
      trim: true,
      maxlength: 64,
    },
    yjsDocId: {
      type: String,
      trim: true,
      maxlength: 64,
      index: true,
      sparse: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
    },
  },
  {
    timestamps: true,
  }
);

projectFileSchema.index({ projectId: 1, path: 1 }, { unique: true });
projectFileSchema.index({ projectId: 1, parentId: 1, name: 1 });
projectFileSchema.index({ projectId: 1, isDeleted: 1, type: -1, name: 1 });
projectFileSchema.index({ projectId: 1, isDeleted: 1, path: 1 });

export const ProjectFileModel: Model<IProjectFile> =
  (mongoose.models.ProjectFile as Model<IProjectFile> | undefined) ??
  mongoose.model<IProjectFile>("ProjectFile", projectFileSchema);