import { qdrant, COLLECTION_NAME } from "../config/clients.js";
import Document from "../models/Document.js";

/* ----------------------------------------------------------------------
   Hybrid retrieval: semantic (vector) search + BM25 keyword search,
   merged with Reciprocal Rank Fusion.

   Why BM25 is computed here instead of inside Qdrant:
   Qdrant's full-text payload index can only be used as a FILTER. It can't be
   used as a ranked query (that is what caused
   "Expected some form of vector, id, or a type of query").
   So: the text index finds the candidate chunks, and BM25 ranks them below.
   ---------------------------------------------------------------------- */

const RRF_K = 60;
const MAX_QUERY_TERMS = 12;
const MAX_KEYWORD_CANDIDATES = 1000;
const SCROLL_PAGE_SIZE = 250;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const MAX_TERM_COVERAGE = 0.6; // ignore words found in >60% of chunks (near-stopwords)
const IDENTIFIER_BONUS = 3; // exact "4.2.1", "ISO-9001", "v2.3" matches

const STOPWORDS = new Set(
  (
    "a an and are as at be but by for from has have how i if in into is it its of on or that " +
    "the their then there these they this to was were what when where which who why will with " +
    "you your about can could do does did not no so than too very tell me give show explain"
  ).split(" ")
);

const tokenize = (text) =>
  String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function extractQueryTerms(question) {
  const seen = new Set();
  const terms = [];

  for (const token of tokenize(question)) {
    if (token.length < 2 || STOPWORDS.has(token) || seen.has(token)) continue;

    seen.add(token);
    terms.push(token);

    if (terms.length >= MAX_QUERY_TERMS) break;
  }

  return terms;
}

// Clause numbers, section IDs, versions, codes: anything containing a digit.
function extractIdentifiers(question) {
  return [
    ...new Set(
      String(question)
        .toLowerCase()
        .split(/\s+/)
        .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
        .filter((token) => token.length >= 2 && /\d/.test(token))
    ),
  ];
}

async function countChunks(filter) {
  const response = await qdrant.count(COLLECTION_NAME, { filter, exact: true });
  return response.count ?? 0;
}


async function getAverageChunkLength(filter) {
  let totalLength = 0;
  let totalPoints = 0;
  let offset;

  do {
    const page = await qdrant.scroll(COLLECTION_NAME, {
      filter,
      limit: SCROLL_PAGE_SIZE,
      offset,
      with_payload: ["text"],
      with_vector: false,
    });

    for (const point of page.points ?? []) {
      const text = String(point.payload?.text ?? "");
      totalLength += tokenize(text).length;
      totalPoints++;
    }

    offset = page.next_page_offset ?? undefined;
  } while (offset != null);

  const averageLength =
    totalPoints > 0 ? totalLength / totalPoints : 1;

  console.log("[BM25 AVERAGE LENGTH DEBUG]", {
    totalPoints,
    totalLength,
    averageLength: Number(averageLength.toFixed(2)),
  });

  return averageLength;
}


/* ----------------------------------------------------------------------
   BM25 keyword search
   ---------------------------------------------------------------------- */
