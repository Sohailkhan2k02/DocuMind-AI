import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import Document from "../models/Document.js";
import {
  listIndexedDocuments,
  deleteIndexedDocument,
} from "../services/qdrantService.js";
import { createBackgroundJob } from "../services/backgroundJobService.js";

export async function listDocuments(_req, res) {
  try { return res.json({ documents: await listIndexedDocuments() }); }
  catch (error) { console.error("List documents error:", error); return res.status(500).json({ error: "Failed to load documents." }); }
}

export async function uploadDocuments(req, res) {
  const files = req.files ?? [];

  if (!files.length) {
    return res.status(400).json({
      error: "Choose at least one PDF file to upload.",
    });
  }

  const jobs = [];
  const failures = [];

  for (const file of files) {
    const documentId = randomUUID();

    try {
      const job = await createBackgroundJob({
        type: "pdf_indexing",
        input: {
          documentId,
          filePath: file.path,
          fileName: file.originalname,
          fileSize: file.size,
        },
      });

      jobs.push({
        jobId: job._id.toString(),
        documentId,
        fileName: file.originalname,
        status: job.status,
      });
    } catch (error) {
      console.error("Failed to queue PDF indexing:", {
        fileName: file.originalname,
        message: error.message,
      });

      failures.push({
        fileName: file.originalname,
        error: error.message ?? "Failed to queue PDF.",
      });

      // This file was not queued, so it is safe to remove it.
      await unlink(file.path).catch((cleanupError) => {
        console.error("Failed to remove unqueued PDF:", {
          fileName: file.originalname,
          message: cleanupError.message,
        });
      });
    }
  }

  if (!jobs.length) {
    return res.status(500).json({
      error: "No PDFs could be queued for indexing.",
      failures,
    });
  }

  return res.status(202).json({
    message: "PDF uploads accepted. Indexing is running in the background.",
    jobs,
    failures,
  });
}


export async function removeDocument(req, res) {
  const { documentId } = req.params;

  try {
    // Find the MongoDB registry record.
    const document = await Document.findOne({ documentId });

    if (!document) {
      // Support cleanup of legacy Qdrant documents that
      // may not have a MongoDB registry record.
      const deleted = await deleteIndexedDocument(documentId);

      if (!deleted) {
        return res.status(404).json({
          error: "Document not found.",
        });
      }

      return res.json({
        message: "Document and indexed chunks deleted.",
        documentId,
      });
    }

    // Stop treating this document as searchable immediately.
    // Invalidate the current indexing attempt.
    const claimed = await Document.findOneAndUpdate(
      {
        _id: document._id,
        status: {
          $in: [
            "INDEXING",
            "INDEXED",
            "CLEANUP_PENDING",
            "DELETING",
          ],
        },
      },
      {
        $set: {
          status: "DELETING",
          indexingToken: null,
          lastError: null,
        },
      },
      { new: true }
    );

    if (!claimed) {
      if (document.status === "DELETED") {
        return res.json({
          message: "Document is already deleted.",
          documentId,
        });
      }

      return res.status(409).json({
        error: "Document state changed. Please retry deletion.",
      });
    }

    try {
      // Delete all chunks for this document.
      await deleteIndexedDocument(documentId);

      const finalized = await Document.updateOne(
        {
          _id: claimed._id,
          status: "DELETING",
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

      if (finalized.modifiedCount !== 1) {
        return res.status(409).json({
          error: "Document state changed during deletion.",
          documentId,
        });
      }

      return res.json({
        message: "Document and indexed chunks deleted.",
        documentId,
      });
    } catch (cleanupError) {
      console.error("Document deletion cleanup failed:", {
        documentId,
        message: cleanupError.message,
      });

      // Queue cleanup for the reconciliation worker.
      await Document.updateOne(
        {
          _id: claimed._id,
          status: "DELETING",
        },
        {
          $set: {
            status: "CLEANUP_PENDING",
            lastError: String(
              cleanupError.message ?? "Deletion failed."
            ).slice(0, 2000),
            reconciliationToken: null,
            reconciliationLeaseUntil: null,
          },
        }
      );

      return res.status(500).json({
        error:
          "Deletion could not be completed. Cleanup has been queued for retry.",
        documentId,
      });
    }
  } catch (error) {
    console.error("Delete document error:", {
      documentId,
      message: error.message,
    });

    return res.status(500).json({
      error: "Failed to delete the document.",
    });
  }
}

