
import "dotenv/config";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";

import { PDF_UPLOAD_DIR } from "../config/pdfUploadStorage.js";
import { indexPdf } from "../services/qdrantService.js";

import dbConnect from "../config/db.js";
import { createAppGraph } from "../config/agent.js";
import { answerFromDocuments } from "../services/ragService.js";

import {
  claimNextBackgroundJob,
  heartbeatBackgroundJob,
  completeBackgroundJob,
  failBackgroundJob,
  recoverExhaustedBackgroundJobs,
} from "../services/backgroundJobService.js";

const POLL_INTERVAL_MS = 2000;
const LEASE_MS = 60_000;
const HEARTBEAT_INTERVAL_MS = 15_000;

const workerId =
  `${os.hostname()}-${process.pid}-${randomUUID()}`;

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function getMessageContent(message) {
  if (typeof message?.content === "string") {
    return message.content;
  }

  return JSON.stringify(message?.content ?? "");
}

async function executePdfIndexingJob(job) {
  const {
    documentId,
    filePath,
    fileName,
    fileSize,
  } = job.input ?? {};

  if (
    typeof documentId !== "string" ||
    !documentId.trim() ||
    typeof filePath !== "string" ||
    typeof fileName !== "string" ||
    !Number.isFinite(fileSize)
  ) {
    throw new Error("PDF indexing job has invalid input.");
  }

  // Only allow the worker to read files from the configured
  // PDF upload directory.
  const resolvedPath = path.resolve(filePath);
  const relativePath = path.relative(PDF_UPLOAD_DIR, resolvedPath);

  if (
    !relativePath ||
    relativePath.startsWith(`..${path.sep}`) ||
    relativePath === ".." ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error("PDF file path is outside the upload directory.");
  }

  const buffer = await readFile(resolvedPath);

  const result = await indexPdf({
    documentId,
    fileName,
    fileSize,
    buffer,
  });

  return {
    document: result,
  };
}

async function executeResearchJob(job) {
  const question = job.input?.question;

  if (typeof question !== "string" || !question.trim()) {
    throw new Error("Research job has no valid question.");
  }

  const graph = createAppGraph();

  const response = await graph.invoke(
    {
      messages: [
        {
          role: "user",
          content:
            "Research the following question using web search. " +
            "Use the web_search tool to gather relevant information, " +
            "summarize the findings, and include source URLs when available.\n\n" +
            `Research question: ${question.trim()}`,
        },
      ],
    },
    {
      configurable: {
        thread_id: `background-job-${job._id}`,
      },
    }
  );

  const lastMessage = response.messages.at(-1);
  const answer = getMessageContent(lastMessage);

  if (!answer.trim()) {
    throw new Error("The research agent returned an empty answer.");
  }

  return { answer };
}

async function executeDocumentAnalysisJob(job) {
  const question = job.input?.question;
  const documentIds = job.input?.documentIds;

  if (typeof question !== "string" || !question.trim()) {
    throw new Error("Document-analysis job has no valid question.");
  }

  if (
    !Array.isArray(documentIds) ||
    documentIds.length === 0 ||
    documentIds.some(
      (id) => typeof id !== "string" || !id.trim()
    )
  ) {
    throw new Error(
      "Document-analysis job has no valid selected document IDs."
    );
  }

  const result = await answerFromDocuments(
    question.trim(),
    documentIds
  );

  return {
    answer: result.answer,
    sources: result.sources,
  };
}

async function executeJob(job) {
  switch (job.type) {
    case "research":
      return await executeResearchJob(job);

    case "document_analysis":
      return await executeDocumentAnalysisJob(job);

    case "pdf_indexing":
      return await executePdfIndexingJob(job);

    default:
      throw new Error(`Unsupported job type: ${job.type}`);
  }
}

