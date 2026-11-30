import { Router } from "express";
import { pdfDiskStorage } from "../config/pdfUploadStorage.js";
import multer from "multer";
import {
  listDocuments,
  uploadDocuments,
  removeDocument,
} from "../controllers/documentController.js";

const router = Router();

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_TOTAL_SIZE = 50 * 1024 * 1024;
const MAX_FILES = 10;

const upload = multer({
  storage: pdfDiskStorage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_FILES,
  },
  fileFilter: (_req, file, callback) => {
    const isPdf =
      file.mimetype === "application/pdf" ||
      file.originalname.toLowerCase().endsWith(".pdf");

    callback(
      isPdf
        ? null
        : new Error(`Only PDF files are supported: ${file.originalname}`),
      isPdf
    );
  },
});

// Reject uploads whose combined file size exceeds 50 MB.
function enforceAggregateUploadLimit(req, res, next) {
  const files = req.files ?? [];

  const totalSize = files.reduce(
    (total, file) => total + file.size,
    0
  );

  if (totalSize > MAX_TOTAL_SIZE) {
    return res.status(413).json({
      error: "The combined size of uploaded PDFs must not exceed 50 MB.",
      maxTotalSizeMB: 50,
      actualTotalSizeMB: Number(
        (totalSize / (1024 * 1024)).toFixed(2)
      ),
    });
  }

  next();
}

router.get("/", listDocuments);

router.post(
  "/",
  upload.array("files", MAX_FILES),
  enforceAggregateUploadLimit,
  uploadDocuments
);

router.delete("/:documentId", removeDocument);

export default router;
