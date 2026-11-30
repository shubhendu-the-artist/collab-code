import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IYjsDocument extends Document {
  projectId: mongoose.Types.ObjectId;
  fileId: mongoose.Types.ObjectId;
  docName: string;
  state: Buffer;
  version: number;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const yjsDocumentSchema = new Schema<IYjsDocument>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true,
      index: true,
    },
    fileId: {
      type: Schema.Types.ObjectId,
      ref: "ProjectFile",
      required: true,
      index: true,
    },
    docName: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    state: {
      type: Buffer,
      required: true,
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
  }
);

yjsDocumentSchema.index({ projectId: 1, fileId: 1 }, { unique: true });

export const YjsDocumentModel: Model<IYjsDocument> =
  (mongoose.models.YjsDocument as Model<IYjsDocument> | undefined) ??
  mongoose.model<IYjsDocument>("YjsDocument", yjsDocumentSchema);
