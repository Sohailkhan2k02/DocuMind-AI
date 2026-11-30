
import mongoose from "mongoose";
import AgentRun from "../models/AgentRun.js";
import Conversation from "../models/Conversation.js";

export async function createAgentRun({
  conversationId,
  task,
  type = "chat",
  metadata = {},
}) {
  if (!mongoose.isValidObjectId(conversationId)) {
    throw new Error("A valid conversationId is required.");
  }

  if (typeof task !== "string" || !task.trim()) {
    throw new Error("A non-empty task is required.");
  }

  const conversation = await Conversation.findById(conversationId);

  if (!conversation) {
    throw new Error("Conversation not found.");
  }

  if (conversation.status !== "active") {
    throw new Error("Cannot start a run in an archived conversation.");
  }

  return AgentRun.create({
    conversationId: conversation._id,
    task: task.trim(),
    type,
    metadata,
    status: "queued",
  });
}

export async function startAgentRun(runId) {
  const run = await AgentRun.findOneAndUpdate(
    { _id: runId, status: "queued" },
    {
      $set: {
        status: "running",
        startedAt: new Date(),
        error: { code: null, message: null },
      },
    },
   { returnDocument: "after", runValidators: true }
  );

  if (!run) {
    throw new Error("Run not found or is not queued.");
  }

  return run;
}

export async function succeedAgentRun(runId, resultSummary = null) {
  const run = await AgentRun.findOneAndUpdate(
    { _id: runId, status: "running" },
    {
      $set: {
        status: "succeeded",
        resultSummary,
        completedAt: new Date(),
        error: { code: null, message: null },
      },
    },
    { returnDocument: "after", runValidators: true }
  );

  if (!run) {
    throw new Error("Run not found or is not running.");
  }

  return run;
}

export async function failAgentRun(runId, error) {
  const run = await AgentRun.findOneAndUpdate(
    { _id: runId, status: "running" },
    {
      $set: {
        status: "failed",
        completedAt: new Date(),
        error: {
          code: "AGENT_EXECUTION_FAILED",
          message: "The agent execution failed.",
        },
      },
    },
   { returnDocument: "after", runValidators: true }
  );

  if (!run) {
    throw new Error("Run not found or is not running.");
  }

  // Keep detailed errors in server logs only.
  if (error) {
    console.error("Agent run failed:", error.message ?? "Unknown error");
  }

  return run;
}
