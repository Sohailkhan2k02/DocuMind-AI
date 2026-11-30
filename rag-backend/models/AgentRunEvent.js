
import mongoose from "mongoose";

const agentRunEventSchema = new mongoose.Schema(
  {
    runId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AgentRun",
      required: true,
      index: true,
    },

    sequence: {
      type: Number,
      required: true,
    },

    eventType: {
      type: String,
      enum: [
        "graph_start",
        "node_start",
        "node_end",
        "tool_start",
        "tool_end",
        "model_usage",
        "error",
        "graph_end",
      ],
      required: true,
    },

    name: {
      type: String,
      required: true,
    },

    status: {
      type: String,
      enum: ["running", "succeeded", "failed"],
      default: null,
    },

    input: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    output: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    durationMs: {
      type: Number,
      default: null,
    },

    tokenUsage: {
      inputTokens: { type: Number, default: null },
      outputTokens: { type: Number, default: null },
      totalTokens: { type: Number, default: null },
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
  },
  { timestamps: true }
);

agentRunEventSchema.index(
  { runId: 1, sequence: 1 },
  { unique: true }
);

const AgentRunEvent =
  mongoose.models.AgentRunEvent ||
  mongoose.model("AgentRunEvent", agentRunEventSchema);

export default AgentRunEvent;
