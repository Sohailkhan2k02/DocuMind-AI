
import { createHash } from "node:crypto";
import { qdrant, MEMORY_COLLECTION_NAME } from "../config/clients.js";
import { embedText } from "./pdfService.js";

// Generate a deterministic UUID accepted by Qdrant.
// The same MongoDB memory ID always maps to the same Qdrant point.
function getPointId(memoryId) {
  const bytes = createHash("sha256")
    .update(memoryId.toString())
    .digest()
    .subarray(0, 16);

  // Set UUID version 5 and RFC 4122 variant bits.
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = bytes.toString("hex");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

function memoryToText(memory) {
  return [
    `Category: ${memory.category}`,
    `Memory key: ${memory.key}`,
    `Memory value: ${memory.value}`,
  ].join("\n");
}

export async function indexMemory(memory) {
  if (!memory?._id || !memory.category || !memory.key || !memory.value) {
    throw new Error("A complete memory record is required for indexing.");
  }

  const memoryId = memory._id.toString();
  const text = memoryToText(memory);
  const vector = await embedText(text);

  await qdrant.upsert(MEMORY_COLLECTION_NAME, {
    wait: true,
    points: [
      {
        id: getPointId(memoryId),
        vector,
        payload: {
          memoryId,
          category: memory.category,
          key: memory.key,
          text,
        },
      },
    ],
  });

  return { memoryId };
}

export async function deleteMemoryVector(memoryId) {
  await qdrant.delete(MEMORY_COLLECTION_NAME, {
    wait: true,
    points: [getPointId(memoryId)],
  });
}

export async function searchMemoryVectors(query, limit = 8) {
  if (typeof query !== "string" || !query.trim()) {
    return [];
  }

  const vector = await embedText(query.trim());

  const response = await qdrant.query(MEMORY_COLLECTION_NAME, {
    query: vector,
    limit: Math.min(Math.max(limit, 1), 20),
    with_payload: true,
    with_vector: false,
  });

  return (response.points ?? []).map((point) => ({
    memoryId: point.payload?.memoryId,
    score: point.score,
  })).filter((point) => point.memoryId);
}
