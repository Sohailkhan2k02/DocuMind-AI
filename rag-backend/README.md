# Modular RAG backend

1. Back up your current `index.js`.
2. Copy the files and folders in this archive into `D:\AI BACKEND\Level1`.
3. Keep your existing `.env` in the project root. Never share or commit it.
4. Install dependencies from the backend directory:

```bash
npm install express dotenv @langchain/groq @langchain/core @tavily/core @langchain/langgraph @google/genai @qdrant/js-client-rest pdf-parse zod multer
```

Ensure `package.json` contains `"type": "module"`, then run `node index.js`.

Endpoints:
- `GET /api/rag/documents`
- `POST /api/rag/documents` (multipart form field `files`, max 10 PDFs, 20 MB each)
- `DELETE /api/rag/documents/:documentId`
- `POST /api/rag/query` with `{ "question": "...", "documentIds": ["..."] }`
- Existing `POST /ai` is preserved. `/rag` now requires `documentIds`.

The code uses your existing Qdrant collection `rag_documents` with 3072-dimensional cosine vectors. New points have UUID IDs and payload fields including `documentId`; selected-document filtering happens on the backend. Existing sample points without `documentId` won't appear in the new document library.

This implementation extracts text embedded in PDFs. Scanned PDFs require OCR. Token-based chunking calls Gemini token counting and can be slow for large files. Document metadata is reconstructed from Qdrant payloads, so no separate metadata database is required.
