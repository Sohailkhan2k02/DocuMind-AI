
import { z } from "zod";
import { registerTool } from "../toolRegistry.js";
import { searchMemories } from "../memoryService.js";

registerTool({
  name: "search_memories",
  description:
    "Search the user's saved memories by keyword when they ask what you remember about a topic or when a specific saved fact is needed. Only return relevant matches.",
  schema: z.object({
    query: z.string().trim().min(1).max(200),
  }).strict(),
  timeoutMs: 10000,
  maxOutputChars: 8000,

  async execute({ query }) {
    const memories = await searchMemories({
      query,
      limit: 10,
    });

    return {
      success: true,
      count: memories.length,
      memories: memories.map((memory) => ({
        id: memory._id.toString(),
        category: memory.category,
        key: memory.key,
        value: memory.value,
        updatedAt: memory.updatedAt,
      })),
    };
  },
});
