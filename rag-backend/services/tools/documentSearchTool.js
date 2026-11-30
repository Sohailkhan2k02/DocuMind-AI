import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { embedText } from "../pdfService.js";
import { searchSelectedDocuments } from "../qdrantService.js";

export function createDocumentSearchTool(documentIds) {
  // Capture and validate the IDs supplied by the API request.
  const allowedDocumentIds = [
    ...new Set(
      documentIds.filter(
        (id) => typeof id === "string" && id.trim().length > 0
      )
    ),
  ];

  if (allowedDocumentIds.length === 0) {
    throw new Error(
      "PDF search requires at least one selected document ID."
    );
  }

  const numbering = new Map();
  let nextNumber = 1;
  const RETRIEVAL_LIMIT = 4;

  return tool(
   async ({ question, originalQuestion }) => {
  const rerankQuestion = originalQuestion?.trim() || question;
      console.log("[search_selected_pdfs] called:", {
        question,
        allowedDocumentIds,
      });

      try {
        console.log("[PDF SEARCH QUERIES]", {
  retrievalQuestion: question,
  originalQuestion,
  rerankQuestion,
});
        const vector = await embedText(question);

        if (!vector?.length) {
          throw new Error("Could not create an embedding for the PDF search.");
        }

        // Passing `question` turns on hybrid (vector + BM25) retrieval.
        
        
      const points = await searchSelectedDocuments(
        vector,
        allowedDocumentIds,
        RETRIEVAL_LIMIT,
        {
          question, // Rewritten query for hybrid retrieval
          rerankQuestion, // Original user question for Cohere
        }
      );


        const sources = points
          .filter((point) => point.payload?.text)
          .map((point) => {
            if (!numbering.has(point.id)) {
              numbering.set(point.id, nextNumber++);
            }

            return {
              sourceNumber: numbering.get(point.id),
              fileName:
                point.payload.fileName ??
                point.payload.source ??
                "Untitled PDF",
              documentId: point.payload.documentId,
              chunkNumber: point.payload.chunkNumber,
              pageNumber: point.payload.pageNumber ?? null,
              score: point.score ?? null, // cosine similarity (drives the "% match" bar)
              matchedBy: point.matchedBy, // "vector" | "keyword" | "both"
              text: point.payload.text,
            };
          });

        console.log(
          "[search_selected_pdfs] retrieval diagnostics:",
          sources.map((source) => ({
            sourceNumber: source.sourceNumber,
            fileName: source.fileName,
            pageNumber: source.pageNumber,
            score: source.score,
            matchedBy: source.matchedBy,
            textLength: source.text.length,
            textPreview: source.text.slice(0, 200),
          }))
        );

        if (sources.length === 0) {
          return "No relevant text was found in the selected PDFs.";
        }

        return JSON.stringify(sources);
      } catch (error) {
        console.error("[search_selected_pdfs] FAILED:", {
          message: error.message,
          status: error.status,
          data: error.data ?? error.response?.data,
        });
        throw error;
      }
    },
    {
      name: "search_selected_pdfs",
      description:
        "Search only the PDFs explicitly selected by the user. Use this tool when a question needs information from those PDFs. Results contain sourceNumber values that must be used for citations.",
      schema: z.object({
  question: z
    .string()
    .trim()
    .min(2)
    .max(2000)
    .describe("The search query optimized for retrieving relevant PDF chunks."),

  originalQuestion: z
    .string()
    .trim()
    .min(2)
    .max(2000)
    .optional()
    .describe("The original question asked by the user, used for reranking."),
}),
    }
  );
}