import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IMessageReaction {
  emoji: string;
  userIds: mongoose.Types.ObjectId[];
}

export interface IMessage extends Document {
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  senderId: mongoose.Types.ObjectId;
  content: string;
  codeSnippet?: {
    code: string;
    language: string;
    filePath?: string;
  };
  replyToId?: mongoose.Types.ObjectId;
  reactions: IMessageReaction[];
  isEdited: boolean;
  deletedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const reactionSchema = new Schema<IMessageReaction>(
  {
    emoji: {
      type: String,
      required: true,
      trim: true,
      maxlength: 16,
    },
    userIds: [
      {
        type: Schema.Types.ObjectId,
        ref: "User",
      },
    ],
  },
  { _id: false }
);

const messageSchema = new Schema<IMessage>(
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
      required: true,
      index: true,
    },
    senderId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000,
    },
    codeSnippet: {
      code: { type: String, maxlength: 20000 },
      language: { type: String, trim: true, maxlength: 40 },
      filePath: { type: String, trim: true, maxlength: 512 },
    },
    replyToId: {
      type: Schema.Types.ObjectId,
      ref: "Message",
      index: true,
    },
    reactions: {
      type: [reactionSchema],
      default: [],
    },
    isEdited: {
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

messageSchema.index({ projectId: 1, createdAt: -1 });

export const MessageModel: Model<IMessage> =
  (mongoose.models.Message as Model<IMessage> | undefined) ??
  mongoose.model<IMessage>("Message", messageSchema);
