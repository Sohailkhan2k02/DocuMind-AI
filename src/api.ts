
import axios from "axios";

const api = axios.create({
  baseURL: "/api",
  timeout: 120000,
});

export interface RagDocument {
  documentId: string;
  fileName: string;
  size?: number;
  chunkCount?: number;
  status?: string;
  uploadedAt?: string;
}


export type AgentRunStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export type AgentRunEventType =
  | "graph_start"
  | "node_start"
  | "node_end"
  | "tool_start"
  | "tool_end"
  | "model_usage"
  | "error"
  | "graph_end";

export interface AgentRun {
  _id: string;
  conversationId: string;
  task?: string;
  type?: string;
  status: AgentRunStatus;
  resultSummary?: string;
  error?:
    | string
    | {
        code?: string;
        message?: string;
      }
    | null;
  startedAt?: string;
  completedAt?: string | null;
  createdAt?: string;
  metadata?: Record<string, unknown>;
}

export interface AgentRunEvent {
  _id: string;
  runId: string;
  sequence: number;
  eventType: AgentRunEventType;
  name?: string;
  status?: "running" | "succeeded" | "failed";
  input?: unknown;
  output?: unknown;
  durationMs?: number;
  tokenUsage?: {
    input?: number;
    output?: number;
    total?: number;
  } | null;
  error?: {
    code?: string;
    message?: string;
  } | null;
  startedAt?: string;
  completedAt?: string | null;
  createdAt?: string;
}


export interface StudyQuizQuestion {
  question: string;
  options: string[];
  correctAnswerIndex: number;
  explanation: string;
  sourceNumbers: number[];
  sources: Array<{
    sourceNumber: number;
    documentId: string;
    fileName: string;
    pageNumber: number | null;
  }>;
}


export interface GeneratedPdfSection {
  id: string;
  heading: string;
  content: string;
  sourceIds: string[];
  locked: boolean;
}

export interface GeneratedPdfSource {
  sourceId: string;
  type: "pdf" | "web";
  title: string;
  documentId?: string;
  pageNumber?: number | null;
  chunkNumber?: number | null;
  url?: string | null;
}

export interface GeneratedPdfDocument {
  documentId: string;
  title: string;
  summary: string;
  sections: GeneratedPdfSection[];
  documentType: string;
  sourceMode: string;
  researchPolicy: string;
  sources: GeneratedPdfSource[];
  createdAt: string;
}

export interface GeneratePdfRequest {
  prompt: string;
  documentType: string;
  sourceMode: "selected-documents" | "from-scratch" | "both";
  researchPolicy:
    | "as-needed"
    | "documents-only"
    | "no-external-research";
  documentIds: string[];
}

export interface StudyQuiz {
  title: string;
  difficulty: "easy" | "medium" | "hard";
  questions: StudyQuizQuestion[];
}

export interface GenerateStudyQuizRequest {
  documentIds: string[];
  questionCount: number;
  difficulty: "easy" | "medium" | "hard";
  topic: string;
}



export interface RagSource {
  id?: string;
  text: string;
  source?: string;
  fileName?: string;
  documentId?: string;
  chunkNumber?: number;
  pageNumber?: number | null;
  score?: number;
}

export interface RagAnswer {
  answer: string;
  sources: RagSource[];
}


export interface AgentAnswer {
  answer: string;
  sources: RagSource[];
  conversationId: string;
  runId: string;
}

export interface BackgroundJob {
  jobId: string;
  type: "research" | "document_analysis" | "pdf_indexing";
  status: "queued" | "running" | "succeeded" | "failed";
  input?: {
    question?: string;
    documentIds?: string[];
    documentId?: string;
    fileName?: string;
    filePath?: string;
    fileSize?: number;
  };
  result?: {
    answer?: string;
    sources?: RagSource[];
    document?: RagDocument;
  } | null;
  error?: string | null;
  attempts?: number;
  maxAttempts?: number;
  createdAt?: string;
  completedAt?: string | null;
}

export interface PdfUploadJob {
  jobId: string;
  documentId: string;
  fileName: string;
  status: "queued" | "running" | "succeeded" | "failed";
}

export interface PdfUploadResponse {
  message: string;
  jobs: PdfUploadJob[];
  failures: Array<{
    fileName: string;
    error: string;
  }>;
}


export interface Conversation {
  _id: string;
  title: string;
  status: "active" | "archived";
  messageCount: number;
  createdAt?: string;
  updatedAt?: string;
  lastMessageAt?: string;
}

export type AgentStreamEvent =
  | {
      type: "start";
      conversationId: string;
      runId: string;
    }
  | {
      type: "token";
      text: string;
    }
  | {
      type: "complete";
      answer: string;
      sources: RagSource[];
      conversationId: string;
      runId: string;
    }
  | {
      type: "status";
      stage: "tool";
      tool: string;
    } 
  | {
      type: "error";
      error: string;
    };

