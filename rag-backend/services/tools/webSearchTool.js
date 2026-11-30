import { z } from "zod";
import { Tavily } from "../../config/clients.js";
import { registerTool } from "../toolRegistry.js";

registerTool({
  name: "web_search",
  description:
    "Search the web for current information. Use this when the answer requires up-to-date web information.",

  schema: z
    .object({
      query: z
        .string()
        .trim()
        .min(2)
        .max(500)
        .describe("A concise search query"),
    })
    .strict(),

  timeoutMs: 15000,
  maxOutputChars: 12000,

  async execute({ query }) {
    const response = await Tavily.search(query);

    // Keep the result small: every tool result is re-sent to the model on the
    // next step, and large results are what trigger Groq's token-per-minute limit.
    return (response.results ?? []).slice(0, 5).map((item) => ({
      title: item.title,
      url: item.url,
      content: String(item.content ?? "").slice(0, 1200),
      score: item.score,
    }));
  },
});