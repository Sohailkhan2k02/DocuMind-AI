
import mongoose from "mongoose";

const backgroundJobSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["research", "document_analysis","pdf_indexing"],
      required: true,
    },

    status: {
      type: String,
      enum: ["queued", "running", "succeeded", "failed"],
      default: "queued",
      required: true,
    },

    // Input required to execute the job.
    input: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },

    // Optional links to existing conversation and agent tracking.
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      default: null,
    },

    agentRunId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AgentRun",
      default: null,
    },

    // Execution output and error details.
    result: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    error: {
      type: String,
      default: null,
    },

    // Retry tracking.
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },

    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
      max: 5,
    },

    nextRunAt: {
      type: Date,
      default: Date.now,
    },

    // Worker ownership and crash recovery.
    lockedBy: {
      type: String,
      default: null,
    },

    lockedAt: {
      type: Date,
      default: null,
    },

    leaseExpiresAt: {
      type: Date,
      default: null,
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
  {
    timestamps: true,
  }
);

// Efficiently locate queued jobs that are ready to run.
backgroundJobSchema.index({
  status: 1,
  nextRunAt: 1,
  createdAt: 1,
});

// Efficiently find jobs belonging to a conversation.
backgroundJobSchema.index({
  conversationId: 1,
  createdAt: -1,
});

const BackgroundJob = mongoose.model(
  "BackgroundJob",
  backgroundJobSchema
);

export default BackgroundJob;