async function processJob(job) {
  const jobId = job._id.toString();
  let heartbeatInProgress = false;
  let leaseLost = false;

  console.log(
    `[worker ${workerId}] Started job ${jobId} (${job.type}), ` +
    `attempt ${job.attempts}/${job.maxAttempts}`
  );

  const heartbeatTimer = setInterval(async () => {
    if (heartbeatInProgress || leaseLost) return;

    heartbeatInProgress = true;

    try {
      const renewed = await heartbeatBackgroundJob({
        jobId,
        workerId,
        leaseMs: LEASE_MS,
      });

      if (!renewed) {
        leaseLost = true;
        console.error(
          `[worker ${workerId}] Lost lease for job ${jobId}`
        );
      }
    } catch (error) {
      console.error(
        `[worker ${workerId}] Heartbeat failed for ${jobId}:`,
        error.message
      );
    } finally {
      heartbeatInProgress = false;
    }
  }, HEARTBEAT_INTERVAL_MS);

  try {
    const result = await executeJob(job);

    if (leaseLost) {
      console.error(
        `[worker ${workerId}] Discarding completion for ${jobId}; lease was lost.`
      );
      return;
    }

    const completed = await completeBackgroundJob({
    jobId,
    workerId,
    result,
    });

    if (!completed) {
    console.error(
        `[worker ${workerId}] Could not complete ${jobId}; lease may have expired.`
    );
    return;
    }

    // Remove the stored PDF only after the job is confirmed successful.
    if (job.type === "pdf_indexing") {
    const filePath = job.input?.filePath;

    if (typeof filePath === "string") {
        await unlink(filePath).catch((error) => {
        if (error.code !== "ENOENT") {
            console.error(
            `[worker ${workerId}] Failed to remove processed PDF:`,
            error.message
            );
        }
        });
    }
    }

    console.log(
    `[worker ${workerId}] Completed job ${jobId}`
    );
  } catch (error) {
    console.error(
      `[worker ${workerId}] Job ${jobId} failed:`,
      error.message
    );

    if (!leaseLost) {
      try {
        const updated = await failBackgroundJob({
        jobId,
        workerId,
        error,
        });

        if (updated) {
        console.log(
            `[worker ${workerId}] Job ${jobId} is now ${updated.status}.`
        );

        // Retain the PDF while the job is queued for another attempt.
        // Remove it only after the job reaches permanent failure.
        if (
            job.type === "pdf_indexing" &&
            updated.status === "failed"
        ) {
            const filePath = job.input?.filePath;

            if (typeof filePath === "string") {
            await unlink(filePath).catch((cleanupError) => {
                if (cleanupError.code !== "ENOENT") {
                console.error(
                    `[worker ${workerId}] Failed to remove permanently failed PDF:`,
                    cleanupError.message
                );
                }
            });
            }
        }
        } else {
        console.warn(
            `[worker ${workerId}] Could not update failed job ${jobId}; lease may have expired.`
        );
        }
      } catch (trackingError) {
        console.error(
          `[worker ${workerId}] Failed to record job failure:`,
          trackingError.message
        );
      }
    }
  } finally {
    clearInterval(heartbeatTimer);
  }
}

async function startWorker() {
  await dbConnect();

  console.log(`[worker ${workerId}] Connected to MongoDB.`);
  console.log(`[worker ${workerId}] Waiting for jobs...`);

  while (true) {
    try {
      await recoverExhaustedBackgroundJobs();

      const job = await claimNextBackgroundJob({
        workerId,
        leaseMs: LEASE_MS,
      });

      if (!job) {
        await sleep(POLL_INTERVAL_MS);
        continue;
      }

      // This worker processes one job at a time.
      await processJob(job);
    } catch (error) {
      console.error(
        `[worker ${workerId}] Worker loop error:`,
        error.message
      );

      await sleep(POLL_INTERVAL_MS);
    }
  }
}

startWorker().catch((error) => {
  console.error("Background worker failed to start:", error);
  process.exitCode = 1;
});
