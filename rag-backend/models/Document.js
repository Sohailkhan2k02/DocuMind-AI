
import mongoose from "mongoose";

const documentSchema = new mongoose.Schema(
  {
    documentId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    fileName: {
      type: String,
      required: true,
      trim: true,
    },
    fileSize: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: [
        "INDEXING",
        "INDEXED",
        "CLEANUP_PENDING",
        "DELETING",
        "DELETED",
        "FAILED",
        ],
      required: true,
      default: "INDEXING",
      index: true,
    },
    expectedChunkCount: {
      type: Number,
      default: null,
      min: 0,
    },
    indexedChunkCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
    lastCleanupAttemptAt: {
      type: Date,
      default: null,
    },
    cleanupAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastError: {
      type: String,
      default: null,
      maxlength: 2000,
    },
    
    reconciliationToken: {
    type: String,
    default: null,
    },
    reconciliationLeaseUntil: {
    type: Date,
    default: null,
    index: true,
    },
    
    lastActivityAt: {
  type: Date,
  default: Date.now,
  index: true,
},
indexingToken: {
  type: String,
  default: null,
  index: true,
},


  },
  { timestamps: true }
);

documentSchema.index({ status: 1, updatedAt: 1 });

const Document =
  mongoose.models.Document ||
  mongoose.model("Document", documentSchema);

export default Document;
