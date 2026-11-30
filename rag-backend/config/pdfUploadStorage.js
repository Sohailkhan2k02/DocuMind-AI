import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import multer from "multer";
import { fileURLToPath } from "node:url";

const DEFAULT_UPLOAD_DIR = fileURLToPath(
  new URL("../uploads/pdfs/", import.meta.url)
);

export const PDF_UPLOAD_DIR = process.env.PDF_UPLOAD_DIR
  ? path.resolve(process.env.PDF_UPLOAD_DIR)
  : DEFAULT_UPLOAD_DIR;

export const pdfDiskStorage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    mkdir(PDF_UPLOAD_DIR, { recursive: true })
      .then(() => callback(null, PDF_UPLOAD_DIR))
      .catch(callback);
  },

  filename: (_req, _file, callback) => {
    callback(null, `${randomUUID()}.pdf`);
  },
});