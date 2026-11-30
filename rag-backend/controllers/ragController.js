import { answerFromDocuments } from "../services/ragService.js";

export async function queryDocuments(req, res) {
  try {
    const { question, documentIds } = req.body ?? {};
    if (typeof question !== "string" || !question.trim()) return res.status(400).json({ error: "Please provide a non-empty question." });
    if (!Array.isArray(documentIds) || !documentIds.length || documentIds.some(id => typeof id !== "string" || !id.trim())) {
      return res.status(400).json({ error: "Select at least one document using documentIds." });
    }
    const result = await answerFromDocuments(question.trim(), documentIds);
    return res.json({ question: question.trim(), ...result });
  } catch (error) { console.error("RAG query error:", error); return res.status(500).json({ error: "Failed to answer using the selected documents." }); }
}
