import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IGroup extends Document {
  workspaceId: mongoose.Types.ObjectId;
  name: string;
  description?: string;
  memberIds: mongoose.Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const groupSchema = new Schema<IGroup>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 60,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 300,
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

groupSchema.index({ workspaceId: 1, name: 1 }, { unique: true });
groupSchema.index({ workspaceId: 1, createdAt: -1 });

export const GroupModel: Model<IGroup> =
  (mongoose.models.Group as Model<IGroup> | undefined) ??
  mongoose.model<IGroup>("Group", groupSchema);