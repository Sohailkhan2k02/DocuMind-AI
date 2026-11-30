import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import {
  AddOutlined,
  AutoAwesome,
  CheckOutlined,
  DeleteOutlined,
  DescriptionOutlined,
  EditOutlined,
  FileDownloadOutlined,
  KeyboardArrowDown,
  KeyboardArrowUp,
  LanguageOutlined,
  LockOpenOutlined,
  LockOutlined,
  PictureAsPdfOutlined,
  RedoOutlined,
  UndoOutlined,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  FormControlLabel,
  FormLabel,
  IconButton,
  MenuItem,
  Radio,
  RadioGroup,
  Snackbar,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { RagDocument } from "../api";
import {
  editPdfSection,
  exportPdfDocument,
  generatePdfDocument,
  type GeneratedPdfDocument,
  type PdfEditAction,
} from "../api";

interface PdfCreatorProps {
  documents: RagDocument[];
  selectedIds: string[];
  loadingDocuments: boolean;
  onToggleDocument: (id: string) => void;
}

/* Limits mirrored from the server */
const MAX_SECTIONS = 60;
const MAX_TITLE = 200;
const MAX_SUMMARY = 2000;
const MAX_HEADING = 200;
const MAX_CONTENT = 30000;
const MAX_AI_CONTENT = 20000;
const HISTORY_LIMIT = 50;
const DRAFT_KEY = "documind.pdfCreator.draft.v1";

interface StoredDraft {
  document: GeneratedPdfDocument;
  savedAt: string;
}

const markdownSx = {
  fontSize: "0.95rem",
  lineHeight: 1.8,
  color: "text.primary",
  overflowWrap: "anywhere",
  "& p": { mt: 0, mb: 1.5 },
  "& ul, & ol": { pl: 3, mb: 2 },
  "& li": { mb: 0.5 },
  "& h1, & h2, & h3, & h4": { mt: 2.5, mb: 1, fontWeight: 700 },
  "& table": {
    width: "100%",
    borderCollapse: "collapse",
    display: "block",
    overflowX: "auto",
    mb: 2,
  },
  "& th, & td": {
    border: 1,
    borderColor: "divider",
    p: 1,
    textAlign: "left",
  },
  "& th": { fontWeight: 700, bgcolor: "action.hover" },
  "& pre": {
    p: 2,
    borderRadius: 2,
    overflowX: "auto",
    bgcolor: "action.hover",
  },
  "& code": { fontFamily: "monospace", fontSize: "0.9em" },
  "& :not(pre) > code": { px: 0.5, borderRadius: 1, bgcolor: "action.hover" },
  "& blockquote": {
    m: 0,
    mb: 2,
    pl: 2,
    borderLeft: 3,
    borderColor: "primary.main",
    color: "text.secondary",
  },
} as const;

function readDraft(): StoredDraft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as StoredDraft;

    if (
      typeof parsed?.document?.title === "string" &&
      Array.isArray(parsed.document.sections) &&
      parsed.document.sections.length > 0
    ) {
      return parsed;
    }
  } catch {
    /* ignore corrupt drafts */
  }

  return null;
}

