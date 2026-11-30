import PDFDocument from "pdfkit";

/* ----------------------------------------------------------------------
   Limits
   ---------------------------------------------------------------------- */
const MAX_SECTIONS = 60;
const MAX_TITLE = 200;
const MAX_SUMMARY = 2000;
const MAX_HEADING = 200;
const MAX_CONTENT = 30000;
const MAX_SOURCES = 100;

const TYPE_LABELS = {
  "study-guide": "Study guide",
  report: "Report",
  "technical-documentation": "Technical documentation",
  notes: "Notes",
};

/* ----------------------------------------------------------------------
   Look
   ---------------------------------------------------------------------- */
const MARGIN = 56;
const INK = "#111827";
const MUTED = "#6b7280";
const ACCENT = "#4f46e5";
const RULE = "#e5e7eb";
const CODE_BG = "#f3f4f6";
const CODE_TEXT = "#3730a3";
const HEADER_BG = "#eef2ff";

function createError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

/* ----------------------------------------------------------------------
   Text safety: the built-in PDF fonts cover Latin text only, so map or
   replace characters they cannot draw instead of producing garbage.
   (To support other scripts, register a TTF with doc.registerFont.)
   ---------------------------------------------------------------------- */
const CHAR_MAP = {
  "\u2192": "->",
  "\u2190": "<-",
  "\u2194": "<->",
  "\u2260": "!=",
  "\u2264": "<=",
  "\u2265": ">=",
  "\u2248": "~",
  "\u2713": "[x]",
  "\u2714": "[x]",
  "\u2717": "[ ]",
  "\u00a0": " ",
  "\u2011": "-",
  "\u202f": " ",
};

function pdfText(value) {
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[\u2190-\u21ff\u2260\u2264\u2265\u2248\u2713\u2714\u2717\u00a0\u2011\u202f]/g, (ch) => CHAR_MAP[ch] ?? "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(
      /[^\x09\x0A\x20-\x7E\u00A1-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u20AC\u2122]/gu,
      "?"
    );
}

/* ----------------------------------------------------------------------
   Validation — never trust the client's JSON.
   ---------------------------------------------------------------------- */
function normalizeDocument(input) {
  if (!input || typeof input !== "object") {
    throw createError("A document is required.");
  }

  const title = typeof input.title === "string" ? input.title.trim() : "";

  if (!title || title.length > MAX_TITLE) {
    throw createError(`Title must be 1-${MAX_TITLE} characters.`);
  }

  const summary = typeof input.summary === "string" ? input.summary.trim() : "";

  if (summary.length > MAX_SUMMARY) {
    throw createError(`Summary must be at most ${MAX_SUMMARY} characters.`);
  }

  if (
    !Array.isArray(input.sections) ||
    input.sections.length === 0 ||
    input.sections.length > MAX_SECTIONS
  ) {
    throw createError(`A document needs 1-${MAX_SECTIONS} sections.`);
  }

  const sections = input.sections.map((section, index) => {
    const heading = typeof section?.heading === "string" ? section.heading.trim() : "";
    const content = typeof section?.content === "string" ? section.content : "";

    if (!heading || heading.length > MAX_HEADING) {
      throw createError(`Section ${index + 1} needs a heading (max ${MAX_HEADING} characters).`);
    }

    if (content.length > MAX_CONTENT) {
      throw createError(`Section ${index + 1} is too long.`);
    }

    const sourceIds = Array.isArray(section.sourceIds)
      ? section.sourceIds.filter((id) => typeof id === "string").slice(0, 20)
      : [];

    return { heading, content, sourceIds };
  });

  const sources = Array.isArray(input.sources)
    ? input.sources.slice(0, MAX_SOURCES).map((source) => ({
        sourceId: String(source?.sourceId ?? "").slice(0, 40),
        type: source?.type === "web" ? "web" : "pdf",
        title: String(source?.title ?? "Untitled").slice(0, 300),
        url: typeof source?.url === "string" ? source.url.slice(0, 500) : null,
        pageNumber: Number.isInteger(source?.pageNumber) ? source.pageNumber : null,
      }))
    : [];

  return {
    title,
    summary,
    sections,
    sources,
    documentType: TYPE_LABELS[input.documentType] ? input.documentType : "study-guide",
  };
}

