import "dotenv/config";
import express from "express";
import documentRoutes from "./routes/documentRoutes.js";
import ragRoutes from "./routes/ragRoutes.js";
import agentRunRoutes from "./routes/agentRunRoutes.js";
import studyRoutes from "./routes/studyRoutes.js";
import pdfCreatorRoutes from "./routes/pdfCreatorRoutes.js";
import conversationRoutes from "./routes/conversationRoutes.js"
import { ensureRagCollection } from "./services/qdrantService.js";
import { getRelevantMemories } from "./services/memoryService.js";
import { needsPersonalMemory } from "./utils/memoryIntent.js";
import { createAppGraph } from "./config/agent.js";
import memoryRoutes from "./routes/memoryRoutes.js";
import { reconcileDocuments } from "./services/documentReconciliationService.js";
import { answerFromDocuments } from "./services/ragService.js";
import {
  recordAgentRunEvent,
  AgentRunTraceHandler,
} from "./services/agentRunTraceService.js";
import {
  createAgentRun,
  startAgentRun,
  succeedAgentRun,
  failAgentRun,
} from "./services/agentRunService.js";
import {
  createBackgroundJob,
  getBackgroundJobById,
   listRecentBackgroundJobs,
} from "./services/backgroundJobService.js";
// Multer is referenced by the error handler above.
import multer from "multer";
import dbConnect from "./config/db.js";
import mongoose from "mongoose";
import Conversation from "./models/Conversation.js";
import Message from "./models/Message.js";

const app = express();
const PORT = Number(process.env.PORT) || 5000;
app.use(express.json({ limit: "2mb" }));

