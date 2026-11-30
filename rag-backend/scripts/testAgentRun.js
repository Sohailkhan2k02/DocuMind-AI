
import "dotenv/config";
import mongoose from "mongoose";
import dbConnect from "../config/db.js";
import Conversation from "../models/Conversation.js";
import {
  createAgentRun,
  startAgentRun,
  succeedAgentRun,
  failAgentRun,
} from "../services/agentRunService.js";

async function main() {
  try {
    await dbConnect();

    const conversation = await Conversation.create({
      title: "Agent run lifecycle test",
    });

    const run = await createAgentRun({
      conversationId: conversation._id.toString(),
      task: "Test the persistent agent run lifecycle",
      type: "agent",
    });

    console.log("Created:", run.status);

    const running = await startAgentRun(run._id.toString());
    console.log("Started:", running.status);

    const completed = await succeedAgentRun(
      run._id.toString(),
      "Lifecycle test completed successfully."
    );

    console.log("Finished:", completed.status);
    console.log("Run ID:", completed._id.toString());
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error("Lifecycle test failed:", error.message);
  process.exitCode = 1;
});