export default function PdfCreator({
  documents,
  selectedIds,
  loadingDocuments,
  onToggleDocument,
}: PdfCreatorProps) {
  /* ---------- generation form ---------- */
  const [prompt, setPrompt] = useState("");
  const [documentType, setDocumentType] = useState("study-guide");
  const [sourceMode, setSourceMode] = useState<
    "selected-documents" | "from-scratch" | "both"
  >("both");
  const [researchPolicy, setResearchPolicy] = useState<
    "as-needed" | "documents-only" | "no-external-research"
  >("as-needed");

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  /* ---------- document + history ---------- */
  const [generatedDocument, setGeneratedDocument] =
    useState<GeneratedPdfDocument | null>(null);
  const [past, setPast] = useState<GeneratedPdfDocument[]>([]);
  const [future, setFuture] = useState<GeneratedPdfDocument[]>([]);
  const docRef = useRef<GeneratedPdfDocument | null>(null);
  const lastEditRef = useRef<{ key: string; time: number } | null>(null);

  /* ---------- editing ---------- */
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [aiAction, setAiAction] = useState<PdfEditAction>("improve");
  const [customInstruction, setCustomInstruction] = useState("");
  const [aiEditing, setAiEditing] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  const selectionRangeRef = useRef<{ start: number; end: number } | null>(null);

  /* ---------- export + drafts ---------- */
  const [exporting, setExporting] = useState(false);
  const [savedDraft, setSavedDraft] = useState<StoredDraft | null>(() =>
    readDraft()
  );
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const selectedCount = documents.filter((item) =>
    selectedIds.includes(item.documentId)
  ).length;

  const busy = generating || aiEditing || exporting;

  /* ---------- autosave (debounced) ---------- */
  useEffect(() => {
    if (!generatedDocument) return;

    const timer = window.setTimeout(() => {
      try {
        const savedAt = new Date().toISOString();
        localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({ document: generatedDocument, savedAt })
        );
        setLastSavedAt(savedAt);
      } catch {
        /* storage full or unavailable: editing still works */
      }
    }, 800);

    return () => window.clearTimeout(timer);
  }, [generatedDocument]);

  /* ---------- history helpers ---------- */
  const resetEditorState = () => {
    setEditingSectionId(null);
    setSelectedText("");
    selectionRangeRef.current = null;
    lastEditRef.current = null;
  };

  const loadDocument = (next: GeneratedPdfDocument | null) => {
    docRef.current = next;
    setGeneratedDocument(next);
    setPast([]);
    setFuture([]);
    resetEditorState();
  };

  /** Apply a change and record it for undo. Rapid typing is merged via coalesceKey. */
  const commit = (
    updater: (current: GeneratedPdfDocument) => GeneratedPdfDocument,
    coalesceKey?: string
  ) => {
    const current = docRef.current;
    if (!current) return;

    const next = updater(current);
    if (next === current) return;

    const now = Date.now();
    const last = lastEditRef.current;
    const merge =
      Boolean(coalesceKey) &&
      last !== null &&
      last.key === coalesceKey &&
      now - last.time < 1200;

    lastEditRef.current = coalesceKey ? { key: coalesceKey, time: now } : null;

    if (!merge) {
      setPast((items) => [...items.slice(-(HISTORY_LIMIT - 1)), current]);
    }

    setFuture([]);
    docRef.current = next;
    setGeneratedDocument(next);
  };

  const undo = () => {
    const previous = past[past.length - 1];
    const current = docRef.current;
    if (!previous || !current) return;

    setPast((items) => items.slice(0, -1));
    setFuture((items) => [current, ...items]);
    docRef.current = previous;
    setGeneratedDocument(previous);
    resetEditorState();
  };

  const redo = () => {
    const next = future[0];
    const current = docRef.current;
    if (!next || !current) return;

    setFuture((items) => items.slice(1));
    setPast((items) => [...items.slice(-(HISTORY_LIMIT - 1)), current]);
    docRef.current = next;
    setGeneratedDocument(next);
    resetEditorState();
  };

  /* ---------- generation ---------- */
  const handleGenerate = async () => {
    if (!prompt.trim()) {
      setError("Please describe the document you want to create.");
      return;
    }

    if (sourceMode !== "from-scratch" && selectedCount === 0) {
      setError("Select at least one indexed PDF, or choose Create from scratch.");
      return;
    }

    if (
      docRef.current &&
      past.length > 0 &&
      !window.confirm(
        "Generating a new document will replace your current edited document. Continue?"
      )
    ) {
      return;
    }

    setGenerating(true);
    setError("");
    loadDocument(null);

    try {
      const result = await generatePdfDocument({
        prompt: prompt.trim(),
        documentType,
        sourceMode,
        researchPolicy,
        documentIds: sourceMode === "from-scratch" ? [] : selectedIds,
      });

      loadDocument(result);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "Document generation failed. Please try again."
      );
    } finally {
      setGenerating(false);
    }
  };

  /* ---------- document edits ---------- */
  const updateMeta = (field: "title" | "summary", value: string) => {
    commit((current) => ({ ...current, [field]: value }), `meta:${field}`);
  };

  const updateSection = (
    sectionId: string,
    field: "heading" | "content",
    value: string
  ) => {
    commit(
      (current) => ({
        ...current,
        sections: current.sections.map((section) =>
          section.id === sectionId && !section.locked
            ? { ...section, [field]: value }
            : section
        ),
      }),
      `${field}:${sectionId}`
    );
  };

  const addSection = () => {
    const current = docRef.current;
    if (!current) return;

    if (current.sections.length >= MAX_SECTIONS) {
      setError(`A document can have at most ${MAX_SECTIONS} sections.`);
      return;
    }

    const newSection = {
      id: crypto.randomUUID(),
      heading: "New section",
      content: "Write your content here.",
      sourceIds: [] as string[],
      locked: false,
    };

    commit((doc) => ({ ...doc, sections: [...doc.sections, newSection] }));
    setSelectedText("");
    selectionRangeRef.current = null;
    setEditingSectionId(newSection.id);
  };

  const deleteSection = (sectionId: string) => {
    commit((current) => {
      if (current.sections.length <= 1) return current;

      return {
        ...current,
        sections: current.sections.filter((section) => section.id !== sectionId),
      };
    });

    if (editingSectionId === sectionId) resetEditorState();
  };

  const moveSection = (sectionId: string, direction: -1 | 1) => {
    commit((current) => {
      const from = current.sections.findIndex((item) => item.id === sectionId);
      const to = from + direction;

      if (from < 0 || to < 0 || to >= current.sections.length) return current;

      const sections = [...current.sections];
      [sections[from], sections[to]] = [sections[to], sections[from]];

      return { ...current, sections };
    });
  };

  const toggleSectionLock = (sectionId: string) => {
    commit((current) => ({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId
          ? { ...section, locked: !section.locked }
          : section
      ),
    }));

    if (editingSectionId === sectionId) resetEditorState();
  };

  const toggleEditor = (sectionId: string) => {
    setSelectedText("");
    selectionRangeRef.current = null;
    lastEditRef.current = null;
    setEditingSectionId((current) => (current === sectionId ? null : sectionId));
  };

  /* ---------- text selection (attached to the real <textarea>) ---------- */
  const handleTextareaSelect = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const target = event.currentTarget;
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? 0;
    const text = target.value.slice(start, end);

    if (end > start && text.trim()) {
      selectionRangeRef.current = { start, end };
      setSelectedText(text);
    } else {
      selectionRangeRef.current = null;
      setSelectedText("");
    }
  };

  /* ---------- AI editing ---------- */
  const handleAiEdit = async (sectionId: string) => {
    const current = docRef.current;
    if (!current || aiEditing) return;

    const section = current.sections.find((item) => item.id === sectionId);
    if (!section) return;

    if (section.locked) {
      setError("Unlock this section before editing it.");
      return;
    }

    if (!section.content.trim()) {
      setError("Write some content first, then ask the AI to edit it.");
      return;
    }

    if (aiAction === "custom" && !customInstruction.trim()) {
      setError("Enter an instruction for the custom AI action.");
      return;
    }

    const selection = selectionRangeRef.current;
    const hasSelection =
      Boolean(selectedText.trim()) &&
      selection !== null &&
      selection.end > selection.start &&
      section.content.slice(selection.start, selection.end) === selectedText;

    if (!hasSelection && section.content.length > MAX_AI_CONTENT) {
      setError(
        `This section is too long for a whole-section AI edit (max ${MAX_AI_CONTENT.toLocaleString()} characters). Select part of it instead.`
      );
      return;
    }

    setAiEditing(true);
    setError("");

    try {
      const result = await editPdfSection({
        documentTitle: current.title,
        documentType: current.documentType,
        heading: section.heading,
        content: section.content,
        action: aiAction,
        ...(aiAction === "custom"
          ? { instruction: customInstruction.trim() }
          : {}),
        ...(hasSelection ? { selectedText } : {}),
      });

      commit((doc) => ({
        ...doc,
        sections: doc.sections.map((item) => {
          if (item.id !== sectionId) return item;

          if (
            hasSelection &&
            selection &&
            item.content.slice(selection.start, selection.end) === selectedText
          ) {
            return {
              ...item,
              content:
                item.content.slice(0, selection.start) +
                result +
                item.content.slice(selection.end),
            };
          }

          return hasSelection ? item : { ...item, content: result };
        }),
      }));

      setSelectedText("");
      selectionRangeRef.current = null;
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "AI editing failed. Please try again."
      );
    } finally {
      setAiEditing(false);
    }
  };

  /* ---------- export ---------- */
  const handleExport = async () => {
    const current = docRef.current;
    if (!current || exporting) return;

    if (!current.title.trim()) {
      setError("Give your document a title before exporting.");
      return;
    }

    if (current.sections.some((section) => !section.heading.trim())) {
      setError("Every section needs a heading before exporting.");
      return;
    }

    setExporting(true);
    setError("");

    try {
      const { blob, filename } = await exportPdfDocument(current);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");

      link.href = url;
      link.download = filename;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);

      setNotice("PDF downloaded.");
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "PDF export failed. Please try again."
      );
    } finally {
      setExporting(false);
    }
  };

  /* ---------- drafts ---------- */
  const restoreDraft = () => {
    if (!savedDraft) return;
    loadDocument(savedDraft.document);
    setSavedDraft(null);
  };

  const discardDraft = () => {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
    setSavedDraft(null);
  };

  const closeDocument = () => {
    if (!window.confirm("Close this document? Your saved draft will be cleared.")) {
      return;
    }

    discardDraft();
    setLastSavedAt(null);
    loadDocument(null);
  };

  /* ---------- render ---------- */
  return (
    <Box sx={{ maxWidth: 1100, mx: "auto", p: { xs: 2, md: 3 } }}>
      <Stack spacing={3}>
        <Box>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 1,
            }}
          >
            <PictureAsPdfOutlined color="primary" fontSize="large" />
            <Typography variant="h4" sx={{ fontWeight: 700 }}>
              AI PDF Creator
            </Typography>
            <Chip label="BETA" color="primary" size="small" />
          </Box>

          <Typography color="text.secondary" sx={{ mt: 1 }}>
            Turn an idea, your PDFs, or research into a polished, editable
            document.
          </Typography>
        </Box>

        {error && (
          <Alert severity="error" onClose={() => setError("")}>
            {error}
          </Alert>
        )}

        {savedDraft && !generatedDocument && (
          <Alert
            severity="info"
            action={
              <Stack direction="row" spacing={1}>
                <Button color="inherit" size="small" onClick={restoreDraft}>
                  Restore
                </Button>
                <Button color="inherit" size="small" onClick={discardDraft}>
                  Discard
                </Button>
              </Stack>
            }
          >
            You have an unfinished draft: “{savedDraft.document.title}” (saved{" "}
            {new Date(savedDraft.savedAt).toLocaleString()}).
          </Alert>
        )}

        {/* ---------------- generation form ---------------- */}
        <Card variant="outlined">
          <CardContent sx={{ p: { xs: 2, md: 3 } }}>
            <Stack spacing={2.5}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                What would you like to create?
              </Typography>

              <TextField
                label="Describe your document"
                placeholder="Example: Create a detailed beginner's guide to RAG with diagrams, practical examples, and a revision summary."
                multiline
                minRows={4}
                maxRows={8}
                fullWidth
                value={prompt}
                disabled={generating}
                onChange={(event) => setPrompt(event.target.value)}
              />

              <TextField
                select
                label="Document type"
                value={documentType}
                disabled={generating}
                onChange={(event) => setDocumentType(event.target.value)}
                fullWidth
              >
                <MenuItem value="study-guide">Study guide</MenuItem>
                <MenuItem value="report">Professional report</MenuItem>
                <MenuItem value="technical-documentation">
                  Technical documentation
                </MenuItem>
                <MenuItem value="notes">Structured notes</MenuItem>
              </TextField>

              <FormControl disabled={generating}>
                <FormLabel>Generation mode</FormLabel>
                <RadioGroup
                  value={sourceMode}
                  onChange={(event) =>
                    setSourceMode(
                      event.target.value as
                        | "selected-documents"
                        | "from-scratch"
                        | "both"
                    )
                  }
                >
                  <FormControlLabel
                    value="selected-documents"
                    control={<Radio />}
                    label="Use my selected PDFs"
                  />
                  <FormControlLabel
                    value="from-scratch"
                    control={<Radio />}
                    label="Create from scratch"
                  />
                  <FormControlLabel
                    value="both"
                    control={<Radio />}
                    label="Combine my PDFs with new explanations"
                  />
                </RadioGroup>
              </FormControl>

              <FormControl disabled={generating}>
                <FormLabel>Information and research policy</FormLabel>
                <RadioGroup
                  value={researchPolicy}
                  onChange={(event) =>
                    setResearchPolicy(
                      event.target.value as
                        | "as-needed"
                        | "documents-only"
                        | "no-external-research"
                    )
                  }
                >
                  <FormControlLabel
                    value="as-needed"
                    control={<Radio />}
                    label="Use PDFs, model knowledge, and external research as needed"
                  />
                  <FormControlLabel
                    value="documents-only"
                    control={<Radio />}
                    label="Use selected PDFs only"
                  />
                  <FormControlLabel
                    value="no-external-research"
                    control={<Radio />}
                    label="Use PDFs and model knowledge; no web research"
                  />
                </RadioGroup>
              </FormControl>
            </Stack>
          </CardContent>
        </Card>

        {/* ---------------- source documents ---------------- */}
        <Card variant="outlined">
          <CardContent sx={{ p: { xs: 2, md: 3 } }}>
            <Stack spacing={2}>
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 1,
                }}
              >
                <Box>
                  <Typography variant="h6" sx={{ fontWeight: 700 }}>
                    Source documents
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Choose which indexed PDFs can inform your document.
                  </Typography>
                </Box>

                <Chip
                  label={`${selectedCount} selected`}
                  icon={<DescriptionOutlined />}
                  variant="outlined"
                />
              </Box>

              {loadingDocuments ? (
                <Typography color="text.secondary">
                  Loading your document library...
                </Typography>
              ) : documents.length === 0 ? (
                <Alert severity="info">
                  No PDFs are available yet. Upload documents in the Documents
                  tab, or use the from-scratch mode.
                </Alert>
              ) : (
                <Stack spacing={1}>
                  {documents.map((item) => {
                    const isSelected = selectedIds.includes(item.documentId);
                    const indexed = item.status?.toUpperCase() === "INDEXED";

                    return (
                      <Box
                        key={item.documentId}
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          gap: 1.5,
                          p: 1.5,
                          border: 1,
                          borderColor: isSelected ? "primary.main" : "divider",
                          borderRadius: 2,
                        }}
                      >
                        <Checkbox
                          checked={isSelected}
                          disabled={!indexed || generating}
                          onChange={() => onToggleDocument(item.documentId)}
                          slotProps={{
                            input: {
                              "aria-label": `Select ${item.fileName}`,
                            },
                          }}
                        />

                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 600 }} noWrap>
                            {item.fileName}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {indexed
                              ? "Indexed and ready"
                              : "Not ready for retrieval"}
                          </Typography>
                        </Box>

                        <Chip
                          size="small"
                          label={indexed ? "Ready" : "Unavailable"}
                          color={indexed ? "success" : "default"}
                          variant="outlined"
                        />
                      </Box>
                    );
                  })}
                </Stack>
              )}

              <Button
                variant="contained"
                size="large"
                startIcon={
                  generating ? (
                    <CircularProgress size={18} color="inherit" />
                  ) : (
                    <AutoAwesome />
                  )
                }
                disabled={generating || loadingDocuments || aiEditing || exporting}
                onClick={handleGenerate}
                fullWidth
              >
                {generating ? "Generating document..." : "Generate document"}
              </Button>

              {generating && (
                <Typography variant="body2" color="text.secondary">
                  Retrieving relevant context and drafting your sections. This
                  may take a little while.
                </Typography>
              )}
            </Stack>
          </CardContent>
        </Card>

        {/* ---------------- editable document ---------------- */}
        {generatedDocument && (
          <Card variant="outlined">
            <CardContent sx={{ p: { xs: 2, md: 3 } }}>
              <Stack spacing={3}>
                {/* toolbar */}
                <Box
                  sx={{
                    position: "sticky",
                    top: 0,
                    zIndex: 2,
                    bgcolor: "background.paper",
                    py: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 1,
                    borderBottom: 1,
                    borderColor: "divider",
                  }}
                >
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Chip
                      label={`${generatedDocument.sections.length} section${
                        generatedDocument.sections.length === 1 ? "" : "s"
                      }`}
                      size="small"
                      variant="outlined"
                    />
                    <Typography variant="caption" color="text.secondary">
                      {lastSavedAt
                        ? `Draft saved ${new Date(lastSavedAt).toLocaleTimeString()}`
                        : "Not saved yet"}
                    </Typography>
                  </Stack>

                  <Stack
                    direction="row"
                    spacing={0.5}
                    alignItems="center"
                    flexWrap="wrap"
                    useFlexGap
                  >
                    <Tooltip title="Undo">
                      <span>
                        <IconButton
                          size="small"
                          onClick={undo}
                          disabled={past.length === 0 || busy}
                          aria-label="Undo"
                        >
                          <UndoOutlined />
                        </IconButton>
                      </span>
                    </Tooltip>

                    <Tooltip title="Redo">
                      <span>
                        <IconButton
                          size="small"
                          onClick={redo}
                          disabled={future.length === 0 || busy}
                          aria-label="Redo"
                        >
                          <RedoOutlined />
                        </IconButton>
                      </span>
                    </Tooltip>

                    <Button
                      size="small"
                      startIcon={<AddOutlined />}
                      onClick={addSection}
                      disabled={
                        busy || generatedDocument.sections.length >= MAX_SECTIONS
                      }
                    >
                      Add section
                    </Button>

                    <Button
                      size="small"
                      color="inherit"
                      onClick={closeDocument}
                      disabled={busy}
                    >
                      Close
                    </Button>

                    <Button
                      variant="contained"
                      size="small"
                      startIcon={
                        exporting ? (
                          <CircularProgress size={16} color="inherit" />
                        ) : (
                          <FileDownloadOutlined />
                        )
                      }
                      onClick={handleExport}
                      disabled={busy}
                    >
                      {exporting ? "Exporting..." : "Download PDF"}
                    </Button>
                  </Stack>
                </Box>

                {/* title + summary */}
                <Stack spacing={1.5}>
                  <Box>
                    <Chip
                      label="Generation complete"
                      color="success"
                      size="small"
                    />
                  </Box>

                  <TextField
                    label="Document title"
                    variant="standard"
                    fullWidth
                    value={generatedDocument.title}
                    disabled={aiEditing}
                    onChange={(event) => updateMeta("title", event.target.value)}
                    slotProps={{
                      htmlInput: { maxLength: MAX_TITLE },
                      input: { sx: { fontSize: "1.5rem", fontWeight: 700 } },
                    }}
                    error={!generatedDocument.title.trim()}
                    helperText={
                      !generatedDocument.title.trim() ? "A title is required." : ""
                    }
                  />

                  <TextField
                    label="Summary"
                    variant="standard"
                    fullWidth
                    multiline
                    value={generatedDocument.summary}
                    disabled={aiEditing}
                    onChange={(event) =>
                      updateMeta("summary", event.target.value)
                    }
                    slotProps={{ htmlInput: { maxLength: MAX_SUMMARY } }}
                  />
                </Stack>

                <Alert severity="info">
                  Click the pencil on a section to edit it. In the editor, select
                  text to let the AI rewrite only that part, or leave nothing
                  selected to rewrite the whole section. Edits are autosaved
                  in this browser; Undo and Redo cover every change.
                </Alert>

                {/* sections */}
                {generatedDocument.sections.map((section, index) => {
                  const isEditing = editingSectionId === section.id;
                  const sectionSources = generatedDocument.sources.filter(
                    (source) => section.sourceIds.includes(source.sourceId)
                  );
                  const isFirst = index === 0;
                  const isLast = index === generatedDocument.sections.length - 1;

                  return (
                    <Box
                      key={section.id}
                      sx={{
                        pb: 2,
                        borderBottom:
                          index < generatedDocument.sections.length - 1 ? 1 : 0,
                        borderColor: "divider",
                      }}
                    >
                      <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={1}
                        sx={{ mb: 1 }}
                      >
                        {isEditing ? (
                          <TextField
                            size="small"
                            fullWidth
                            label="Section heading"
                            value={section.heading}
                            disabled={section.locked || aiEditing}
                            error={!section.heading.trim()}
                            onChange={(event) =>
                              updateSection(
                                section.id,
                                "heading",
                                event.target.value
                              )
                            }
                            slotProps={{ htmlInput: { maxLength: MAX_HEADING } }}
                          />
                        ) : (
                          <Stack
                            direction="row"
                            spacing={1}
                            alignItems="center"
                            sx={{ minWidth: 0 }}
                          >
                            <Typography
                              variant="h6"
                              sx={{ fontWeight: 700, overflowWrap: "anywhere" }}
                            >
                              {index + 1}. {section.heading}
                            </Typography>
                            {section.locked && (
                              <Chip
                                label="Locked"
                                size="small"
                                icon={<LockOutlined />}
                                variant="outlined"
                              />
                            )}
                          </Stack>
                        )}

                        <Stack direction="row" spacing={0.5} flexShrink={0}>
                          <Tooltip title="Move up">
                            <span>
                              <IconButton
                                size="small"
                                disabled={isFirst || busy}
                                onClick={() => moveSection(section.id, -1)}
                                aria-label="Move section up"
                              >
                                <KeyboardArrowUp />
                              </IconButton>
                            </span>
                          </Tooltip>

                          <Tooltip title="Move down">
                            <span>
                              <IconButton
                                size="small"
                                disabled={isLast || busy}
                                onClick={() => moveSection(section.id, 1)}
                                aria-label="Move section down"
                              >
                                <KeyboardArrowDown />
                              </IconButton>
                            </span>
                          </Tooltip>

                          <Tooltip
                            title={section.locked ? "Unlock section" : "Lock section"}
                          >
                            <span>
                              <IconButton
                                size="small"
                                onClick={() => toggleSectionLock(section.id)}
                                disabled={busy}
                                aria-label={
                                  section.locked ? "Unlock section" : "Lock section"
                                }
                              >
                                {section.locked ? (
                                  <LockOutlined />
                                ) : (
                                  <LockOpenOutlined />
                                )}
                              </IconButton>
                            </span>
                          </Tooltip>

                          <Tooltip
                            title={isEditing ? "Done editing" : "Edit section"}
                          >
                            <span>
                              <IconButton
                                size="small"
                                disabled={section.locked || busy}
                                onClick={() => toggleEditor(section.id)}
                                aria-label={
                                  isEditing ? "Done editing" : "Edit section"
                                }
                              >
                                {isEditing ? <CheckOutlined /> : <EditOutlined />}
                              </IconButton>
                            </span>
                          </Tooltip>

                          <Tooltip title="Delete section">
                            <span>
                              <IconButton
                                size="small"
                                color="error"
                                disabled={
                                  section.locked ||
                                  busy ||
                                  generatedDocument.sections.length <= 1
                                }
                                onClick={() => deleteSection(section.id)}
                                aria-label="Delete section"
                              >
                                <DeleteOutlined />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </Stack>
                      </Stack>

                      {isEditing ? (
                        <Stack spacing={2}>
                          <TextField
                            label="Section content (Markdown supported)"
                            multiline
                            minRows={8}
                            fullWidth
                            value={section.content}
                            disabled={section.locked || aiEditing}
                            onChange={(event) =>
                              updateSection(
                                section.id,
                                "content",
                                event.target.value
                              )
                            }
                            slotProps={{
                              htmlInput: {
                                maxLength: MAX_CONTENT,
                                onSelect: handleTextareaSelect,
                              },
                            }}
                            helperText={
                              selectedText
                                ? `Selected ${selectedText.length} characters. AI will replace only this text.`
                                : `Select text to edit only that part, or leave the selection empty to edit the whole section. ${section.content.length.toLocaleString()} / ${MAX_CONTENT.toLocaleString()} characters.`
                            }
                          />

                          <Divider />

                          <Typography variant="subtitle2">
                            AI writing assistant
                          </Typography>

                          <TextField
                            select
                            label="AI action"
                            value={aiAction}
                            disabled={aiEditing || section.locked}
                            onChange={(event) =>
                              setAiAction(event.target.value as PdfEditAction)
                            }
                            fullWidth
                          >
                            <MenuItem value="improve">Improve writing</MenuItem>
                            <MenuItem value="simplify">Simplify</MenuItem>
                            <MenuItem value="expand">Expand</MenuItem>
                            <MenuItem value="shorten">Shorten</MenuItem>
                            <MenuItem value="add-examples">Add examples</MenuItem>
                            <MenuItem value="fix-grammar">Fix grammar</MenuItem>
                            <MenuItem value="custom">Custom instruction</MenuItem>
                          </TextField>

                          {aiAction === "custom" && (
                            <TextField
                              label="Custom instruction"
                              placeholder="Example: Explain this with a practical Node.js example."
                              value={customInstruction}
                              onChange={(event) =>
                                setCustomInstruction(event.target.value)
                              }
                              disabled={aiEditing}
                              multiline
                              minRows={2}
                              fullWidth
                              slotProps={{ htmlInput: { maxLength: 1000 } }}
                            />
                          )}

                          <Stack
                            direction="row"
                            spacing={1}
                            flexWrap="wrap"
                            useFlexGap
                          >
                            <Button
                              variant="contained"
                              startIcon={
                                aiEditing ? (
                                  <CircularProgress size={16} color="inherit" />
                                ) : (
                                  <AutoAwesome />
                                )
                              }
                              disabled={aiEditing || section.locked}
                              onClick={() => handleAiEdit(section.id)}
                            >
                              {aiEditing
                                ? "Editing..."
                                : selectedText
                                  ? "Apply AI edit to selection"
                                  : "Apply AI edit to section"}
                            </Button>

                            <Button
                              variant="outlined"
                              disabled={aiEditing}
                              onClick={() => toggleEditor(section.id)}
                            >
                              Close editor
                            </Button>
                          </Stack>
                        </Stack>
                      ) : (
                        <Box sx={markdownSx}>
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {section.content}
                          </ReactMarkdown>
                        </Box>
                      )}

                      {sectionSources.length > 0 && (
                        <Box sx={{ mt: 1.5 }}>
                          <Typography variant="caption" color="text.secondary">
                            Sources
                          </Typography>
                          <Stack direction="column" spacing={0.5} sx={{ mt: 0.5 }}>
                            {sectionSources.map((source) => (
                              <Typography
                                key={source.sourceId}
                                variant="caption"
                                color="text.secondary"
                                sx={{ overflowWrap: "anywhere" }}
                              >
                                [{source.sourceId}] {source.title}
                                {source.pageNumber != null
                                  ? ` — page ${source.pageNumber}`
                                  : ""}
                                {source.url ? ` — ${source.url}` : ""}
                              </Typography>
                            ))}
                          </Stack>
                        </Box>
                      )}
                    </Box>
                  );
                })}

                <Stack direction="row" spacing={1}>
                  <Button
                    startIcon={<AddOutlined />}
                    onClick={addSection}
                    disabled={
                      busy || generatedDocument.sections.length >= MAX_SECTIONS
                    }
                  >
                    Add section
                  </Button>
                </Stack>

                <Typography variant="caption" color="text.secondary">
                  Created {new Date(generatedDocument.createdAt).toLocaleString()}
                </Typography>
              </Stack>
            </CardContent>
          </Card>
        )}

        <Typography variant="body2" color="text.secondary">
          <LanguageOutlined
            fontSize="small"
            sx={{ verticalAlign: "middle", mr: 0.5 }}
          />
          Source references are shown when the generated sections cite
          retrieved PDFs or web research.
        </Typography>
      </Stack>

      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={3000}
        onClose={() => setNotice("")}
        message={notice}
      />
    </Box>
  );
}