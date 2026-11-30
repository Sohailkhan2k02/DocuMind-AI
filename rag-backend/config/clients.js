import "dotenv/config";
import { ChatGroq } from "@langchain/groq";
import { tavily } from "@tavily/core";
import { GoogleGenAI } from "@google/genai";
import { QdrantClient } from "@qdrant/js-client-rest";

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export const Tavily = new tavily({ apiKey: requiredEnv("TRAVILY_API_KEY") });
export const llm = new ChatGroq({ model: "openai/gpt-oss-120b", apiKey: requiredEnv("GROQ_API_KEY") });
export const ai = new GoogleGenAI({ apiKey: requiredEnv("GEMINI_API_KEY") });
export const qdrant = new QdrantClient({ url: requiredEnv("QDRANT_URL"), apiKey: requiredEnv("QDRANT_API_KEY") });
export const COLLECTION_NAME = "rag_documents";
export const EMBEDDING_MODEL = "gemini-embedding-001";
export const MEMORY_COLLECTION_NAME = "rag_memories";