app.get("/", (_req, res) => res.json({ message: "RAG backend is running" }));
app.use("/api/rag/documents", documentRoutes);
app.use("/api/rag", ragRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/agent-runs", agentRunRoutes);
app.use("/api/memories", memoryRoutes);
app.use("/api/study", studyRoutes);
app.use("/api/pdf-creator", pdfCreatorRoutes);


async function getOrCreateConversation(conversationId, firstMessage) {
  if (conversationId !== undefined && conversationId !== null) {
    if (
      typeof conversationId !== "string" ||
      !mongoose.isValidObjectId(conversationId)
    ) {
      const error = new Error("Invalid conversation ID.");
      error.status = 400;
      throw error;
    }

    const conversation = await Conversation.findById(conversationId);

    if (!conversation) {
      const error = new Error("Conversation not found.");
      error.status = 404;
      throw error;
    }

    if (conversation.status !== "active") {
      const error = new Error("This conversation is archived.");
      error.status = 409;
      throw error;
    }

    return conversation;
  }

  const title =
    firstMessage.trim().slice(0, 60) || "New conversation";

  return Conversation.create({ title });
}

async function saveConversationMessage(
  conversation,
  { role, content, sources = [], metadata = {} }
) {
  const message = await Message.create({
    conversationId: conversation._id,
    role,
    content,
    sources,
    metadata,
  });

  conversation.messageCount += 1;
  conversation.lastMessageAt = message.createdAt;
  await conversation.save();

  return message;
}

// Existing LangGraph web-search chat is preserved.

app.post("/ai", async (req, res, next) => {
  let conversation;
  let run;
  let userMessageSaved = false;
  let runStarted = false;
  let traceSequence = 0;
  let graphStartedAt = null;
let graphExecutionCompleted = false;
let heartbeat = null;

  try {
    const {
      input,
      conversationId,
      documentIds = [],
    } = req.body ?? {};

    if (typeof input !== "string" || !input.trim()) {
      return res.status(400).json({
        error: "Please provide a non-empty input.",
      });
    }

    // Validate the selected PDF IDs.
    if (
      !Array.isArray(documentIds) ||
      documentIds.length > 50 ||
      documentIds.some(
        (id) => typeof id !== "string" || !id.trim()
      )
    ) {
      return res.status(400).json({
        error:
          "documentIds must be an array of up to 50 non-empty strings.",
      });
    }

    const question = input.trim();
    const selectedDocumentIds = [...new Set(documentIds)];

    // Find an existing conversation or create a new one.
    conversation = await getOrCreateConversation(
      conversationId,
      question
    );

    // Persist the user's message and selected PDFs.
    await saveConversationMessage(conversation, {
      role: "user",
      content: question,
      metadata: {
        documentIds: selectedDocumentIds,
      },
    });

    userMessageSaved = true;

    // Create a persistent execution record.
    run = await createAgentRun({
      conversationId: conversation._id.toString(),
      task: question,
      type: "chat",
      metadata: {
        documentIds: selectedDocumentIds,
      },
    });

    // Transition queued -> running.
    await startAgentRun(run._id.toString());
    runStarted = true;

    // Build a request-specific graph.
    // PDF search is registered only for the selected document IDs.

const shouldRetrieveMemories = needsPersonalMemory(question);

const memories = shouldRetrieveMemories
  ? await getRelevantMemories({
      query: question,
      limit: 8,
    })
  : [];

console.log("[MEMORY DEBUG]", {
  question,
  shouldRetrieveMemories,
  count: memories.length,
  memories: memories.map((memory) => ({
    category: memory.category,
    key: memory.key,
    score: memory.relevanceScore,
  })),
});

const requestGraph = createAppGraph({
  documentIds: selectedDocumentIds,
  memories,
});



    // Execute the LangGraph agent.
    
graphStartedAt = new Date();

try {
  await recordAgentRunEvent({
    runId: run._id,
    sequence: ++traceSequence,
    eventType: "graph_start",
    name: "agent_graph",
    status: "running",
    input: {
      question,
      documentIds: selectedDocumentIds,
    },
    startedAt: graphStartedAt,
  });
} catch (traceError) {
  console.error("[AGENT TRACE ERROR]", traceError.message);
}

const traceHandler = new AgentRunTraceHandler({
  runId: run._id,
  nextSequence: () => ++traceSequence,
});


        // ---- Start the SSE response ----
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    // Stop spending tokens when the user presses "Stop" or closes the tab.
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) abortController.abort();
    });

    const sendSse = (event, data) => {
      if (res.writableEnded || res.destroyed) return;

      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    // Comment lines keep proxies from closing the connection while a tool runs.
    heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(": ping\n\n");
    }, 15000);

    sendSse("start", {
      conversationId: conversation._id.toString(),
      runId: run._id.toString(),
    });

    const contentToText = (content) =>
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content
              .filter((part) => part?.type === "text")
              .map((part) => part.text ?? "")
              .join("")
          : "";

    const graphInput = {
      messages: [{ role: "user", content: question }],
    };

    let response = null;
    let streamedAnswer = "";

    const graphStream = await requestGraph.stream(graphInput, {
      streamMode: ["messages", "values"],
      signal: abortController.signal,
      configurable: { thread_id: conversation._id.toString() },
      callbacks: [traceHandler],
    });

    for await (const [mode, payload] of graphStream) {
      if (mode === "values") {
        // Latest complete graph state, used below for the final answer + sources.
        response = payload;
        continue;
      }

      if (mode !== "messages" || !Array.isArray(payload)) continue;

      const [chunk, metadata] = payload;

      // Only the LLM node produces text for the user.
      if (metadata?.langgraph_node !== "llm") continue;

      // Tell the UI which tool the agent is about to use.
      for (const toolChunk of chunk.tool_call_chunks ?? []) {
        if (toolChunk.name) {
          sendSse("status", { stage: "tool", tool: toolChunk.name });
        }
      }

      // Never stream tool-call arguments as text.
      if (chunk.tool_calls?.length || chunk.tool_call_chunks?.length) continue;

      const text = contentToText(chunk.content);
      if (!text) continue;

      streamedAnswer += text;
      sendSse("token", { text });
    }

    if (!response?.messages?.length) {
      throw new Error("The graph completed without returning its final message state.");
    }

    // The FINAL message is the real answer. The streamed text can also contain
    // text from earlier tool-calling turns, so don't save that version.
    const finalText = contentToText(response.messages.at(-1)?.content).trim();
    const answer = finalText || streamedAnswer.trim();

    if (!answer) {
      throw new Error("The AI returned an empty answer.");
    }

    graphExecutionCompleted = true;

