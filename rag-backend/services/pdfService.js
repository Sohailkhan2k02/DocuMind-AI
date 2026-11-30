import { PDFParse } from "pdf-parse";
import { ai, EMBEDDING_MODEL } from "../config/clients.js";

export async function extractPdfText(buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();

    const pages = (result.pages ?? [])
      .map((page, index) => ({
        pageNumber: page.num ?? index + 1,
        text: (page.text ?? "").trim(),
      }))
      .filter((page) => page.text);

    if (!pages.length) {
      throw new Error(
        "No readable text was found. Scanned PDFs may require OCR."
      );
    }

    return pages;
  } finally { await parser.destroy(); }
}

async function countTokens(text) {
  const result = await ai.models.countTokens({ model: "gemini-3.8-flash", contents: text });
  return result.totalTokens ?? 0;
}


export async function chunkTextByTokens(pages, maxTokens = 300) {
  const chunks = [];

  for (const page of pages) {
    const sentences =
      page.text
        .match(/[^.!?]+[.!?]+|[^.!?]+$/g)
        ?.map((sentence) => sentence.trim())
        .filter(Boolean) ?? [];

    let current = [];

    async function flushCurrent() {
      if (current.length) {
        chunks.push({
          text: current.join(" "),
          pageNumber: page.pageNumber,
        });
        current = [];
      }
    }

    for (const sentence of sentences) {
      const candidate = [...current, sentence].join(" ");

      if (await countTokens(candidate) <= maxTokens) {
        current.push(sentence);
        continue;
      }

      await flushCurrent();

      if (await countTokens(sentence) <= maxTokens) {
        current = [sentence];
        continue;
      }

      // Split unusually long sentences into word batches.
      let batch = "";

      for (const word of sentence.split(/\s+/)) {
        const next = batch ? `${batch} ${word}` : word;

        if (batch && (await countTokens(next)) > maxTokens) {
          chunks.push({
            text: batch,
            pageNumber: page.pageNumber,
          });
          batch = word;
        } else {
          batch = next;
        }
      }

      if (batch) {
        current = [batch];
      }
    }

    await flushCurrent();
  }

  return chunks;
}


export async function embedText(text) {
  const response = await ai.models.embedContent({ model: EMBEDDING_MODEL, contents: text });
  const vector = response.embeddings?.[0]?.values;
  if (!vector?.length) throw new Error("Gemini did not return an embedding.");
  return vector;
}
