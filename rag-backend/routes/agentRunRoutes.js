
import express from "express";
import mongoose from "mongoose";
import AgentRun from "../models/AgentRun.js";
import Conversation from "../models/Conversation.js";
import AgentRunEvent from "../models/AgentRunEvent.js";

const router = express.Router();

const validId = (id) => mongoose.isValidObjectId(id);

// List runs for a conversation
router.get("/conversation/:conversationId", async (req, res, next) => {
  try {
    const { conversationId } = req.params;

    if (!validId(conversationId)) {
      return res.status(400).json({ error: "Invalid conversation ID." });
    }

    const conversationExists = await Conversation.exists({
      _id: conversationId,
    });

    if (!conversationExists) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit, 10) || 20, 1),
      100
    );

    const runs = await AgentRun.find({ conversationId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();

    return res.json({ runs });
  } catch (error) {
    next(error);
  }
});

// GET /api/agent-runs/:runId/events
router.get("/:runId/events", async (req, res) => {
  try {
    const { runId } = req.params;

    // Confirm that this execution exists.
    const run = await AgentRun.findById(runId).lean();

    if (!run) {
      return res.status(404).json({
        error: "Agent run not found.",
      });
    }

    // Return events in their execution sequence.
    const events = await AgentRunEvent.find({ runId: run._id })
      .sort({ sequence: 1 })
      .lean();

    return res.json({
      runId: run._id.toString(),
      status: run.status,
      events,
    });
  } catch (error) {
    console.error(
      "[AGENT RUN EVENTS ERROR]",
      error.message
    );

    return res.status(500).json({
      error: "Failed to fetch agent execution events.",
    });
  }
});

// Get a single run
router.get("/:runId", async (req, res, next) => {
  try {
    if (!validId(req.params.runId)) {
      return res.status(400).json({ error: "Invalid run ID." });
    }

    const run = await AgentRun.findById(req.params.runId).lean();

    if (!run) {
      return res.status(404).json({ error: "Run not found." });
    }

    return res.json({ run });
  } catch (error) {
    next(error);
  }
});

export default router;