async function keywordSearch(question, documentFilter, limit) {
  const terms = extractQueryTerms(question);
  const identifiers = extractIdentifiers(question);

  if (terms.length === 0) return [];

  // Corpus statistics straight from Qdrant (cheap count queries).
  const [totalChunks, averageLength, ...documentFrequencies] =
  await Promise.all([
    countChunks(documentFilter),
    getAverageChunkLength(documentFilter),
    ...terms.map((term) =>
      countChunks({
        must: [
          documentFilter,
          { key: "text", match: { text: term } },
        ],
      })
    ),
  ]);

  console.log("[BM25 CORPUS DEBUG]", {
  totalChunks,
  averageLength,
  queryTerms: terms,
  documentFrequencies: terms.map((term, index) => ({
    term,
    df: documentFrequencies[index],
  })),
});

  if (totalChunks === 0) return [];

  let activeTerms = terms
    .map((term, index) => ({ term, df: documentFrequencies[index] }))
    .filter(({ df }) => df > 0);

  // Drop near-stopwords, unless that would leave nothing to search for.
  const selective = activeTerms.filter(({ df }) => df / totalChunks <= MAX_TERM_COVERAGE);
  if (selective.length > 0) activeTerms = selective;

  if (activeTerms.length === 0) return [];

  // Candidate chunks: contain at least one of the terms.
  const candidateFilter = {
    must: [
      documentFilter,
      {
        should: activeTerms.map(({ term }) => ({ key: "text", match: { text: term } })),
      },
    ],
  };

  const candidates = [];
  let offset;

  do {
    const page = await qdrant.scroll(COLLECTION_NAME, {
      filter: candidateFilter,
      limit: SCROLL_PAGE_SIZE,
      offset,
      with_payload: true,
      with_vector: false,
    });

    candidates.push(...(page.points ?? []));
    offset = page.next_page_offset ?? undefined;
  } while (offset != null && candidates.length < MAX_KEYWORD_CANDIDATES);

  if (candidates.length === 0) return [];

  const tokenized = candidates.map((point) => ({
    point,
    tokens: tokenize(point.payload?.text),
  }));


    const scoredCandidates = tokenized
    .map(({ point, tokens }) => {
      const termFrequency = new Map();

      for (const token of tokens) {
        termFrequency.set(token, (termFrequency.get(token) ?? 0) + 1);
      }

      let score = 0;

      for (const { term, df } of activeTerms) {
        const frequency = termFrequency.get(term) ?? 0;
        if (!frequency) continue;

        const idf = Math.log(
          1 + (totalChunks - df + 0.5) / (df + 0.5)
        );

        const lengthNorm =
          1 - BM25_B + (BM25_B * tokens.length) / averageLength;

        score +=
          idf *
          ((frequency * (BM25_K1 + 1)) /
            (frequency + BM25_K1 * lengthNorm));
      }

      if (identifiers.length > 0) {
        const lowerText = String(point.payload?.text ?? "").toLowerCase();

        for (const identifier of identifiers) {
          if (lowerText.includes(identifier)) {
            score += IDENTIFIER_BONUS;
          }
        }
      }

      return {
        ...point,
        bm25Score: score,
        calculatedTokenCount: tokens.length,
      };
    })
    .filter((point) => point.bm25Score > 0)
    .sort((a, b) => b.bm25Score - a.bm25Score);

  // SECOND LOG: inspect the highest BM25-ranked chunks.
  console.log(
    "[BM25 TOP RESULTS]",
    scoredCandidates.slice(0, 10).map((point) => ({
      fileName: point.payload?.fileName,
      chunkNumber: point.payload?.chunkNumber,
      pageNumber: point.payload?.pageNumber,
      bm25Score: Number(point.bm25Score.toFixed(4)),
      tokenCount: point.payload?.tokenCount,
      calculatedTokenCount: point.calculatedTokenCount,
    }))
  );

  return scoredCandidates.slice(0, limit);
}


async function rerankCandidates(question, candidates, limit) {
  const apiKey = process.env.COHERE_API_KEY;

  // Keep retrieval functional until the API is configured.
  if (!apiKey || !question || candidates.length === 0) {
    return candidates.slice(0, limit);
  }

  const documents = candidates.map((point) =>
    String(point.payload?.text ?? "")
  );

  try {
    const response = await fetch("https://api.cohere.com/v2/rerank", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.COHERE_RERANK_MODEL || "rerank-v5.0-fast",
        query: question,
        documents,
        top_n: Math.min(limit, documents.length),
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(
        `Cohere returned ${response.status}: ${errorBody}`
      );
    }

    const data = await response.json();

    // Cohere's index points back to the original candidates array.
    const reranked = data.results
      .map(({ index, relevance_score }) => {
        const candidate = candidates[index];

        if (!candidate) return null;

        return {
          ...candidate,
          rerankScore: relevance_score,
        };
      })
      .filter(Boolean);

    console.log(
  "[RERANK TOP RESULTS]",
  reranked.map((point, index) => ({
    rerankRank: index + 1,
    fileName: point.payload?.fileName,
    pageNumber: point.payload?.pageNumber,
    chunkNumber: point.payload?.chunkNumber,
    rrfScore: point.rrfScore,
    rerankScore: point.rerankScore,
  }))
);

    return reranked;
  } catch (error) {
    // Fail open: preserve the existing RRF ranking if reranking fails.
    console.error("[reranker] Failed; falling back to RRF:", {
      message: error.message,
    });

    return candidates.slice(0, limit);
  }
}


/* ----------------------------------------------------------------------
   Public API — same signature as before, plus an optional 4th argument.

     searchSelectedDocuments(vector, documentIds, limit)                 -> vector only
     searchSelectedDocuments(vector, documentIds, limit, { question })   -> hybrid

   Every existing caller (RAG route, Study Studio, PDF Creator) keeps working.
   ---------------------------------------------------------------------- */
