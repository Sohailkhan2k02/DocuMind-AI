# DocuMind AI

**An AI-powered document intelligence platform for chatting with PDFs, retrieving evidence, and managing knowledge across conversations.**

DocuMind AI lets users upload PDF documents, ask questions in natural language, and receive context-aware answers grounded in relevant document passages. It combines retrieval-augmented generation (RAG), hybrid search, reranking, persistent conversations, and personal memory.

> **Project status:** Core PDF question-answering and retrieval capabilities are implemented. Document comparison and contradiction detection, followed by Redis, Kafka, and MCP integrations, are planned next.

## Features

### PDF question answering
- Upload and index PDF documents.
- Select documents to provide context for a question.
- Ask natural-language questions about selected PDFs.
- Retrieve relevant passages and provide source/page references in answers.

### Hybrid retrieval pipeline
- Semantic retrieval using vector embeddings and Qdrant.
- Keyword retrieval using BM25-style scoring.
- Reciprocal Rank Fusion (RRF) to combine retrieval rankings.
- Cohere reranking to improve the relevance of retrieved passages.

### AI orchestration
- LangChain and LangGraph for model and tool orchestration.
- Tool-based document retrieval for questions that need PDF evidence.
- Persistent graph state for multi-turn conversations.

### Conversation and personal memory
- Conversation messages persisted in MongoDB.
- Long-conversation context management and summarization.
- Personal memories stored separately and retrieved when relevant.

### Study and document workflows
- PDF-based annotation and study workflows.
- Adaptive quizzes and flashcard generation from document content.

## Technology Stack

| Area | Technologies |
|---|---|
| Backend | Node.js, Express.js |
| AI orchestration | LangChain, LangGraph |
| LLM provider | Groq |
| Vector database | Qdrant Cloud |
| Embeddings | Gemini Embedding |
| Reranking | Cohere Rerank |
| Database | MongoDB |
| Retrieval | Vector search, BM25-style keyword search, RRF |
| Frontend | React |

## High-level Architecture

1. A user uploads PDFs and selects documents for a question.
2. The backend extracts and chunks document text.
3. Embeddings are generated and stored in Qdrant with document and page metadata.
4. At question time, the retrieval pipeline performs semantic and keyword searches.
5. RRF combines the candidate rankings and Cohere reranks the candidates.
6. LangGraph orchestrates the model and retrieval tools.
7. The response is generated using retrieved evidence, with source references.
8. Conversation state and personal memories are persisted for relevant future interactions.

## Planned Roadmap

- [ ] Document comparison across two or more PDFs.
- [ ] Change detection between document versions.
- [ ] Contradiction detection with evidence from both documents.
- [ ] Missing-requirement and clause comparison.
- [ ] Redis for caching, shared rate limiting, and fast job-progress state.
- [ ] Kafka for asynchronous PDF indexing, comparison, and bulk extraction jobs.
- [ ] MCP server exposing secure DocuMind document tools to compatible AI clients.
- [ ] Production hardening, observability, retries, and worker scaling.

## Getting Started

The exact setup depends on the current project configuration. In general:

1. Clone the repository.
2. Install dependencies in the frontend and backend directories.
3. Configure the required environment variables.
4. Start the backend and frontend using the scripts defined in their respective `package.json` files.

```bash
git clone <your-repository-url>
cd <repository-directory>
```

### Environment configuration

Create the required local environment files based on your project's configuration. Do not commit real credentials.

Typical integrations may require configuration for:

- MongoDB connection
- Groq API
- Qdrant URL and API key
- Embedding provider credentials
- Cohere API key and reranking model
- File/object storage, if enabled

Use your project's existing environment-variable names and setup instructions; do not copy production secrets into the repository.

## Security

- Keep API keys, database credentials, tokens, and private certificates out of Git.
- Validate document access on the backend before retrieval or comparison.
- Treat uploaded documents and retrieved text as untrusted input.
- Apply authorization checks to every document-level operation.

## License

No license has been selected yet. Unless a license is added to this repository, the project should be treated as **all rights reserved**.