try {
  await recordAgentRunEvent({
    runId: run._id,
    sequence: ++traceSequence,
    eventType: "graph_end",
    name: "agent_graph",
    status: "succeeded",
    durationMs: Date.now() - graphStartedAt.getTime(),
    completedAt: new Date(),
  });
} catch (traceError) {
  console.error("[AGENT TRACE ERROR]", traceError.message);
}


    console.log(
  "[RAG DEBUG] Messages from graph:",
  response.messages.map((message, index) => ({
    index,
    type:
      typeof message.getType === "function"
        ? message.getType()
        : message.type ?? message.role,
    name: message.name,
    toolCalls: message.tool_calls?.map((call) => call.name),
    contentPreview:
      typeof message.content === "string"
        ? message.content.slice(0, 150)
        : JSON.stringify(message.content).slice(0, 150),
  }))
);

    // Find the current question in the graph's message history.
// Ignore tool results from earlier questions in the conversation.
const currentQuestionIndex = response.messages.reduce(
  (lastIndex, message, index) => {
    const messageType =
      typeof message.getType === "function"
        ? message.getType()
        : message.type ?? message.role;

    const content =
      typeof message.content === "string"
        ? message.content.trim()
        : "";

    if (
      (messageType === "human" || messageType === "user") &&
      content === question
    ) {
      return index;
    }

    return lastIndex;
  },
  -1
);

// Extract PDF passages returned by the current request's tool calls.
const retrievedSources = response.messages
  .slice(currentQuestionIndex + 1)
  .filter(
    (message) => message.name === "search_selected_pdfs"
  )
  .flatMap((message) => {
    if (typeof message.content !== "string") {
      return [];
    }

    try {
      const parsed = JSON.parse(message.content);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      // Ignore non-JSON tool responses, such as "No relevant text found."
      return [];
    }
  });

// Deduplicate repeated passages if the agent searched more than once.
const uniqueSources = [
  ...new Map(
    retrievedSources.map((source) => [
      `${source.documentId}:${source.chunkNumber}:${source.pageNumber ?? "unknown"}`,
      source,
    ])
  ).values(),
];

console.log("[RAG SOURCE DEBUG]", {
  currentQuestionIndex,
  messageCount: response.messages.length,
  messages: response.messages.map((message, index) => ({
    index,
    type:
      typeof message.getType === "function"
        ? message.getType()
        : message.type ?? message.role,
    name: message.name,
    contentPreview:
      typeof message.content === "string"
        ? message.content.slice(0, 100)
        : "",
  })),
  extractedSourceCount: retrievedSources.length,
  uniqueSourceCount: uniqueSources.length,
});

// `answer` was assembled from the chunks sent to the frontend.
console.log("[STREAM DEBUG]", {
  answerLength: answer.length,
  sourceCount: uniqueSources.length,
});

    // Persist the assistant's answer.
    await saveConversationMessage(conversation, {
      role: "assistant",
      content: answer,
      sources: uniqueSources,
      metadata: { documentIds: selectedDocumentIds },
    });

    // Mark the run successful only after saving the answer.
    await succeedAgentRun(
      run._id.toString(),
      answer.slice(0, 10000)
    );

    sendSse("complete", {
  answer,
  sources: uniqueSources,
  conversationId: conversation._id.toString(),
  runId: run._id.toString(),
});
clearInterval(heartbeat);

return res.end();
  } 
  catch (error) {
    clearInterval(heartbeat);
    const isSseResponse = res.headersSent;

    console.error("AI API error:", error.message);

    // Record graph failure if execution did not complete.
    if (run && graphStartedAt && !graphExecutionCompleted) {
      await recordAgentRunEvent({
        runId: run._id,
        sequence: ++traceSequence,
        eventType: "graph_end",
        name: "agent_graph",
        status: "failed",
        durationMs: Date.now() - graphStartedAt.getTime(),
        error: {
          code: error.code ?? error.name,
          message: error.message,
        },
        completedAt: new Date(),
      }).catch((traceError) => {
        console.error(
          "[AGENT TRACE ERROR]",
          traceError.message
        );
      });
    }

    // Update the persistent agent-run status.
    if (run) {
      try {
        if (runStarted) {
          await failAgentRun(run._id.toString(), error);
        } else {
          console.error(
            "Agent run could not start:",
            error.message
          );
        }
      } catch (trackingError) {
        console.error(
          "Failed to update agent run:",
          trackingError.message
        );
      }
    }

    // SSE responses must never fall back to JSON.
        if (isSseResponse) {
      if (!res.writableEnded && !res.destroyed) {
        const busy =
          error.status === 429 || /rate limit/i.test(error.message ?? "");

        res.write(
          `event: error\ndata: ${JSON.stringify({
            error: busy
              ? "The AI service is busy right now. Please wait a few seconds and try again."
              : "The AI request failed before completion.",
          })}\n\n`
        );
        res.end();
      }
      return;
    }

    // Preserve the existing JSON behavior for pre-stream errors.
    if (error.status) {
      return res.status(error.status).json({
        error: error.message,
      });
    }

    if (conversation && userMessageSaved) {
      return res.status(500).json({
        error: "The AI request failed. The user message was saved.",
        conversationId: conversation._id.toString(),
        ...(run ? { runId: run._id.toString() } : {}),
      });
    }

    return next(error);
  }
});