export async function searchSelectedDocuments(
  questionVector,
  documentIds,
  limit = 4,
  { question, rerankQuestion } = {}
) {
  if (
    !Array.isArray(documentIds) ||
    documentIds.length === 0 ||
    documentIds.some((id) => typeof id !== "string" || !id.trim())
  ) {
    throw new Error("Search requires valid selected document IDs.");
  }

  // Only search documents that are currently indexed.
  const validDocuments = await Document.find({
    documentId: { $in: [...new Set(documentIds)] },
    status: "INDEXED",
    indexingToken: { $type: "string", $ne: "" },
  })
    .select("documentId indexingToken")
    .lean();

  if (!validDocuments.length) return [];

  // Each document must match its own current indexing token, so chunks from
  // an older indexing attempt are never returned.
  const documentFilter = {
    should: validDocuments.map((doc) => ({
      must: [
        { key: "documentId", match: { value: doc.documentId } },
        { key: "indexingToken", match: { value: doc.indexingToken } },
      ],
    })),
  };

  const candidateLimit = Math.max(limit * 5, 20);
  const keywordQuestion = typeof question === "string" ? question.trim() : "";

  const [vectorResponse, keywordPoints] = await Promise.all([
    qdrant.query(COLLECTION_NAME, {
      query: questionVector,
      limit: candidateLimit,
      with_payload: true,
      with_vector: false,
      filter: documentFilter,
    }),

    keywordQuestion
      ? keywordSearch(keywordQuestion, documentFilter, candidateLimit).catch((error) => {
          // Keyword search must never take down retrieval: fall back to vectors.
          console.error("[hybrid_search] keyword search failed, using vector results only:", {
            message: error.message,
            status: error.status,
            data: error.data ?? error.response?.data,
          });
          return [];
        })
      : Promise.resolve([]),
  ]);

  const vectorPoints = vectorResponse.points ?? [];

  // Reciprocal Rank Fusion merges rankings, not raw (incomparable) scores.
  const fused = new Map();

  const ensureEntry = (point) => {
    const id = String(point.id);

    if (!fused.has(id)) {
      fused.set(id, {
        id: point.id,
        payload: point.payload,
        rrfScore: 0,
        vectorScore: null,
        bm25Score: null,
      });
    }

    return fused.get(id);
  };

  vectorPoints.forEach((point, index) => {
    const entry = ensureEntry(point);
    entry.rrfScore += 1 / (RRF_K + index + 1);
    entry.vectorScore = point.score ?? null;
  });

  keywordPoints.forEach((point, index) => {
    const entry = ensureEntry(point);
    entry.rrfScore += 1 / (RRF_K + index + 1);
    entry.bm25Score = point.bm25Score ?? null;
  });

  
const sortedResults = [...fused.values()].sort(
  (a, b) => b.rrfScore - a.rrfScore
);

const results = keywordQuestion
  ? await rerankCandidates(
      rerankQuestion?.trim() || keywordQuestion,
      sortedResults,
      limit
    )
  : sortedResults.slice(0, limit);


console.log(
  "[RRF TOP RESULTS]",
  sortedResults.slice(0, 10).map((point) => ({
    fileName: point.payload?.fileName,
    pageNumber: point.payload?.pageNumber,
    rrfScore: Number(point.rrfScore.toFixed(6)),
    bm25Score: point.bm25Score,
    vectorScore: point.vectorScore,
    matchedBy:
      point.vectorScore != null && point.bm25Score != null
        ? "both"
        : point.bm25Score != null
          ? "keyword"
          : "vector",
  }))
);


  // Keyword-only hits have no similarity score yet. Look it up so the UI's
  // "% match" is always real cosine similarity, never the small RRF number.
  const missingScores = results.filter((result) => result.vectorScore == null);

  if (missingScores.length > 0) {
    try {
      const response = await qdrant.query(COLLECTION_NAME, {
        query: questionVector,
        limit: missingScores.length,
        with_payload: false,
        with_vector: false,
        filter: { must: [{ has_id: missingScores.map((result) => result.id) }] },
      });

      const scoreById = new Map(
        (response.points ?? []).map((point) => [String(point.id), point.score])
      );

      missingScores.forEach((result) => {
        result.vectorScore = scoreById.get(String(result.id)) ?? null;
      });
    } catch (error) {
      console.warn("[hybrid_search] could not look up similarity for keyword hits:", error.message);
    }
  }

  console.log("[hybrid_search] diagnostics:", {
    keywordEnabled: Boolean(keywordQuestion),
    vectorCandidates: vectorPoints.length,
    keywordCandidates: keywordPoints.length,
    fusedCandidates: fused.size,
    returned: results.length,
    matchedBy: results.map((result) =>
      result.vectorScore != null && result.bm25Score != null
        ? "both"
        : result.bm25Score != null
          ? "keyword"
          : "vector"
    ),
  });

  return results.map((result) => ({
    id: result.id,
    payload: result.payload,
    // Cosine similarity: what the rest of the app already expects in `score`.
    score: result.vectorScore,
    rrfScore: result.rrfScore,
    bm25Score: result.bm25Score,
    matchedBy:
      result.bm25Score != null && result.vectorScore != null
        ? "both"
        : result.bm25Score != null
          ? "keyword"
          : "vector",
  }));
}