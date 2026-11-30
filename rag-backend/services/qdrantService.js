import { randomUUID } from "node:crypto";
import { qdrant, COLLECTION_NAME } from "../config/clients.js";
import { extractPdfText, chunkTextByTokens, embedText } from "./pdfService.js";
import Document from "../models/Document.js";

async function ensureKeywordIndex(fieldName) {
  await qdrant
    .createPayloadIndex(COLLECTION_NAME, {
      field_name: fieldName,
      field_schema: "keyword",
      wait: true,
    })
    .catch((error) => {
      // The index may already exist.
      if (!String(error.message).toLowerCase().includes("already exists")) {
        throw error;
      }
    });

  console.log(`Qdrant ${fieldName} payload index is ready.`);
}

async function ensureTextIndex(fieldName) {
  await qdrant.createPayloadIndex(COLLECTION_NAME, {
    field_name: fieldName,
    field_schema: {
  type: "text",
  tokenizer: "word",
  min_token_len: 2,
  max_token_len: 40,
  lowercase: true,
  scoring: true,
},
    wait: true,
  }).catch((error) => {
    if (!String(error.message).toLowerCase().includes("already exists")) {
      throw error;
    }
  });

  console.log(`Qdrant text index is ready: ${fieldName}`);
}

export async function ensureRagCollection() {
  const response = await qdrant.getCollections();

  const exists = response.collections.some(
    (collection) => collection.name === COLLECTION_NAME
  );

  if (!exists) {
    await qdrant.createCollection(COLLECTION_NAME, {
      vectors: {
        size: 3072,
        distance: "Cosine",
      },
    });

    console.log(`Created Qdrant collection: ${COLLECTION_NAME}`);
  } else {
    console.log(`Qdrant collection ready: ${COLLECTION_NAME}`);
  }

  // Every field used in a search filter needs a payload index.
  await ensureKeywordIndex("documentId");
  await ensureTextIndex("text");
await ensureKeywordIndex("indexingToken");

// Initialize a separate collection for semantic memory retrieval.
const { MEMORY_COLLECTION_NAME } = await import(
  "../config/clients.js"
);

const collections = await qdrant.getCollections();

const memoryCollectionExists = collections.collections.some(
  (collection) => collection.name === MEMORY_COLLECTION_NAME
);

if (!memoryCollectionExists) {
  await qdrant.createCollection(MEMORY_COLLECTION_NAME, {
    vectors: {
      size: 3072,
      distance: "Cosine",
    },
  });

  console.log(`Created Qdrant collection: ${MEMORY_COLLECTION_NAME}`);
} else {
  console.log(`Qdrant collection ready: ${MEMORY_COLLECTION_NAME}`);
}
}

