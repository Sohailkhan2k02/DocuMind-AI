
import { llm } from "../config/clients.js";
import "dotenv/config";

const messages = [
  {
    role: "user",
    content:
      "Explain how PDF retrieval augmented generation works in 5 short sentences.",
  },
];

console.log("Starting stream...\n");

let fullAnswer = "";

for await (const chunk of await llm.stream(messages)) {
  const text =
    typeof chunk.content === "string"
      ? chunk.content
      : "";

  if (text) {
    process.stdout.write(text);
    fullAnswer += text;
  }
}

console.log("\n\n--- Stream complete ---");
console.log("Total characters:", fullAnswer.length);
