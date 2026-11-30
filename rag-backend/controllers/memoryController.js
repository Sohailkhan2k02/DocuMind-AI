import mongoose from "mongoose";
import Memory from "../models/Memory.js";
import {
  getMemories,
  searchMemories,
  forgetMemory,
} from "../services/memoryService.js";
import {
  indexMemory,
  deleteMemoryVector,
} from "../services/memoryVectorService.js";

export async function listMemories(req, res, next) {
  try {
    const { search = "", category } = req.query;

    if (typeof search !== "string" || typeof category === "object") {
      return res.status(400).json({
        error: "Invalid search or category parameter.",
      });
    }

    const memories = search.trim()
      ? await searchMemories({ query: search.trim(), limit: 20 })
      : await getMemories({
          category: typeof category === "string" ? category : undefined,
          limit: 100,
        });

    return res.json({
      memories: memories.map((memory) => ({
        id: memory._id.toString(),
        category: memory.category,
        key: memory.key,
        value: memory.value,
        source: memory.source,
        updatedAt: memory.updatedAt,
        createdAt: memory.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
}

export async function updateMemory(req, res, next) {
  try {
    const { id } = req.params;
    const { category, key, value } = req.body ?? {};

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid memory ID." });
    }

    if (
      typeof category !== "string" ||
      !category.trim() ||
      typeof key !== "string" ||
      !key.trim() ||
      typeof value !== "string" ||
      !value.trim()
    ) {
      return res.status(400).json({
        error: "Category, key, and value are required.",
      });
    }

    const memory = await Memory.findOneAndUpdate(
      { _id: id, active: true },
      {
        $set: {
          category: category.trim().toLowerCase(),
          key: key.trim(),
          value: value.trim(),
        },
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!memory) {
      return res.status(404).json({
        error: "Active memory not found.",
      });
    }
    await indexMemory(memory);

    return res.json({
      message: "Memory updated successfully.",
      memory: {
        id: memory._id.toString(),
        category: memory.category,
        key: memory.key,
        value: memory.value,
        source: memory.source,
        updatedAt: memory.updatedAt,
        createdAt: memory.createdAt,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteMemory(req, res, next) {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ error: "Invalid memory ID." });
    }

    const memory = await forgetMemory(id);

    if (!memory || !memory.active) {
      return res.status(404).json({
        error: "Active memory not found.",
      });
    }
    await deleteMemoryVector(memory._id.toString());

    return res.json({
      message: "Memory forgotten successfully.",
      id: memory._id.toString(),
    });
  } catch (error) {
    next(error);
  }
}