/* ----------------------------------------------------------------------
   Markdown -> blocks
   ---------------------------------------------------------------------- */
const startsSpecial = (line) =>
  /^\s*(```|#{1,4}\s|[-*+]\s|\d+[.)]\s|>)/.test(line);

const splitRow = (row) =>
  row.replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

function parseBlocks(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // fenced code
    if (/^```/.test(trimmed)) {
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    // heading
    const heading = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      i += 1;
      continue;
    }

    // horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed.replace(/\s/g, ""))) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // table
    if (
      /^\|.*\|$/.test(trimmed) &&
      i + 1 < lines.length &&
      /^\|?[\s:|-]+\|?$/.test(lines[i + 1].trim()) &&
      lines[i + 1].includes("-")
    ) {
      const rows = [splitRow(trimmed)];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitRow(lines[i].trim()));
        i += 1;
      }
      blocks.push({ type: "table", rows });
      continue;
    }

    // quote
    if (/^>\s?/.test(trimmed)) {
      const quote = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quote.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", text: quote.join(" ") });
      continue;
    }

    // bullet list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const indent = lines[i].match(/^\s*/)[0].length;
        items.push({
          text: lines[i].replace(/^\s*[-*+]\s+/, ""),
          level: Math.min(2, Math.floor(indent / 2)),
        });
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // numbered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const indent = lines[i].match(/^\s*/)[0].length;
        items.push({
          text: lines[i].replace(/^\s*\d+[.)]\s+/, ""),
          level: Math.min(2, Math.floor(indent / 2)),
        });
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // paragraph (always consumes at least one line, so we never loop forever)
    const paragraph = [trimmed];
    i += 1;
    while (i < lines.length && lines[i].trim() && !startsSpecial(lines[i])) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: "p", text: paragraph.join(" ") });
  }

  return blocks;
}

/* ----------------------------------------------------------------------
   Inline formatting: **bold**, *italic*, `code`, [text](url)
   ---------------------------------------------------------------------- */
function tokenizeInline(raw) {
  const text = raw.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 ($2)");
  const regex = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  const tokens = [];
  let last = 0;
  let match;

  while ((match = regex.exec(text))) {
    if (match.index > last) tokens.push({ text: text.slice(last, match.index) });

    const part = match[0];

    if (part.startsWith("**")) tokens.push({ text: part.slice(2, -2), bold: true });
    else if (part.startsWith("`")) tokens.push({ text: part.slice(1, -1), code: true });
    else tokens.push({ text: part.slice(1, -1), italic: true });

    last = match.index + part.length;
  }

  if (last < text.length) tokens.push({ text: text.slice(last) });

  return tokens.filter((token) => token.text);
}

