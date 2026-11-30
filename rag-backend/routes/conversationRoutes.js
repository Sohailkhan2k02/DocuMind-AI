
import express from "express";
import mongoose from "mongoose";
import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";

const router = express.Router();

const isValidId = (id) => mongoose.isValidObjectId(id);

// Create conversation
router.post("/", async (req, res, next) => {
  try {
    const title =
      typeof req.body?.title === "string" && req.body.title.trim()
        ? req.body.title.trim()
        : "New conversation";

    const conversation = await Conversation.create({ title });

    return res.status(201).json({ conversation });
  } catch (error) {
    next(error);
  }
});

// List conversations
router.get("/", async (req, res, next) => {
  try {
    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit, 10) || 20, 1),
      100
    );

    const conversations = await Conversation.find()
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean();

    return res.json({ conversations });
  } catch (error) {
    next(error);
  }
});

// Get one conversation and its latest messages
router.get("/:id", async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation ID." });
    }

    const conversation = await Conversation.findById(req.params.id).lean();

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    const messages = await Message.find({
      conversationId: conversation._id,
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(100)
      .lean();

    return res.json({
      conversation,
      messages: messages.reverse(),
    });
  } catch (error) {
    next(error);
  }
});

// Rename or archive
router.patch("/:id", async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation ID." });
    }

    const updates = {};

    if (typeof req.body?.title === "string") {
      const title = req.body.title.trim();

      if (!title || title.length > 200) {
        return res.status(400).json({
          error: "Title must contain 1–200 characters.",
        });
      }

      updates.title = title;
    }

    if (req.body?.status !== undefined) {
      if (!["active", "archived"].includes(req.body.status)) {
        return res.status(400).json({ error: "Invalid conversation status." });
      }

      updates.status = req.body.status;
    }

    if (!Object.keys(updates).length) {
      return res.status(400).json({
        error: "Provide a valid title or status.",
      });
    }

    const conversation = await Conversation.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    return res.json({ conversation });
  } catch (error) {
    next(error);
  }
});

// Delete conversation and its messages
router.delete("/:id", async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation ID." });
    }

    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    await Message.deleteMany({ conversationId: conversation._id });
    await conversation.deleteOne();

    return res.json({ message: "Conversation deleted successfully." });
  } catch (error) {
    next(error);
  }
});

// Get message history with pagination
router.get("/:id/messages", async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation ID." });
    }

    const conversationExists = await Conversation.exists({
      _id: req.params.id,
    });

    if (!conversationExists) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit, 10) || 50, 1),
      100
    );

    const messages = await Message.find({
      conversationId: req.params.id,
    })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .lean();

    return res.json({ messages: messages.reverse() });
  } catch (error) {
    next(error);
  }
});

// Save a message
router.post("/:id/messages", async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation ID." });
    }

    const { role, content, sources, metadata } = req.body ?? {};

    if (!["user", "assistant", "system", "tool"].includes(role)) {
      return res.status(400).json({ error: "Invalid message role." });
    }

    if (
      typeof content !== "string" ||
      !content.trim() ||
      content.length > 200000
    ) {
      return res.status(400).json({
        error: "Message content must contain 1–200000 characters.",
      });
    }

    if (sources !== undefined && !Array.isArray(sources)) {
      return res.status(400).json({ error: "Sources must be an array." });
    }

    if (
      metadata !== undefined &&
      (metadata === null ||
        typeof metadata !== "object" ||
        Array.isArray(metadata))
    ) {
      return res.status(400).json({ error: "Metadata must be an object." });
    }

    const conversation = await Conversation.findById(req.params.id);

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    const message = await Message.create({
      conversationId: conversation._id,
      role,
      content: content.trim(),
      sources: sources ?? [],
      metadata: metadata ?? {},
    });

    conversation.messageCount += 1;
    conversation.lastMessageAt = message.createdAt;
    await conversation.save();

    return res.status(201).json({ message });
  } catch (error) {
    next(error);
  }
});

export default router;