export async function indexPdf({
  documentId,
  fileName,
  fileSize,
  buffer,
}) {
  const indexingToken = randomUUID();

  let documentRecord;
  let indexingStarted = false;

  try {
    const existingDocument = await Document.findOne({
  documentId,
}).lean();

if (
  existingDocument?.status === "INDEXED" &&
  typeof existingDocument.indexingToken === "string" &&
  existingDocument.indexingToken
) {
  // A previous attempt may have finished indexing before
  // the worker recorded the job as successful.
  return {
    documentId,
    fileName: existingDocument.fileName ?? fileName,
    size: existingDocument.fileSize ?? fileSize,
    chunkCount:
      existingDocument.expectedChunkCount ??
      existingDocument.indexedChunkCount ??
      0,
    status: "indexed",
    uploadedAt: existingDocument.uploadedAt?.toISOString(),
  };
}

if (existingDocument) {
  if (!["FAILED", "DELETED"].includes(existingDocument.status)) {
    throw new Error(
      `Cannot start indexing for ${documentId}: ` +
      `document status is ${existingDocument.status}.`
    );
  }

  // Reclaim a record from a previous failed attempt.
  documentRecord = await Document.findOneAndUpdate(
    {
      _id: existingDocument._id,
      status: existingDocument.status,
    },
    {
      $set: {
        fileName,
        fileSize,
        status: "INDEXING",
        indexingToken,
        lastActivityAt: new Date(),
        indexedChunkCount: 0,
        expectedChunkCount: 0,
        cleanupAttempts: 0,
        lastError: null,
        uploadedAt: null,
        reconciliationToken: null,
        reconciliationLeaseUntil: null,
      },
    },
    {
      new: true,
      runValidators: true,
    }
  );

  if (!documentRecord) {
    throw new Error(
      `Document ${documentId} changed state before indexing could start.`
    );
  }
} else {
  // First attempt: create the registry record.
  documentRecord = await Document.create({
    documentId,
    fileName,
    fileSize,
    status: "INDEXING",
    indexingToken,
    lastActivityAt: new Date(),
    indexedChunkCount: 0,
    cleanupAttempts: 0,
  });
}

    const pages = await extractPdfText(buffer);
    const chunks = await chunkTextByTokens(pages, 300);

    if (!chunks.length) {
      throw new Error(
        "No text chunks could be created from this PDF."
      );
    }

    await Document.updateOne(
      { _id: documentRecord._id },
      { $set: { expectedChunkCount: chunks.length } }
    );

    const uploadedAt = new Date().toISOString();
    const points = [];
    
    // Finish embedding before writing to Qdrant.
    for (let i = 0; i < chunks.length; i++) {
      
      points.push({
        id: randomUUID(),
        vector: await embedText(chunks[i].text),
        payload: {
          documentId,
          indexingToken,
          fileName,
          source: fileName,
          fileSize,
          uploadedAt,
          text: chunks[i].text,
          tokenCount: chunks[i].text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0,
          chunkNumber: i + 1,
          pageNumber: chunks[i].pageNumber,
        },
      });


      // Refresh activity after each chunk is embedded.
      const heartbeat = await Document.updateOne(
      {
        documentId,
        status: "INDEXING",
        indexingToken,
      },
      {
        $set: {
          lastActivityAt: new Date(),
        },
      }
    );

    if (heartbeat.matchedCount !== 1) {
      throw new Error(
        `Indexing ownership lost for document ${documentId}.`
      );
    }
    }


    // From this point, Qdrant may contain partial data.
    indexingStarted = true;

    
for (let i = 0; i < points.length; i += 64) {
  const batch = points.slice(i, i + 64);

  // Verify that this document is still being indexed.
  const activeDocument = await Document.findOne({
  _id: documentRecord._id,
  status: "INDEXING",
  indexingToken,
})
  .select("_id")
  .lean();

  if (!activeDocument) {
    throw new Error(
      `Indexing stopped because document ${documentId} is no longer active.`
    );
  }

  // Write the next batch only while the registry says INDEXING.
  await qdrant.upsert(COLLECTION_NAME, {
    wait: true,
    points: batch,
  });

  // Record successful progress and refresh activity.
  const progressUpdate = await Document.updateOne(
  {
    _id: documentRecord._id,
    status: "INDEXING",
    indexingToken,
  },
  {
    $inc: {
      indexedChunkCount: batch.length,
    },
    $set: {
      lastActivityAt: new Date(),
    },
  }
);

  if (progressUpdate.modifiedCount !== 1) {
    throw new Error(
      `Document ${documentId} changed state during indexing.`
    );
  }
}


    // Mark indexed only after every batch succeeds.
    const completed = await Document.updateOne(
  {
    _id: documentRecord._id,
    status: "INDEXING",
    indexingToken,
  },
  {
    $set: {
      status: "INDEXED",
      uploadedAt: new Date(uploadedAt),
      lastActivityAt: new Date(),
      lastError: null,
    },
  }
);

if (completed.modifiedCount !== 1) {
  throw new Error(
    `Cannot complete indexing: ownership lost for ${documentId}.`
  );
}

    return {
      documentId,
      fileName,
      size: fileSize,
      chunkCount: points.length,
      status: "indexed",
      uploadedAt,
    };
  } catch (error) {
    if (documentRecord) {
      let cleanupSucceeded = !indexingStarted;

      if (indexingStarted) {
        try {
          // Removes every chunk associated with this document.
          await deleteIndexedDocument(documentId);
          cleanupSucceeded = true;
        } catch (cleanupError) {
          console.error("Qdrant rollback failed:", {
            documentId,
            fileName,
            message: cleanupError.message,
          });
        }
      }

      try {
        const nextStatus = !indexingStarted
          ? "FAILED"
          : cleanupSucceeded
            ? "DELETED"
            : "CLEANUP_PENDING";

        await Document.updateOne(
        {
          _id: documentRecord._id,
          status: "INDEXING",
          indexingToken,
        },
        {
          $set: {
            status: nextStatus,
            indexingToken: null,
            lastError: String(
              error.message ?? "Indexing failed."
            ).slice(0, 2000),
            ...(nextStatus === "CLEANUP_PENDING"
              ? {
                  lastCleanupAttemptAt: new Date(),
                  cleanupAttempts: 1,
                }
              : {}),
          },
        }
      );
      } catch (trackingError) {
        console.error(
          "Failed to update document registry:",
          {
            documentId,
            message: trackingError.message,
          }
        );
      }
    }

    // Preserve the original indexing error.
    throw error;
  }
}


export async function listIndexedDocuments() {
  const documents = await Document.find({
    status: "INDEXED",
    indexingToken: { $type: "string", $ne: "" },
  })
    .select(
      "documentId fileName fileSize uploadedAt expectedChunkCount indexedChunkCount"
    )
    .sort({ uploadedAt: -1 })
    .lean();

  return documents.map((document) => ({
    documentId: document.documentId,
    fileName: document.fileName ?? "Untitled PDF",
    size: document.fileSize,
    uploadedAt: document.uploadedAt,
    chunkCount:
      document.expectedChunkCount ??
      document.indexedChunkCount ??
      0,
    status: "indexed",
  }));
}


export async function deleteIndexedDocument(documentId) {
  const filter = { must: [{ key: "documentId", match: { value: documentId } }] };
  const found = await qdrant.scroll(COLLECTION_NAME, { limit: 1, with_payload: true, with_vector: false, filter });
  if (!found.points?.length) return false;
  await qdrant.delete(COLLECTION_NAME, { wait: true, filter });
  return true;
}


export { searchSelectedDocuments } from "./hybridSearchService.js";



