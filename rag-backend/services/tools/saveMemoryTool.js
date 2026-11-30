
import { z } from "zod";
import { registerTool } from "../toolRegistry.js";
import { saveMemory } from "../memoryService.js";

registerTool({
  name: "save_memory",
  description:
    "Save or update a fact or preference when the user explicitly asks you to remember it. Use a concise category and stable key. Do not save secrets, passwords, authentication tokens, or sensitive personal information.",
  schema: z.object({
    category: z.string().trim().min(1).max(50),
    key: z.string().trim().min(1).max(150),
    value: z.string().trim().min(1).max(2000),
  }).strict(),
  timeoutMs: 10000,
  maxOutputChars: 2000,

  async execute({ category, key, value }) {
    const memory = await saveMemory({
      category,
      key,
      value,
      source: "user",
    });

    return {
      success: true,
      message: "Memory saved successfully.",
      memory: {
        id: memory._id.toString(),
        category: memory.category,
        key: memory.key,
        value: memory.value,
      },
    };
  },
});
