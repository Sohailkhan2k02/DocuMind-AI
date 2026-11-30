
import Memory from "../models/Memory.js";
import {
  indexMemory,
  deleteMemoryVector,
  searchMemoryVectors,
} from "./memoryVectorService.js";


export async function saveMemory({
  category,
  key,
  value,
  source = "user",
}) {
  if (
    typeof category !== "string" ||
    !category.trim() ||
    typeof key !== "string" ||
    !key.trim() ||
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new Error("Memory category, key, and value are required.");
  }

  const memory = await Memory.findOneAndUpdate(
    {
      category: category.trim().toLowerCase(),
      key: key.trim(),
    },
    {
      $set: {
        value: value.trim(),
        source,
        active: true,
      },
    },
    {
      upsert: true,
      returnDocument: "after",
      runValidators: true,
      setDefaultsOnInsert: true,
    }
  );

  try {
    await indexMemory(memory);
  } catch (error) {
    console.error("[MEMORY VECTOR INDEX ERROR]", {
      memoryId: memory._id.toString(),
      message: error.message,
    });
  }

  return memory;
}


export async function debugActiveMemories() {
  const memories = await Memory.find(
    { active: true },
    { category: 1, key: 1, value: 1, active: 1 }
  )
    .sort({ updatedAt: -1 })
    .limit(30)
    .lean();

  console.dir(memories, { depth: null });
}




export async function getRelevantMemories({
  query,
  limit = 8,
} = {}) {
  if (typeof query !== "string" || !query.trim()) {
    return [];
  }

  const matches = await searchMemoryVectors(query, limit);

  if (!matches.length) {
    console.log("[MEMORY RETRIEVAL]", {
      query,
      candidateCount: 0,
    });
    return [];
  }

  const memoryIds = matches.map((match) => match.memoryId);

  const memories = await Memory.find({
    _id: { $in: memoryIds },
    active: true,
  }).lean();

  // MongoDB remains authoritative; preserve Qdrant's ranking.
  const memoriesById = new Map(
    memories.map((memory) => [memory._id.toString(), memory])
  );

  const rankedMemories = matches
    .map((match) => {
      const memory = memoriesById.get(match.memoryId);

      if (!memory) return null;

      return {
        ...memory,
        relevanceScore: match.score,
      };
    })
    .filter(Boolean);

  console.log(
    "[MEMORY RETRIEVAL SCORES]",
    rankedMemories.map((memory) => ({
      category: memory.category,
      key: memory.key,
      score: memory.relevanceScore,
    }))
  );

  return rankedMemories;
}



export async function searchMemories({ query, limit = 10 }) {
  if (typeof query !== "string" || !query.trim()) {
    throw new Error("A search query is required.");
  }

  // Escape regex metacharacters so the input is treated as plain text.
  const escapedQuery = query
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const regex = new RegExp(escapedQuery, "i");

  return Memory.find({
    active: true,
    $or: [
      { category: regex },
      { key: regex },
      { value: regex },
    ],
  })
    .sort({ updatedAt: -1 })
    .limit(Math.min(Math.max(limit, 1), 20))
    .lean();
}


export async function getMemories({
  category,
  limit = 50,
} = {}) {
  const filter = { active: true };

  if (category) {
    filter.category = category.trim().toLowerCase();
  }

  return Memory.find(filter)
    .sort({ updatedAt: -1 })
    .limit(Math.min(Math.max(limit, 1), 100))
    .lean();
}

export async function forgetMemory(memoryId) {
  const memory = await Memory.findByIdAndUpdate(
    memoryId,
    { $set: { active: false } },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  return memory;
}
