
import { z } from "zod";
import { registerTool } from "../toolRegistry.js";
import { forgetMemory } from "../memoryService.js";

registerTool({
  name: "forget_memory",
  description:
    "Forget a specific saved memory when the user explicitly asks you to forget it. First search memories to identify the correct record, then pass that exact memory ID. Never guess an ID or forget unrelated memories.",
  schema: z.object({
    memoryId: z
      .string()
      .regex(/^[a-f\d]{24}$/i)
      .describe("The exact MongoDB ID of the memory to forget."),
  }).strict(),
  timeoutMs: 10000,
  maxOutputChars: 2000,

  async execute({ memoryId }) {
    const memory = await forgetMemory(memoryId);

    if (!memory) {
      return {
        success: false,
        message: "Memory not found. No changes were made.",
      };
    }

    return {
      success: true,
      message: "Memory forgotten successfully.",
      memory: {
        id: memory._id.toString(),
        category: memory.category,
        key: memory.key,
      },
    };
  },
});