// Existing /rag endpoint remains compatible.
app.post("/rag", async (req, res, next) => {
  let conversation;
  let run;
  let userMessageSaved = false;
  let runStarted = false;

  try {
    const {
      question,
      documentIds,
      conversationId,
    } = req.body ?? {};

    if (
      typeof question !== "string" ||
      !question.trim()
    ) {
      return res.status(400).json({
        error: "Please provide a non-empty question.",
      });
    }

    if (
      !Array.isArray(documentIds) ||
      documentIds.length === 0 ||
      documentIds.length > 50 ||
      documentIds.some(
        (id) => typeof id !== "string" || !id.trim()
      )
    ) {
      return res.status(400).json({
        error:
          "Provide an array of up to 50 valid documentIds for document-grounded RAG queries.",
      });
    }

    const trimmedQuestion = question.trim();
    const selectedDocumentIds = [...new Set(documentIds)];

    // Find an existing conversation or create a new one.
    conversation = await getOrCreateConversation(
      conversationId,
      trimmedQuestion
    );

    // Persist the user's question and selected PDFs.
    await saveConversationMessage(conversation, {
      role: "user",
      content: trimmedQuestion,
      metadata: {
        documentIds: selectedDocumentIds,
      },
    });

    userMessageSaved = true;

    // Create a persistent execution record.
    run = await createAgentRun({
      conversationId: conversation._id.toString(),
      task: trimmedQuestion,
      type: "rag",
      metadata: {
        documentIds: selectedDocumentIds,
      },
    });

    // Transition queued -> running.
    await startAgentRun(run._id.toString());
    runStarted = true;

    // Execute your existing document-grounded RAG service.
    const result = await answerFromDocuments(
      trimmedQuestion,
      selectedDocumentIds
    );

    // Persist the answer and retrieved source references.
    await saveConversationMessage(conversation, {
      role: "assistant",
      content: result.answer,
      sources: result.sources,
      metadata: {
        documentIds: selectedDocumentIds,
      },
    });

    // Mark the run successful after persistence.
    await succeedAgentRun(
      run._id.toString(),
      result.answer.slice(0, 10000)
    );

    return res.json({
      question: trimmedQuestion,
      ...result,
      conversationId: conversation._id.toString(),
      runId: run._id.toString(),
    });
  } catch (error) {
    if (run) {
      try {
        if (runStarted) {
          await failAgentRun(run._id.toString(), error);
        } else {
          console.error(
            "RAG agent run could not start:",
            error.message
          );
        }
      } catch (trackingError) {
        console.error(
          "Failed to update agent run:",
          trackingError.message
        );
      }
    }

    if (error.status) {
      return res.status(error.status).json({
        error: error.message,
      });
    }

    console.error("RAG API error:", error.message);

    if (conversation && userMessageSaved) {
      return res.status(500).json({
        error: "The RAG request failed. The user message was saved.",
        conversationId: conversation._id.toString(),
        ...(run ? { runId: run._id.toString() } : {}),
      });
    }

    return next(error);
  }
});


app.post("/api/background-jobs", async (req, res, next) => {
  try {
    const {
      type,
      question,
      documentIds = [],
      conversationId = null,
    } = req.body ?? {};

    if (type !== "research" && type !== "document_analysis") {
      return res.status(400).json({
        error: "type must be research or document_analysis.",
      });
    }

    if (
      typeof question !== "string" ||
      !question.trim() ||
      question.trim().length > 5000
    ) {
      return res.status(400).json({
        error: "Provide a question between 1 and 5000 characters.",
      });
    }

    let input;

    if (type === "research") {
      input = {
        question: question.trim(),
      };
    } else {
      if (
        !Array.isArray(documentIds) ||
        documentIds.length === 0 ||
        documentIds.length > 50 ||
        documentIds.some(
          (id) => typeof id !== "string" || !id.trim()
        )
      ) {
        return res.status(400).json({
          error:
            "document_analysis requires 1 to 50 valid documentIds.",
        });
      }

      input = {
        question: question.trim(),
        documentIds: [...new Set(documentIds)],
      };
    }

    const job = await createBackgroundJob({
      type,
      input,
      conversationId,
    });

    return res.status(202).json({
      message: "Background job queued.",
      jobId: job._id.toString(),
      type: job.type,
      status: job.status,
      createdAt: job.createdAt,
      statusUrl: `/api/background-jobs/${job._id}`,
    });
  } catch (error) {
    if (error.message?.startsWith("Invalid ")) {
      return res.status(400).json({
        error: error.message,
      });
    }

    return next(error);
  }
});

