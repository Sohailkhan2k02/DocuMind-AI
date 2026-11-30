
import "dotenv/config";
import mongoose from "mongoose";
import Memory from "../models/Memory.js";
import { indexMemory } from "../services/memoryVectorService.js";

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  const memories = await Memory.find({ active: true }).lean();

  console.log(`Found ${memories.length} active memories.`);

  let indexed = 0;
  let failed = 0;

  for (const memory of memories) {
    try {
      await indexMemory(memory);
      indexed++;
      console.log(`Indexed: ${memory.category}/${memory.key}`);
    } catch (error) {
      failed++;
      console.error(`Failed: ${memory.category}/${memory.key}`, error.message);
    }
  }

  console.log({ total: memories.length, indexed, failed });
  await mongoose.disconnect();

  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch(async (error) => {
  console.error("Memory vector backfill failed:", error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
