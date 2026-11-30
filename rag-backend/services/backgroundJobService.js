
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import BackgroundJob from "../models/BackgroundJob.js";

const DEFAULT_LEASE_MS = 60_000;
const MAX_BACKOFF_MS = 5 * 60_000;

export async function createBackgroundJob({
  type,
  input,
  conversationId = null,
  agentRunId = null,
  maxAttempts = 3,
}) {
  if (
  !["research", "document_analysis", "pdf_indexing"].includes(type)
) {
  throw new Error("Unsupported background job type.");
}

  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new Error("Job input must be an object.");
  }

  if (
    conversationId &&
    !mongoose.isValidObjectId(conversationId)
  ) {
    throw new Error("Invalid conversationId.");
  }

  if (
    agentRunId &&
    !mongoose.isValidObjectId(agentRunId)
  ) {
    throw new Error("Invalid agentRunId.");
  }

  if (
    !Number.isInteger(maxAttempts) ||
    maxAttempts < 1 ||
    maxAttempts > 5
  ) {
    throw new Error("maxAttempts must be between 1 and 5.");
  }

  return BackgroundJob.create({
    type,
    input,
    conversationId,
    agentRunId,
    maxAttempts,
    status: "queued",
    nextRunAt: new Date(),
  });
}

export async function claimNextBackgroundJob({
  workerId = randomUUID(),
  leaseMs = DEFAULT_LEASE_MS,
} = {}) {
  const now = new Date();

  // Atomically claim one ready job. Expired leases can be reclaimed.
  return BackgroundJob.findOneAndUpdate(
    {
      attempts: { $lt: 5 },
      $or: [
        {
          status: "queued",
          nextRunAt: { $lte: now },
          $expr: { $lt: ["$attempts", "$maxAttempts"] },
        },
        {
          status: "running",
          leaseExpiresAt: { $lte: now },
          $expr: { $lt: ["$attempts", "$maxAttempts"] },
        },
      ],
    },
    {
      $set: {
        status: "running",
        lockedBy: workerId,
        lockedAt: now,
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
        startedAt: now,
        error: null,
      },
      $inc: { attempts: 1 },
    },
    {
      sort: { nextRunAt: 1, createdAt: 1 },
      returnDocument: "after",
      runValidators: true,
    }
  );
}

export async function heartbeatBackgroundJob({
  jobId,
  workerId,
  leaseMs = DEFAULT_LEASE_MS,
}) {
  const now = new Date();

  return BackgroundJob.findOneAndUpdate(
    {
      _id: jobId,
      status: "running",
      lockedBy: workerId,
      leaseExpiresAt: { $gt: now },
    },
    {
      $set: {
        leaseExpiresAt: new Date(now.getTime() + leaseMs),
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );
}

export async function completeBackgroundJob({
  jobId,
  workerId,
  result,
}) {
  const now = new Date();

  return BackgroundJob.findOneAndUpdate(
    {
      _id: jobId,
      status: "running",
      lockedBy: workerId,
      leaseExpiresAt: { $gt: now },
    },
    {
      $set: {
        status: "succeeded",
        result,
        error: null,
        completedAt: now,
        lockedBy: null,
        lockedAt: null,
        leaseExpiresAt: null,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );
}

export async function failBackgroundJob({
  jobId,
  workerId,
  error,
}) {
  const job = await BackgroundJob.findOne({
    _id: jobId,
    status: "running",
    lockedBy: workerId,
    leaseExpiresAt: { $gt: new Date() },
  });

  if (!job) {
    // This worker may have lost its lease. It must not change
    // a job that another worker may already have claimed.
    return null;
  }

  const message =
    typeof error === "string"
      ? error
      : error?.message || "Background job failed.";

  const now = new Date();
  const canRetry = job.attempts < job.maxAttempts;

  if (canRetry) {
    const backoffMs = Math.min(
      1000 * 2 ** Math.max(job.attempts - 1, 0),
      MAX_BACKOFF_MS
    );

    return BackgroundJob.findOneAndUpdate(
      {
        _id: jobId,
        status: "running",
        lockedBy: workerId,
        leaseExpiresAt: { $gt: now },
      },
      {
        $set: {
          status: "queued",
          error: message.slice(0, 2000),
          nextRunAt: new Date(now.getTime() + backoffMs),
          lockedBy: null,
          lockedAt: null,
          leaseExpiresAt: null,
        },
      },
      {
        returnDocument: "after",
        runValidators: true,
      }
    );
  }

  return BackgroundJob.findOneAndUpdate(
    {
      _id: jobId,
      status: "running",
      lockedBy: workerId,
      leaseExpiresAt: { $gt: now },
    },
    {
      $set: {
        status: "failed",
        error: message.slice(0, 2000),
        completedAt: now,
        lockedBy: null,
        lockedAt: null,
        leaseExpiresAt: null,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    }
  );
}

export async function recoverExhaustedBackgroundJobs() {
  const now = new Date();

  const result = await BackgroundJob.updateMany(
    {
      status: "running",
      leaseExpiresAt: { $lte: now },
      $expr: { $gte: ["$attempts", "$maxAttempts"] },
    },
    {
      $set: {
        status: "failed",
        error: "Worker lease expired and retry limit was reached.",
        completedAt: now,
        lockedBy: null,
        lockedAt: null,
        leaseExpiresAt: null,
      },
    }
  );

  return result.modifiedCount;
}

export async function getBackgroundJobById(jobId) {
  if (!mongoose.isValidObjectId(jobId)) {
    return null;
  }

  return BackgroundJob.findById(jobId)
    .select("-lockedBy -lockedAt -leaseExpiresAt")
    .lean();
}

export async function listRecentBackgroundJobs(limit = 20) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);

  return BackgroundJob.find({})
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .select("-lockedBy -lockedAt -leaseExpiresAt")
    .lean();
}
