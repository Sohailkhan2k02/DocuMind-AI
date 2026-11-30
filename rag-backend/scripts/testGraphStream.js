
import {
  StateGraph,
  MessagesAnnotation,
  MemorySaver,
} from "@langchain/langgraph";

const graph = new StateGraph(MessagesAnnotation)
  .addNode("first", async () => ({
    messages: [{ role: "assistant", content: "Hello" }],
  }))
  .addEdge("__start__", "first")
  .compile({ checkpointer: new MemorySaver() });

const stream = await graph.stream(
  {
    messages: [{ role: "user", content: "Test" }],
  },
  {
    configurable: { thread_id: "stream-test" },
    streamMode: "updates",
  }
);

for await (const event of stream) {
  console.dir(event, { depth: 5 });
}