app.get("/api/background-jobs", async (req, res, next) => {
  try {
    const limit = req.query.limit ?? 20;

    if (
      typeof limit !== "string" ||
      !/^\d+$/.test(limit) ||
      Number(limit) < 1
    ) {
      return res.status(400).json({
        error: "limit must be a positive integer.",
      });
    }

    const jobs = await listRecentBackgroundJobs(Number(limit));

    return res.json({
      jobs: jobs.map((job) => ({
        jobId: job._id.toString(),
        type: job.type,
        status: job.status,
        input: job.input,
        result: job.result,
        error: job.error,
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        conversationId: job.conversationId?.toString() ?? null,
        agentRunId: job.agentRunId?.toString() ?? null,
        createdAt: job.createdAt,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
      })),
    });
  } catch (error) {
    return next(error);
  }
});


app.get("/api/background-jobs/:jobId", async (req, res, next) => {
  try {
    const job = await getBackgroundJobById(req.params.jobId);

    if (!job) {
      return res.status(404).json({
        error: "Background job not found.",
      });
    }

    return res.json({
      jobId: job._id.toString(),
      type: job.type,
      status: job.status,
      input: job.input,
      result: job.result,
      error: job.error,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      conversationId: job.conversationId?.toString() ?? null,
      agentRunId: job.agentRunId?.toString() ?? null,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
    });
  } catch (error) {
    return next(error);
  }
});



app.use((err, _req, res, _next) => {
  console.error("Request error:", {
    name: err?.name,
    code: err?.code,
    message: err?.message,
  });

  // File or request body exceeded an allowed size.
  if (
    err?.code === "LIMIT_FILE_SIZE" ||
    err?.code === "LIMIT_FILE_COUNT" ||
    err?.code === "LIMIT_PART_COUNT"
  ) {
    return res.status(413).json({
      error:
        err.code === "LIMIT_FILE_SIZE"
          ? "Each PDF must be 20 MB or smaller."
          : err.code === "LIMIT_FILE_COUNT"
            ? "You can upload at most 10 PDFs at once."
            : "The upload contains too many multipart sections.",
      code: err.code,
    });
  }

  // Other Multer errors, such as an unexpected file field.
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      error: "Invalid file upload.",
      code: err.code,
    });
  }

  // Unsupported file type.
  if (err?.message?.startsWith("Only PDF files")) {
    return res.status(400).json({
      error: err.message,
      code: "UNSUPPORTED_FILE_TYPE",
    });
  }

  // Unexpected errors should not expose internal details.
  return res.status(500).json({
    error: "An unexpected server error occurred.",
    code: "INTERNAL_SERVER_ERROR",
  });
});

async function start() {
  try {
    if (!process.env.GEMINI_API_KEY || !process.env.GROQ_API_KEY || !process.env.TRAVILY_API_KEY || !process.env.QDRANT_API_KEY || !process.env.QDRANT_URL) {
      throw new Error("Check .env: GEMINI_API_KEY, GROQ_API_KEY, TRAVILY_API_KEY, QDRANT_API_KEY and QDRANT_URL are required.");
    }
    await dbConnect();
    await ensureRagCollection();
    // Run once on startup to recover interrupted work.
    await reconcileDocuments();

    // Retry cleanup every 5 minutes.
    setInterval(() => {
      reconcileDocuments().catch((error) => {
        console.error("Document reconciliation run failed:", error);
      });
    }, 5 * 60 * 1000);
    app.listen(PORT, () => console.log(`Server is listening on port ${PORT}`));
  } catch (error) { console.error("Backend startup failed:", error); process.exit(1); }
}
start();