export interface ConversationMessage {
  _id: string;
  conversationId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  sources?: RagSource[];
  metadata?: {
    documentIds?: string[];
    [key: string]: unknown;
  };
  createdAt?: string;
}


export type PdfEditAction =
  | "improve"
  | "simplify"
  | "expand"
  | "shorten"
  | "add-examples"
  | "fix-grammar"
  | "custom";

export interface EditPdfSectionRequest {
  documentTitle: string;
  documentType: string;
  heading: string;
  content: string;
  action: PdfEditAction;
  instruction?: string;
  selectedText?: string;
}



export interface SavedMemory {
  id: string;
  category: string;
  key: string;
  value: string;
  source?: string;
  createdAt?: string;
  updatedAt?: string;
}

export async function getMemories(
  search = "",
): Promise<SavedMemory[]> {
  const { data } = await api.get("/memories", {
    params: search.trim() ? { search: search.trim() } : {},
  });

  return data.memories ?? [];
}

export async function updateMemory(
  id: string,
  updates: Pick<SavedMemory, "category" | "key" | "value">,
): Promise<SavedMemory> {
  const { data } = await api.patch(
    `/memories/${encodeURIComponent(id)}`,
    updates,
  );

  return data.memory;
}

export async function generatePdfDocument(
  payload: GeneratePdfRequest
): Promise<GeneratedPdfDocument> {
  const response = await api.post<{
    success: boolean;
    document: GeneratedPdfDocument;
    error?: string;
  }>("/pdf-creator/generate", payload);

  if (!response.data.success || !response.data.document) {
    throw new Error(
      response.data.error || "Failed to generate document."
    );
  }

  return response.data.document;
}


export async function deleteMemory(id: string): Promise<void> {
  await api.delete(`/memories/${encodeURIComponent(id)}`);
}

export async function getConversationAgentRuns(
  conversationId: string,
  limit = 20,
): Promise<AgentRun[]> {
  const { data } = await api.get(
    `/agent-runs/conversation/${encodeURIComponent(conversationId)}`,
    { params: { limit } },
  );

  return data.runs ?? [];
}

export async function editPdfSection(
  payload: EditPdfSectionRequest
): Promise<string> {
  const response = await api.post<{
    success: boolean;
    text?: string;
    error?: string;
  }>("/pdf-creator/edit-section", payload);

  if (!response.data.success || typeof response.data.text !== "string") {
    throw new Error(response.data.error || "The AI edit failed.");
  }

  return response.data.text;
}

export async function exportPdfDocument(
  document: GeneratedPdfDocument
): Promise<{ blob: Blob; filename: string }> {
  try {
    const response = await api.post("/pdf-creator/export", { document }, {
      responseType: "blob",
    });

    const disposition = String(response.headers["content-disposition"] ?? "");
    const match = /filename="?([^";]+)"?/i.exec(disposition);

    return {
      blob: response.data as Blob,
      filename: match?.[1] ?? "document.pdf",
    };
  } catch (error) {
    let message = "PDF export failed. Please try again.";

    if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
      try {
        const parsed = JSON.parse(await error.response.data.text());
        if (typeof parsed?.error === "string") message = parsed.error;
      } catch {
        /* keep the default message */
      }
    } else if (error instanceof Error) {
      message = error.message;
    }

    throw new Error(message);
  }
}


export async function generateStudyQuiz(
  request: GenerateStudyQuizRequest,
): Promise<StudyQuiz> {
  const { data } = await api.post("/study/quizzes", request);

  if (!data?.success || !data?.quiz) {
    throw new Error("The server did not return a valid quiz.");
  }

  return data.quiz as StudyQuiz;
}


export async function getAgentRun(
  runId: string,
): Promise<AgentRun> {
  const { data } = await api.get(
    `/agent-runs/${encodeURIComponent(runId)}`,
  );

  return data.run;
}

export async function getAgentRunEvents(
  runId: string,
): Promise<{
  runId: string;
  status: AgentRunStatus;
  events: AgentRunEvent[];
}> {
  const { data } = await api.get(
    `/agent-runs/${encodeURIComponent(runId)}/events`,
  );

  return {
    runId: data.runId,
    status: data.status,
    events: data.events ?? [],
  };
}




const agentApi = axios.create({
  baseURL: "/",
  timeout: 120000,
});


