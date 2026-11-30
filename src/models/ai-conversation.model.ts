import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IAIConversationEntry {
  role: "user" | "assistant";
  content: string;
  proposalId?: string;
  createdAt: Date;
}

export interface IAIConversationProposal {
  proposalId: string;
  summary: string;
  planSteps: string[];
  fileChanges: Array<{
    id: string;
    action: "create" | "edit" | "delete";
    path: string;
    language?: string;
    previousContent: string;
    proposedContent: string;
    reason?: string;
    status: "pending" | "accepted" | "rejected" | "applied" | "error";
  }>;
  commands: Array<{
    id: string;
    tool: "install_package" | "run_command" | "run_tests";
    command: string;
    args: string[];
    packages?: string[];
    reason?: string;
    status: "pending" | "approved" | "rejected" | "running" | "completed" | "failed";
  }>;
  status: "pending" | "approved" | "rejected" | "applied";
  createdAt: Date;
}

export interface IAIConversation extends Document {
  workspaceId: mongoose.Types.ObjectId;
  projectId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  title: string;
  entries: IAIConversationEntry[];
  proposals: IAIConversationProposal[];
  createdAt: Date;
  updatedAt: Date;
}

const aiProposalFileChangeSchema = new Schema(
  {
    id: { type: String, required: true },
    action: { type: String, enum: ["create", "edit", "delete"], required: true },
    path: { type: String, required: true },
    language: { type: String },
    previousContent: { type: String, default: "" },
    proposedContent: { type: String, default: "" },
    reason: { type: String },
    status: {
      type: String,
      enum: ["pending", "accepted", "rejected", "applied", "error"],
      default: "pending",
    },
  },
  { _id: false }
);

const aiProposalCommandSchema = new Schema(
  {
    id: { type: String, required: true },
    tool: {
      type: String,
      enum: ["install_package", "run_command", "run_tests"],
      required: true,
    },
    command: { type: String, required: true },
    args: { type: [String], default: [] },
    packages: { type: [String] },
    reason: { type: String },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "running", "completed", "failed"],
      default: "pending",
    },
  },
  { _id: false }
);

const aiProposalSchema = new Schema<IAIConversationProposal>(
  {
    proposalId: { type: String, required: true },
    summary: { type: String, required: true },
    planSteps: { type: [String], default: [] },
    fileChanges: { type: [aiProposalFileChangeSchema], default: [] },
    commands: { type: [aiProposalCommandSchema], default: [] },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "applied"],
      default: "pending",
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const aiConversationSchema = new Schema<IAIConversation>(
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
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 120,
      default: "Project Assistant",
    },
    entries: [
      {
        role: { type: String, enum: ["user", "assistant"], required: true },
        content: { type: String, required: true, maxlength: 50000 },
        proposalId: { type: String, trim: true, maxlength: 64 },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    proposals: {
      type: [aiProposalSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

aiConversationSchema.index({ projectId: 1, userId: 1, updatedAt: -1 });

export const AIConversationModel: Model<IAIConversation> =
  (mongoose.models.AIConversation as Model<IAIConversation> | undefined) ??
  mongoose.model<IAIConversation>("AIConversation", aiConversationSchema);
