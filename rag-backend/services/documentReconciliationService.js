
import { randomUUID } from "node:crypto";
import Document from "../models/Document.js";
import { deleteIndexedDocument } from "./qdrantService.js";

const STALE_INDEXING_MS = 15 * 60 * 1000;
const CLEANUP_LEASE_MS = 2 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 20;

function availableLeaseFilter(now = new Date()) {
  return {
    $or: [
      { reconciliationLeaseUntil: null },
      { reconciliationLeaseUntil: { $exists: false } },
      { reconciliationLeaseUntil: { $lt: now } },
    ],
  };
}

async function cleanupClaimedDocument(documentId, token) {
  try {
    // Deletes all Qdrant chunks for this document.
    // No chunks remaining is also a successful cleanup.
    await deleteIndexedDocument(documentId);

    const result = await Document.updateOne(
      {
        documentId,
        status: "CLEANUP_PENDING",
        reconciliationToken: token,
      },
      {
        $set: {
          status: "DELETED",
          lastError: null,
          reconciliationToken: null,
          reconciliationLeaseUntil: null,
        },
      }
    );

    if (result.modifiedCount !== 1) {
      // This worker no longer owns the record.
      return "ownership_lost";
    }

    return "cleaned";
  } catch (error) {
    console.error("Document cleanup failed:", {
      documentId,
      message: error.message,
    });

    // Release the lease only if this worker still owns it.
    try {
      await Document.updateOne(
        {
          documentId,
          status: "CLEANUP_PENDING",
          reconciliationToken: token,
        },
        {
          $set: {
            lastError: String(
              error.message ?? "Cleanup failed."
            ).slice(0, 2000),
            reconciliationToken: null,
            reconciliationLeaseUntil: null,
          },
        }
      );
    } catch (trackingError) {
      console.error("Failed to record cleanup failure:", {
        documentId,
        message: trackingError.message,
      });
    }

    return "failed";
  }
}

async function claimAndCleanup(documentId, expectedStatus) {
  const token = randomUUID();
  const now = new Date();
  const leaseUntil = new Date(
    now.getTime() + CLEANUP_LEASE_MS
  );

  
const staleBefore = new Date(
  now.getTime() - STALE_INDEXING_MS
);

const statusFilter =
  expectedStatus === "INDEXING"
    ? {
        status: "INDEXING",
        lastActivityAt: { $lt: staleBefore },
      }
    : expectedStatus === "DELETING"
      ? {
          status: "DELETING",
          updatedAt: { $lt: staleBefore },
        }
      : {
          status: "CLEANUP_PENDING",
        };


  // Atomically claim the document.
  const claimed = await Document.findOneAndUpdate(
    {
      documentId,
      ...statusFilter,
      ...availableLeaseFilter(now),
    },
    {
      $set: {
        status: "CLEANUP_PENDING",
        reconciliationToken: token,
        reconciliationLeaseUntil: leaseUntil,
        lastCleanupAttemptAt: now,
        ...(expectedStatus === "INDEXING"
          ? {
              lastError: "Stale indexing record recovered.",
            }
          : {}),
      },
      $inc: {
        cleanupAttempts: 1,
      },
    },
    { new: true }
  )
    .select("documentId")
    .lean();

  if (!claimed) {
    return "not_claimed";
  }

  return cleanupClaimedDocument(claimed.documentId, token);
}

export async function reconcileDocuments() {
  const now = new Date();
  const staleBefore = new Date(
    now.getTime() - STALE_INDEXING_MS
  );

  let cleaned = 0;
  let failed = 0;
  let attempted = 0;
  let staleFound = 0;

  // Find stale indexing records.
  const staleDocuments = await Document.find({
    status: "INDEXING",
    lastActivityAt: { $lt: staleBefore },
    ...availableLeaseFilter(now),
  })
    .select("documentId")
    .limit(CLEANUP_BATCH_SIZE)
    .lean();

  staleFound = staleDocuments.length;

  // Claim and clean stale records.
  for (const document of staleDocuments) {
    const outcome = await claimAndCleanup(
      document.documentId,
      "INDEXING"
    );

    if (outcome === "not_claimed" || outcome === "ownership_lost") {
      continue;
    }

    attempted++;

    if (outcome === "cleaned") {
      cleaned++;
    } else {
      failed++;
    }
  }

  
  // Find deletions interrupted by a backend crash.
  const staleDeletingDocuments = await Document.find({
    status: "DELETING",
    updatedAt: { $lt: staleBefore },
    ...availableLeaseFilter(new Date()),
  })
    .select("documentId")
    .limit(CLEANUP_BATCH_SIZE)
    .lean();

  for (const document of staleDeletingDocuments) {
    const outcome = await claimAndCleanup(
      document.documentId,
      "DELETING"
    );

    if (
      outcome === "not_claimed" ||
      outcome === "ownership_lost"
    ) {
      continue;
    }

    attempted++;

    if (outcome === "cleaned") {
      cleaned++;
    } else {
      failed++;
    }
  }


  // Find documents already awaiting cleanup.
  const pendingDocuments = await Document.find({
    status: "CLEANUP_PENDING",
    ...availableLeaseFilter(new Date()),
  })
    .select("documentId")
    .limit(CLEANUP_BATCH_SIZE)
    .lean();

  // Claim and retry pending cleanup.
  for (const document of pendingDocuments) {
    const outcome = await claimAndCleanup(
      document.documentId,
      "CLEANUP_PENDING"
    );

    if (outcome === "not_claimed" || outcome === "ownership_lost") {
      continue;
    }

    attempted++;

    if (outcome === "cleaned") {
      cleaned++;
    } else {
      failed++;
    }
  }

  
  // Recheck recently deleted documents for late Qdrant writes.
  // Document IDs are unique per upload, so this cannot delete
  // chunks belonging to a different document.
  const LATE_WRITE_RECHECK_MS = 24 * 60 * 60 * 1000;

  const recentlyDeleted = await Document.find({
    status: "DELETED",
    updatedAt: {
      $gte: new Date(Date.now() - LATE_WRITE_RECHECK_MS),
    },
  })
    .select("documentId")
    .sort({ updatedAt: -1 })
    .limit(CLEANUP_BATCH_SIZE)
    .lean();

  for (const document of recentlyDeleted) {
    try {
      await deleteIndexedDocument(document.documentId);
    } catch (error) {
      console.error("Late-write cleanup failed:", {
        documentId: document.documentId,
        message: error.message,
      });
    }
  }


  return {
    staleFound,
    cleanupAttempted: attempted,
    cleaned,
    failed,
  };
}
