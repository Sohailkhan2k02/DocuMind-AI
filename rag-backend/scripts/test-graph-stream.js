
import "dotenv/config";
import { createAppGraph } from "../config/agent.js";

const graph = createAppGraph();

const question =
  "Explain how PDF retrieval augmented generation works in 5 short sentences.";

console.log("Starting LangGraph stream...\n");

let fullAnswer = "";

const stream = await graph.stream(
  {
    messages: [{ role: "user", content: question }],
  },
  {
    streamMode: "messages",
    configurable: {
      thread_id: `stream-test-${Date.now()}`,
    },
  }
);

for await (const [chunk, metadata] of stream) {
  // Only display output from the LLM node.
  if (metadata?.langgraph_node !== "llm") continue;

  // Ignore tool-call chunks and empty content.
  const content = chunk.content;

  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .filter((part) => part.type === "text")
            .map((part) => part.text ?? "")
            .join("")
        : "";

  if (text) {
    process.stdout.write(text);
    fullAnswer += text;
  }
}

console.log("\n\n--- Graph stream complete ---");
console.log("Total characters:", fullAnswer.length);