export async function askAgentQuestion(
  input: string,
  documentIds: string[] = [],
  conversationId?: string,
  onEvent?: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<AgentAnswer> {
  const response = await fetch("/ai", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({
      input,
      documentIds,
      ...(conversationId ? { conversationId } : {}),
    }),
    signal,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;

    try {
      const data = await response.json();
      if (typeof data?.error === "string") message = data.error;
    } catch {
      // Keep the fallback message.
    }

    throw new Error(message);
  }

  if (!response.body) {
    throw new Error("The server did not provide a response stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  let buffer = "";
  const state: { result: AgentAnswer | null } = { result: null };

  function processEvent(block: string) {
    let eventType = "message";
    const dataLines: string[] = [];

    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) eventType = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }

    // Comment-only blocks (": ping") have no data lines.
    if (dataLines.length === 0) return;

    const payload = JSON.parse(dataLines.join("\n"));

    switch (eventType) {
      case "start":
        onEvent?.({
          type: "start",
          conversationId: payload.conversationId,
          runId: payload.runId,
        });
        break;

      case "status":
        onEvent?.({ type: "status", stage: "tool", tool: payload.tool ?? "" });
        break;

      case "token":
        onEvent?.({ type: "token", text: payload.text ?? "" });
        break;

      case "complete": {
        const final: AgentAnswer = {
          answer: payload.answer ?? "",
          sources: payload.sources ?? [],
          conversationId: payload.conversationId,
          runId: payload.runId,
        };

        state.result = final;
        onEvent?.({ type: "complete", ...final });
        break;
      }

      case "error": {
        const message = payload.error ?? "The AI request failed before completion.";
        onEvent?.({ type: "error", error: message });
        throw new Error(message);
      }
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // An SSE event ends at a blank line (LF or CRLF).
      let boundary: RegExpExecArray | null;

      while ((boundary = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);

        if (block.trim()) processEvent(block);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) processEvent(buffer);
  } finally {
    reader.releaseLock();
  }

  if (!state.result) {
    throw new Error("The stream ended before the AI completed its answer.");
  }

  return state.result;
}


export async function createBackgroundJob(
  type: "research" | "document_analysis",
  question: string,
  documentIds: string[] = [],
  conversationId?: string,
): Promise<BackgroundJob> {
  const { data } = await api.post("/background-jobs", {
    type,
    question,
    documentIds,
    ...(conversationId ? { conversationId } : {}),
  });

  return {
    ...data,
    jobId: data.jobId ?? data._id,
  };
}

export async function getBackgroundJob(
  jobId: string,
): Promise<BackgroundJob> {
  const { data } = await api.get(
    `/background-jobs/${encodeURIComponent(jobId)}`,
  );

  return {
    ...data,
    jobId: data.jobId ?? data._id ?? jobId,
  };
}

export async function getRecentBackgroundJobs(
  limit = 20,
): Promise<BackgroundJob[]> {
  const { data } = await api.get("/background-jobs", {
    params: { limit },
  });

  return (data.jobs ?? []).map((job: BackgroundJob) => ({
    ...job,
    jobId: String(job.jobId),
  }));
}


export async function getConversations(): Promise<Conversation[]> {
  const { data } = await api.get("/conversations");

  return data.conversations ?? [];
}

export async function getConversation(
  conversationId: string
): Promise<{
  conversation: Conversation;
  messages: ConversationMessage[];
}> {
  const { data } = await api.get(
    `/conversations/${encodeURIComponent(conversationId)}`
  );

  return {
    conversation: data.conversation,
    messages: data.messages ?? [],
  };
}

export async function createConversation(
  title = "New conversation"
): Promise<Conversation> {
  const { data } = await api.post("/conversations", { title });

  return data.conversation;
}

export async function renameConversation(
  conversationId: string,
  title: string
): Promise<Conversation> {
  const { data } = await api.patch(
    `/conversations/${encodeURIComponent(conversationId)}`,
    { title }
  );

  return data.conversation;
}

export async function deleteConversation(
  conversationId: string
): Promise<void> {
  await api.delete(
    `/conversations/${encodeURIComponent(conversationId)}`
  );
}



export async function getDocuments(): Promise<RagDocument[]> {
  const { data } = await api.get("/rag/documents");
  const documents = Array.isArray(data) ? data : data.documents;

  return (documents ?? []).map((doc: any) => ({
    ...doc,
    documentId: String(doc.documentId ?? doc.id),
    fileName: doc.fileName ?? doc.name ?? "Untitled PDF",
  }));
}

export async function uploadDocuments(
  files: File[],
  onProgress?: (progress: number) => void,
): Promise<PdfUploadResponse> {
  const formData = new FormData();

  files.forEach((file) => formData.append("files", file));

  const { data } = await api.post("/rag/documents", formData, {
    onUploadProgress: (event) => {
      if (event.total) {
        onProgress?.(
          Math.round((event.loaded / event.total) * 100),
        );
      }
    },
  });

  return data;
}

export async function deleteDocument(documentId: string) {
  const { data } = await api.delete(
    `/rag/documents/${encodeURIComponent(documentId)}`,
  );

  return data;
}

export async function askRagQuestion(
  question: string,
  documentIds: string[],
): Promise<RagAnswer> {
  const { data } = await api.post("/rag/query", {
    question,
    documentIds,
  });

  return {
    answer: data.answer ?? "No answer was returned.",
    sources: data.sources ?? [],
  };
}

export function getApiError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    return (
      error.response?.data?.error ??
      error.response?.data?.message ??
      error.message ??
      "The request failed."
    );
  }

  return error instanceof Error ? error.message : "Something went wrong.";
}