const stripInline = (text) =>
  String(text).replace(/\*\*/g, "").replace(/`/g, "").replace(/(^|\s)\*(\S)/g, "$1$2");

/* ----------------------------------------------------------------------
   Rendering
   ---------------------------------------------------------------------- */
function writeRich(doc, rawText, { x, width, size = 10.5, color = INK, baseFont = "Helvetica" }) {
  const tokens = tokenizeInline(pdfText(rawText));

  if (tokens.length === 0) return;

  tokens.forEach((token, index) => {
    const isLast = index === tokens.length - 1;

    let font = baseFont;
    if (token.code) font = "Courier";
    else if (token.bold) font = baseFont === "Helvetica-Oblique" ? "Helvetica-BoldOblique" : "Helvetica-Bold";
    else if (token.italic) font = "Helvetica-Oblique";

    doc
      .font(font)
      .fontSize(token.code ? size - 0.5 : size)
      .fillColor(token.code ? CODE_TEXT : color);

    if (index === 0) {
      doc.text(token.text, x, doc.y, { width, lineGap: 3, continued: !isLast });
    } else {
      doc.text(token.text, { continued: !isLast });
    }
  });
}

function renderBlocks(doc, markdown, x, width) {
  const ensureSpace = (height) => {
    if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage();
  };

  for (const block of parseBlocks(markdown)) {
    switch (block.type) {
      case "heading": {
        ensureSpace(46);
        doc.moveDown(0.5);
        const size = block.level === 1 ? 14 : block.level === 2 ? 12.5 : 11.5;
        doc.font("Helvetica-Bold").fontSize(size).fillColor(INK).text(pdfText(stripInline(block.text)), x, doc.y, { width });
        doc.moveDown(0.3);
        break;
      }

      case "p": {
        writeRich(doc, block.text, { x, width });
        doc.moveDown(0.6);
        break;
      }

      case "ul":
      case "ol": {
        block.items.forEach((item, index) => {
          const indent = (block.type === "ol" ? 20 : 14) + item.level * 14;
          const y = doc.y;
          const label = block.type === "ol" ? `${index + 1}.` : "\u2022";

          doc.font("Helvetica-Bold").fontSize(10.5).fillColor(ACCENT);
          doc.text(label, x + item.level * 14, y, { lineBreak: false });
          doc.y = y;

          writeRich(doc, item.text, { x: x + indent, width: width - indent });
          doc.moveDown(0.25);
        });
        doc.moveDown(0.35);
        break;
      }

      case "quote": {
        const startY = doc.y;
        writeRich(doc, block.text, { x: x + 12, width: width - 12, baseFont: "Helvetica-Oblique", color: MUTED });
        const endY = doc.y;
        if (endY > startY) doc.save().rect(x, startY, 3, endY - startY).fill(ACCENT).restore();
        doc.moveDown(0.6);
        break;
      }

      case "code": {
        const text = pdfText(block.text);
        doc.font("Courier").fontSize(9);

        const boxHeight = doc.heightOfString(text, { width: width - 16, lineGap: 2 }) + 14;
        const usable = doc.page.height - doc.page.margins.top - doc.page.margins.bottom;
        const fits = boxHeight <= usable;

        if (fits) ensureSpace(boxHeight);

        const y = doc.y;
        if (fits) doc.save().roundedRect(x, y, width, boxHeight, 4).fill(CODE_BG).restore();

        doc.font("Courier").fontSize(9).fillColor(INK);
        doc.text(text, x + 8, y + 7, { width: width - 16, lineGap: 2 });
        if (fits) doc.y = y + boxHeight;
        doc.moveDown(0.6);
        break;
      }

      case "table": {
        const columns = Math.max(...block.rows.map((row) => row.length));
        const columnWidth = width / columns;

        block.rows.forEach((row, rowIndex) => {
          const header = rowIndex === 0;
          doc.font(header ? "Helvetica-Bold" : "Helvetica").fontSize(9);

          const cells = Array.from({ length: columns }, (_, c) => pdfText(stripInline(row[c] ?? "")));
          const rowHeight = Math.max(...cells.map((cell) => doc.heightOfString(cell, { width: columnWidth - 10 }))) + 10;

          ensureSpace(rowHeight);
          const y = doc.y;

          cells.forEach((cell, c) => {
            const cx = x + c * columnWidth;
            doc.save().lineWidth(0.5).rect(cx, y, columnWidth, rowHeight).fillAndStroke(header ? HEADER_BG : "#ffffff", RULE).restore();
            doc.font(header ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor(INK);
            doc.text(cell, cx + 5, y + 5, { width: columnWidth - 10 });
          });

          doc.y = y + rowHeight;
        });

        doc.moveDown(0.6);
        break;
      }

      case "hr": {
        ensureSpace(14);
        doc.moveDown(0.3);
        doc.save().moveTo(x, doc.y).lineTo(x + width, doc.y).lineWidth(0.5).strokeColor(RULE).stroke().restore();
        doc.moveDown(0.6);
        break;
      }

      default:
        break;
    }
  }
}

function sourceLabel(source) {
  const page = source.pageNumber != null ? ` p.${source.pageNumber}` : "";
  return `[${source.sourceId}] ${source.title}${page}`;
}

function slugify(title) {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "document"
  );
}

/* ----------------------------------------------------------------------
   Public API
   ---------------------------------------------------------------------- */
export async function renderDocumentPdf(input) {
  const document = normalizeDocument(input);

  const doc = new PDFDocument({
    size: "A4",
    margin: MARGIN,
    bufferPages: true,
    info: {
      Title: pdfText(document.title),
      Author: "DocuMind AI",
      Creator: "DocuMind AI",
    },
  });

  const chunks = [];
  doc.on("data", (chunk) => chunks.push(chunk));

  const finished = new Promise((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const x = MARGIN;
  const width = doc.page.width - MARGIN * 2;
  const sourceById = new Map(document.sources.map((source) => [source.sourceId, source]));

  /* ----- title block ----- */
  doc.save().rect(x, MARGIN, 52, 4).fill(ACCENT).restore();
  doc.y = MARGIN + 18;

  doc.font("Helvetica-Bold").fontSize(26).fillColor(INK).text(pdfText(document.title), x, doc.y, { width, lineGap: 2 });
  doc.moveDown(0.4);

  doc
    .font("Helvetica")
    .fontSize(9.5)
    .fillColor(MUTED)
    .text(
      `${TYPE_LABELS[document.documentType]}  ·  Generated ${new Date().toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })}`,
      x,
      doc.y,
      { width }
    );

  if (document.summary) {
    doc.moveDown(0.8);
    const startY = doc.y;
    writeRich(doc, document.summary, { x: x + 12, width: width - 12, size: 11.5, color: MUTED, baseFont: "Helvetica-Oblique" });
    doc.save().rect(x, startY, 3, doc.y - startY).fill(ACCENT).restore();
  }

  doc.moveDown(0.9);
  doc.save().moveTo(x, doc.y).lineTo(x + width, doc.y).lineWidth(0.7).strokeColor(RULE).stroke().restore();
  doc.moveDown(0.8);

  /* ----- sections ----- */
  document.sections.forEach((section, index) => {
    if (doc.y + 70 > doc.page.height - doc.page.margins.bottom) doc.addPage();

    doc.moveDown(0.4);
    doc.font("Helvetica-Bold").fontSize(15).fillColor(INK).text(`${index + 1}.  ${pdfText(section.heading)}`, x, doc.y, { width });

    const ruleY = doc.y + 3;
    doc.save().moveTo(x, ruleY).lineTo(x + 36, ruleY).lineWidth(2).strokeColor(ACCENT).stroke().restore();
    doc.y = ruleY + 10;

    renderBlocks(doc, section.content, x, width);

    const cited = section.sourceIds.map((id) => sourceById.get(id)).filter(Boolean);

    if (cited.length > 0) {
      doc
        .font("Helvetica")
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(pdfText(`Sources: ${cited.map(sourceLabel).join("; ")}`), x, doc.y, { width, lineGap: 2 });
    }

    doc.moveDown(0.9);
  });

  /* ----- source list ----- */
  if (document.sources.length > 0) {
    if (doc.y + 90 > doc.page.height - doc.page.margins.bottom) doc.addPage();

    doc.moveDown(0.6);
    doc.font("Helvetica-Bold").fontSize(15).fillColor(INK).text("Sources", x, doc.y, { width });
    doc.moveDown(0.5);

    document.sources.forEach((source) => {
      const detail =
        source.type === "web"
          ? `Web${source.url ? `  ·  ${source.url}` : ""}`
          : `PDF${source.pageNumber != null ? `  ·  page ${source.pageNumber}` : ""}`;

      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(INK).text(pdfText(`[${source.sourceId}] ${source.title}`), x, doc.y, { width });
      doc.font("Helvetica").fontSize(8.5).fillColor(MUTED).text(pdfText(detail), x, doc.y, { width });
      doc.moveDown(0.5);
    });
  }

  /* ----- footers (need every page buffered) ----- */
  const range = doc.bufferedPageRange();

  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);

    // Drawing inside the bottom margin would otherwise trigger a new page.
    const previousBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    const y = doc.page.height - 38;
    doc.save().moveTo(x, y - 8).lineTo(x + width, y - 8).lineWidth(0.5).strokeColor(RULE).stroke().restore();

    doc.font("Helvetica").fontSize(8).fillColor(MUTED);
    doc.text(pdfText(`DocuMind AI  ·  ${document.title.slice(0, 70)}`), x, y, { width: width * 0.75, lineBreak: false });
    doc.text(`Page ${i + 1} of ${range.count}`, x, y, { width, align: "right", lineBreak: false });

    doc.page.margins.bottom = previousBottom;
  }

  doc.end();

  return {
    buffer: await finished,
    filename: `${slugify(document.title)}.pdf`,
  };
}