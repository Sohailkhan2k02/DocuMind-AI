import "dotenv/config";
import mongoose from "mongoose";
import Memory from "../models/Memory.js";
import { searchMemoryVectors } from "../services/memoryVectorService.js";

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  const questions = [
    "Who is my dad?",
    "Tell me about myself",
    "Which footballer do I like?",
  ];

  for (const question of questions) {
    const matches = await searchMemoryVectors(question, 8);

    const ids = matches.map((match) => match.memoryId);

    const memories = await Memory.find({
      _id: { $in: ids },
      active: true,
    }).lean();

    const byId = new Map(
      memories.map((memory) => [memory._id.toString(), memory])
    );

    console.log(`\nQuestion: ${question}`);

    console.dir(
      matches.map((match) => ({
        score: match.score,
        key: byId.get(match.memoryId)?.key ?? "inactive or missing",
        value: byId.get(match.memoryId)?.value ?? null,
      })),
      { depth: null }
    );
  }

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});