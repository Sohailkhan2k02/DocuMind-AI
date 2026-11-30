import express from "express";
import { generatePdfDocument } from "../services/pdfCreatorService.js";
import { editDocumentSection } from "../services/pdfEditService.js";
import { renderDocumentPdf } from "../services/pdfexportservice.js";

const router = express.Router();

// Client errors (4xx) and errors flagged `expose` show their message;
// anything else gets a generic message so internals never leak.
function sendError(res, error, label, fallback) {
  const status = error.status ?? 500;

  if (status >= 500) {
    console.error(label, error.message);
  }

  return res.status(status).json({
    success: false,
    error: status < 500 || error.expose ? error.message : fallback,
  });
}

// Generate a structured document from a prompt, PDFs and/or research.
router.post("/generate", async (req, res) => {
  try {
    const document = await generatePdfDocument(req.body ?? {});

    return res.status(200).json({ success: true, document });
  } catch (error) {
    return sendError(
      res,
      error,
      "[PDF CREATOR GENERATION]",
      "Document generation failed. Please try again."
    );
  }
});

// AI-assisted edit of one section, or of just the selected text inside it.

router.post("/edit-section", async (req, res) => {
  try {
    const text = await editDocumentSection(req.body ?? {});

    return res.status(200).json({
      success: true,
      text,
    });
  } catch (error) {
    const status = error.status ?? 500;

    if (status >= 500) {
      console.error("[PDF CREATOR EDIT]", error.message);
    }

    return res.status(status).json({
      success: false,
      error:
        status >= 500
          ? "The AI edit failed. Please try again."
          : error.message,
    });
  }
});


// Render the CURRENT (edited) document as a downloadable PDF.
router.post("/export", async (req, res) => {
  try {
    const { buffer, filename } = await renderDocumentPdf(req.body?.document);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Length", buffer.length);
    res.setHeader("Cache-Control", "no-store");

    return res.status(200).send(buffer);
  } catch (error) {
    return sendError(
      res,
      error,
      "[PDF CREATOR EXPORT]",
      "PDF export failed. Please try again."
    );
  }
});

export default router;