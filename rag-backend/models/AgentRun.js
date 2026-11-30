
import mongoose from "mongoose";

const agentRunSchema = new mongoose.Schema(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
      index: true,
    },
    task: {
      type: String,
      required: true,
      trim: true,
      maxlength: 20000,
    },
    type: {
      type: String,
      enum: ["chat", "rag", "tool", "agent", "scheduled"],
      default: "chat",
    },
    status: {
      type: String,
      enum: [
        "queued",
        "running",
        "succeeded",
        "failed",
        "cancelled",
      ],
      default: "queued",
    },
    resultSummary: {
      type: String,
      default: null,
      maxlength: 10000,
    },
    error: {
      code: { type: String, default: null },
      message: { type: String, default: null },
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

agentRunSchema.index({ conversationId: 1, createdAt: -1 });
agentRunSchema.index({ status: 1, createdAt: 1 });

const AgentRun =
  mongoose.models.AgentRun ||
  mongoose.model("AgentRun", agentRunSchema);

export default AgentRun;
