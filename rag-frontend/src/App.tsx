import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  AppBar,
  Box,
  Chip,
  Container,
  CssBaseline,
  IconButton,
  Snackbar,
  Tab,
  Tabs,
  ThemeProvider,
  Toolbar,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  AutoAwesome,
  CheckCircle,
  ChatBubbleOutlined,
  DarkModeOutlined,
  FolderOpenOutlined,
  LightModeOutlined,
  PsychologyOutlined,
  WorkOutlined,
} from "@mui/icons-material";
import PictureAsPdfOutlined from "@mui/icons-material/PictureAsPdfOutlined";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";

import "./App.css";
import "./polish.css";
import { getTheme, type ThemeMode } from "./theme";
import {
  askAgentQuestion,
  deleteDocument,
  getApiError,
  getDocuments,
  uploadDocuments,
  getConversations,
  getConversation,
  deleteConversation,
  getRecentBackgroundJobs,
  getBackgroundJob,
  type RagDocument,
  type Conversation,
  type PdfUploadJob,
} from "./api";

import ConversationSidebar from "./components/ConversationSidebar";
import DocumentLibrary from "./components/DocumentLibrary";
import ChatPanel, { type ChatMessage } from "./components/ChatPanel";
import BackgroundJobsPanel from "./components/BackgroundJobsPanel";
import MemoryManager from "./components/MemoryManager";
import StudyStudio from "./components/StudyStudio";
import ExecutionDebugger from "./components/ExecutionDebugger";
import PdfCreator from "./components/PdfCreator";

type View =
  | "chat"
  | "documents"
  | "memories"
  | "jobs"
  | "execution"
  | "study"
  | "pdf-creator";

const THEME_KEY = "documind-theme";

function getInitialMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Storage can be blocked; fall through to the system preference.
  }

  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

function formatSize(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
}

// What the user sees while the agent is using a tool.
function describeTool(tool?: string): string {
  switch (tool) {
    case "search_selected_pdfs":
      return "Searching your PDFs…";
    case "web_search":
      return "Searching the web…";
    case "save_memory":
      return "Saving to memory…";
    case "search_memories":
      return "Checking your memories…";
    case "forget_memory":
      return "Updating your memories…";
    default:
      return "Working on it…";
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: string }).name === "AbortError"
  );
}

export default function App() {
  const [mode, setMode] = useState<ThemeMode>(getInitialMode);
  const theme = useMemo(() => getTheme(mode), [mode]);

  const [documents, setDocuments] = useState<RagDocument[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [loadingDocuments, setLoadingDocuments] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [activity, setActivity] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showSources, setShowSources] = useState(true);
  const [view, setView] = useState<View>("chat");
  const [indexingJobs, setIndexingJobs] = useState<PdfUploadJob[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const initializedConversationsRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const [conversationId, setConversationId] = useState<string | undefined>();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [currentRunId, setCurrentRunId] = useState<string | undefined>();
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [deletingConversationId, setDeletingConversationId] = useState<
    string | null
  >(null);

  // Apply + remember the theme. Layout effect avoids a flash of the wrong theme.
  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-theme", mode);

    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Ignore storage errors.
    }
  }, [mode]);

  const toggleMode = () => setMode((current) => (current === "dark" ? "light" : "dark"));

  const selectedDocuments = useMemo(
    () => documents.filter((doc) => selectedIds.includes(doc.documentId)),
    [documents, selectedIds],
  );

  const selectedNames = useMemo(
    () => selectedDocuments.map((doc) => doc.fileName),
    [selectedDocuments],
  );

  const totalSize = useMemo(
    () => documents.reduce((sum, doc) => sum + (doc.size ?? 0), 0),
    [documents],
  );

  const refreshDocuments = useCallback(async () => {
    setLoadingDocuments(true);
    setError("");

    try {
      const result = await getDocuments();
      setDocuments(result);

      const availableIds = new Set(result.map((doc) => doc.documentId));
      setSelectedIds((previous) => {
        const stillAvailable = previous.filter((id) => availableIds.has(id));
        return stillAvailable.length
          ? stillAvailable
          : result.map((doc) => doc.documentId);
      });
    } catch (err: unknown) {
      setError(
        `Couldn't load your documents. ${getApiError(err)} Check that the backend document API is running.`,
      );
    } finally {
      setLoadingDocuments(false);
    }
  }, []);

  const dismissIndexingJob = (jobId: string) => {
    setIndexingJobs((current) =>
      current.filter((job) => job.jobId !== jobId || job.status !== "failed"),
    );
  };

  useEffect(() => {
    let cancelled = false;

    async function loadRecentPdfJobs() {
      try {
        const jobs = await getRecentBackgroundJobs(50);

        if (cancelled) return;

        const pdfJobs: PdfUploadJob[] = jobs
          .filter(
            (job) =>
              job.type === "pdf_indexing" &&
              job.input?.documentId &&
              job.input?.fileName,
          )
          .map((job) => ({
            jobId: job.jobId,
            documentId: job.input!.documentId!,
            fileName: job.input!.fileName!,
            status: job.status,
            error: job.error,
          }));

        setIndexingJobs((current) => {
          const merged = new Map(pdfJobs.map((job) => [job.jobId, job]));

          // Preserve jobs uploaded during this session.
          current.forEach((job) => {
            if (!merged.has(job.jobId)) {
              merged.set(job.jobId, job);
            }
          });

          return Array.from(merged.values());
        });
      } catch (err) {
        console.error("Failed to load PDF indexing jobs:", err);
      }
    }

    void loadRecentPdfJobs();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const activeJobs = indexingJobs.filter(
      (job) => job.status === "queued" || job.status === "running",
    );

    // No active PDF jobs means no polling.
    if (activeJobs.length === 0) return;

    let cancelled = false;
    let timer: number | undefined;

    async function pollActiveJobs() {
      try {
        const updates = await Promise.all(
          activeJobs.map(async (job) => {
            try {
              const latest = await getBackgroundJob(job.jobId);

              return {
                jobId: job.jobId,
                status: latest.status,
                error: latest.error,
              };
            } catch (err) {
              console.error(`Failed to refresh indexing job ${job.jobId}:`, err);
              return null;
            }
          }),
        );

        if (cancelled) return;

        // Work out which jobs just finished from `updates` (not inside the
        // state updater, which React may run later).
        const finished = updates.filter(
          (update): update is NonNullable<typeof update> =>
            update !== null &&
            (update.status === "succeeded" || update.status === "failed"),
        );

        setIndexingJobs((current) =>
          current.map((job) => {
            const update = updates.find((item) => item?.jobId === job.jobId);
            return update
              ? { ...job, status: update.status, error: update.error }
              : job;
          }),
        );

        if (finished.length > 0) {
          const newDocumentIds = finished
            .filter((update) => update.status === "succeeded")
            .map(
              (update) =>
                activeJobs.find((job) => job.jobId === update.jobId)?.documentId,
            )
            .filter((id): id is string => Boolean(id));

          await refreshDocuments();

          // Auto-select freshly indexed PDFs so they're used straight away.
          if (newDocumentIds.length > 0) {
            setSelectedIds((current) => [...new Set([...current, ...newDocumentIds])]);
          }
        }
      } finally {
        if (!cancelled) {
          timer = window.setTimeout(() => {
            void pollActiveJobs();
          }, 3000);
        }
      }
    }

    timer = window.setTimeout(() => {
      void pollActiveJobs();
    }, 3000);

    return () => {
      cancelled = true;
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
    };
  }, [indexingJobs, refreshDocuments]);

  const refreshConversations = useCallback(async (): Promise<Conversation[]> => {
    const result = await getConversations();
    setConversations(result);
    return result;
  }, []);

  const openConversation = useCallback(
    async (id: string) => {
      if (loadingConversation || asking) return;

      setLoadingConversation(true);
      setError("");

      try {
        const result = await getConversation(id);
        setConversationId(result.conversation._id);
        setView("chat");

        const lastUserMessage = [...result.messages]
          .reverse()
          .find((message) => message.role === "user");
        const savedDocumentIds = lastUserMessage?.metadata?.documentIds;

        // Only restore a non-empty saved selection. An empty list (a message
        // sent with no PDFs) must not wipe the current selection.
        if (Array.isArray(savedDocumentIds) && savedDocumentIds.length > 0) {
          setSelectedIds(savedDocumentIds);
        }

        setMessages(
          result.messages
            .filter(
              (message) =>
                message.role === "user" || message.role === "assistant",
            )
            .map((message) => ({
              id: message._id,
              role: message.role as "user" | "assistant",
              content: message.content,
              sources: message.sources ?? [],
            })),
        );
      } catch (err: unknown) {
        setError(`Couldn't load this conversation. ${getApiError(err)}`);
      } finally {
        setLoadingConversation(false);
      }
    },
    [asking, loadingConversation],
  );

  function startNewChat() {
    if (asking || loadingConversation) return;
    setConversationId(undefined);
    setMessages([]);
    setQuestion("");
    setError("");
    setView("chat");
    setNotice("Started a new chat.");
    setCurrentRunId(undefined);
  }

  async function handleDeleteConversation(conversation: Conversation) {
    const confirmed = window.confirm(
      `Delete "${conversation.title}" and all its messages? This cannot be undone.`,
    );
    if (!confirmed) return;

    setDeletingConversationId(conversation._id);
    setError("");

    try {
      await deleteConversation(conversation._id);
      setConversations((current) =>
        current.filter((item) => item._id !== conversation._id),
      );

      if (conversationId === conversation._id) {
        setConversationId(undefined);
        setMessages([]);
        setQuestion("");
      }

      setNotice("Conversation deleted.");
    } catch (err: unknown) {
      setError(`Couldn't delete the conversation. ${getApiError(err)}`);
    } finally {
      setDeletingConversationId(null);
    }
  }

  const initializeConversations = useCallback(async () => {
    setLoadingConversations(true);

    try {
      const result = await refreshConversations();
      const latestActive = result.find(
        (conversation) => conversation.status === "active",
      );

      if (latestActive) {
        await openConversation(latestActive._id);
      }
    } catch (err: unknown) {
      setError(`Couldn't load conversation history. ${getApiError(err)}`);
    } finally {
      setLoadingConversations(false);
    }
  }, [openConversation, refreshConversations]);

  useEffect(() => {
    void refreshDocuments();
  }, [refreshDocuments]);

  useEffect(() => {
    if (initializedConversationsRef.current) return;
    initializedConversationsRef.current = true;
    void initializeConversations();
  }, [initializeConversations]);

  // Chat auto-scrolling now lives in ChatPanel (it only follows the stream
  // while you are at the bottom), so the old scroll-on-every-token effect is gone.

  function toggleDocument(id: string) {
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }

  function addPdfFiles(incoming: File[]) {
    const valid = incoming.filter(
      (file) =>
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf"),
    );

    if (valid.length !== incoming.length) {
      setError("Only PDF files are supported.");
    }

    setFiles((current) => {
      const combined = [...current, ...valid];
      const unique = new Map(
        combined.map((file) => [
          `${file.name}-${file.size}-${file.lastModified}`,
          file,
        ]),
      );
      return Array.from(unique.values());
    });
  }

  function handleFileSelection(event: React.ChangeEvent<HTMLInputElement>) {
    addPdfFiles(Array.from(event.target.files ?? []));
    event.target.value = "";
  }

  function handleDropFiles(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    addPdfFiles(Array.from(event.dataTransfer.files));
  }

  async function handleUpload() {
    if (!files.length || uploading) return;

    setUploading(true);
    setUploadProgress(0);
    setError("");

    try {
      const response = await uploadDocuments(files, setUploadProgress);

      setFiles([]);
      setUploadProgress(100);

      if (response.jobs.length > 0) {
        setIndexingJobs((current) => {
          const merged = new Map(current.map((job) => [job.jobId, job]));
          response.jobs.forEach((job) => merged.set(job.jobId, job));
          return Array.from(merged.values());
        });
      }

      const queuedCount = response.jobs.length;
      const failedCount = response.failures.length;

      setNotice(
        `${queuedCount} PDF(s) queued for indexing` +
          (failedCount ? `; ${failedCount} upload(s) failed.` : "."),
      );

      if (failedCount) {
        setError(
          response.failures
            .map((failure) => `${failure.fileName}: ${failure.error}`)
            .join("\n"),
        );
      }
    } catch (err: unknown) {
      setError(`Upload failed. ${getApiError(err)}`);
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(doc: RagDocument) {
    const confirmed = window.confirm(
      `Delete "${doc.fileName}" and its indexed chunks? This cannot be undone.`,
    );
    if (!confirmed) return;

    setDeletingId(doc.documentId);
    setError("");

    try {
      await deleteDocument(doc.documentId);
      setDocuments((current) =>
        current.filter((item) => item.documentId !== doc.documentId),
      );
      setSelectedIds((current) =>
        current.filter((id) => id !== doc.documentId),
      );
      setNotice("Document deleted.");
    } catch (err: unknown) {
      setError(`Could not delete the document. ${getApiError(err)}`);
    } finally {
      setDeletingId(null);
    }
  }

  function handleStop() {
    abortRef.current?.abort();
  }

  async function handleAsk(
    event?: React.FormEvent<HTMLFormElement>,
    suggestedQuestion?: string,
  ) {
    event?.preventDefault();

    const text = (suggestedQuestion ?? question).trim();
    if (!text || asking) return;

    const userMessage: ChatMessage = {
      id: makeId(),
      role: "user",
      content: text,
    };

    // One assistant message that grows while the answer streams in.
    const assistantId = makeId();

    setMessages((current) => [
      ...current,
      userMessage,
      { id: assistantId, role: "assistant", content: "", sources: [] },
    ]);

    setQuestion("");
    setAsking(true);
    setActivity("Thinking…");
    setError("");

    const controller = new AbortController();
    abortRef.current = controller;

    // Streamed tokens arrive far faster than the screen refreshes. Collect
    // them and update React at most once per animation frame — otherwise the
    // chat re-renders for every single token and feels laggy.
    let pending = "";
    let frame: number | null = null;

    const appendToAnswer = (chunk: string) => {
      setMessages((current) =>
        current.map((message) =>
          message.id === assistantId
            ? { ...message, content: message.content + chunk }
            : message,
        ),
      );
    };

    const flush = () => {
      frame = null;
      if (!pending) return;

      const chunk = pending;
      pending = "";
      appendToAnswer(chunk);
    };

    const cancelScheduledFlush = () => {
      if (frame !== null) {
        cancelAnimationFrame(frame);
        frame = null;
      }
    };

    try {
      // Send only IDs that still exist, so the request always matches
      // what the Chat header shows as selected.
      const activeIds = selectedDocuments.map((doc) => doc.documentId);

      const result = await askAgentQuestion(
        text,
        activeIds,
        conversationId,
        (streamEvent) => {
          switch (streamEvent.type) {
            case "start":
              setCurrentRunId(streamEvent.runId);
              setConversationId(streamEvent.conversationId);
              break;

            case "status":
              setActivity(describeTool(streamEvent.tool));
              break;

            case "token":
              setActivity(null);
              pending += streamEvent.text;
              if (frame === null) frame = requestAnimationFrame(flush);
              break;

            case "complete":
              // The saved answer replaces whatever was streamed.
              cancelScheduledFlush();
              pending = "";
              setMessages((current) =>
                current.map((message) =>
                  message.id === assistantId
                    ? {
                        ...message,
                        content: streamEvent.answer,
                        sources: streamEvent.sources ?? [],
                      }
                    : message,
                ),
              );
              break;

            case "error":
              // askAgentQuestion throws right after reporting this event.
              break;
          }
        },
        controller.signal,
      );

      setCurrentRunId(result.runId);
      setConversationId(result.conversationId);

      void refreshConversations().catch(() => {
        setNotice(
          "Answer received, but conversation history could not refresh.",
        );
      });
    } catch (err: unknown) {
      // Keep whatever text the user already saw.
      cancelScheduledFlush();
      if (pending) {
        appendToAnswer(pending);
        pending = "";
      }

      // Drop the placeholder only if nothing was streamed into it.
      setMessages((current) =>
        current.filter(
          (message) => message.id !== assistantId || message.content.trim(),
        ),
      );

      if (isAbortError(err)) {
        setNotice("Generation stopped.");
      } else {
        setError(`Couldn't generate an answer. ${getApiError(err)}`);
      }
    } finally {
      cancelScheduledFlush();
      abortRef.current = null;
      setAsking(false);
      setActivity(null);
    }
  }

  const paneClass = (name: View, scroll = false) =>
    `view-pane ${scroll ? "scroll" : ""} ${view === name ? "" : "hidden"}`;

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />

      <Box className="app-shell">
        <AppBar position="sticky" elevation={0} className="topbar">
          <Toolbar className="toolbar">
            <Box className="brand-mark">
              <AutoAwesome fontSize="small" />
            </Box>
            <Box>
              <Typography className="brand-title">DocuMind</Typography>
              <Typography className="brand-subtitle">
                Your private AI workspace
              </Typography>
            </Box>
            <Box sx={{ flex: 1 }} />
            <Chip
              icon={<CheckCircle />}
              label="RAG workspace"
              size="small"
              color="primary"
              variant="outlined"
              className="workspace-chip"
            />

            <Tooltip
              title={mode === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            >
              <IconButton
                onClick={toggleMode}
                className="theme-toggle"
                aria-label="Toggle light and dark theme"
              >
                {mode === "dark" ? <LightModeOutlined /> : <DarkModeOutlined />}
              </IconButton>
            </Tooltip>
          </Toolbar>
        </AppBar>

        <Container maxWidth={false} className="main-container" sx={{ maxWidth: 1600 }}>
          {error && (
            <Alert severity="error" onClose={() => setError("")} sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}

          <Box className="workspace">
            {/* Left column: chat history only */}
            <Box className="sidebar">
              <ConversationSidebar
                conversations={conversations}
                conversationId={conversationId}
                loadingConversations={loadingConversations}
                loadingConversation={loadingConversation}
                asking={asking}
                deletingConversationId={deletingConversationId}
                onNewChat={startNewChat}
                onOpenConversation={(id) => void openConversation(id)}
                onDeleteConversation={(conversation) =>
                  void handleDeleteConversation(conversation)
                }
                formatDate={formatDate}
              />
            </Box>

            {/* Right column: Chat / Documents / Memories / Jobs / Execution / Study / PDF Creator */}
            <Box className="card main-card">
              <Tabs
                value={view}
                onChange={(_, next: View) => setView(next)}
                className="main-tabs"
                variant="scrollable"
                scrollButtons="auto"
              >
                <Tab
                  value="chat"
                  icon={<ChatBubbleOutlined fontSize="small" />}
                  iconPosition="start"
                  label="Chat"
                />
                <Tab
                  value="documents"
                  icon={<FolderOpenOutlined fontSize="small" />}
                  iconPosition="start"
                  label={`Documents${documents.length ? ` (${documents.length})` : ""}`}
                />
                <Tab
                  value="memories"
                  icon={<PsychologyOutlined fontSize="small" />}
                  iconPosition="start"
                  label="Memories"
                />
                <Tab
                  value="jobs"
                  icon={<WorkOutlined fontSize="small" />}
                  iconPosition="start"
                  label="Jobs"
                />
                <Tab
                  value="execution"
                  icon={<AccountTreeOutlinedIcon fontSize="small" />}
                  iconPosition="start"
                  label="Execution"
                />
                <Tab
                  value="study"
                  icon={<AutoAwesome fontSize="small" />}
                  iconPosition="start"
                  label="Study Studio"
                />
                <Tab
                  value="pdf-creator"
                  icon={<PictureAsPdfOutlined fontSize="small" />}
                  iconPosition="start"
                  label="AI PDF Creator"
                />
              </Tabs>

              <Box className="main-body">
                {/* All panes stay mounted so job polling, uploads and drafts survive tab switches */}
                <Box className={paneClass("chat")}>
                  <ChatPanel
                    messages={messages}
                    question={question}
                    asking={asking}
                    activity={activity}
                    onStop={handleStop}
                    selectedCount={selectedDocuments.length}
                    selectedNames={selectedNames}
                    onOpenDocuments={() => setView("documents")}
                    showSources={showSources}
                    onToggleSources={() => setShowSources((current) => !current)}
                    onQuestionChange={setQuestion}
                    onSubmit={(event, suggestedQuestion) =>
                      void handleAsk(event, suggestedQuestion)
                    }
                    chatEndRef={chatEndRef}
                  />
                </Box>

                <Box className={paneClass("documents")}>
                  <DocumentLibrary
                    documents={documents}
                    selectedIds={selectedIds}
                    indexingJobs={indexingJobs}
                    onDismissIndexingJob={dismissIndexingJob}
                    files={files}
                    uploadProgress={uploadProgress}
                    uploading={uploading}
                    loadingDocuments={loadingDocuments}
                    deletingId={deletingId}
                    fileInputRef={fileInputRef}
                    totalSize={totalSize}
                    formatSize={formatSize}
                    formatDate={formatDate}
                    onToggleDocument={toggleDocument}
                    onSelectAll={() =>
                      setSelectedIds(documents.map((doc) => doc.documentId))
                    }
                    onClearSelection={() => setSelectedIds([])}
                    onFileSelection={handleFileSelection}
                    onDropFiles={handleDropFiles}
                    onUpload={() => void handleUpload()}
                    onRemoveQueuedFile={(index) =>
                      setFiles((current) => current.filter((_, i) => i !== index))
                    }
                    onDeleteDocument={(doc) => void handleDelete(doc)}
                    onRefresh={() => void refreshDocuments()}
                  />
                </Box>

                <Box className={paneClass("study", true)}>
                  <StudyStudio
                    documents={documents}
                    selectedIds={selectedIds}
                    loadingDocuments={loadingDocuments}
                    onToggleDocument={toggleDocument}
                  />
                </Box>

                <Box className={paneClass("memories", true)}>
                  <MemoryManager onNotice={setNotice} />
                </Box>

                <Box className={paneClass("jobs", true)}>
                  <BackgroundJobsPanel
                    selectedDocumentIds={selectedIds}
                    conversationId={conversationId}
                    onNotice={setNotice}
                  />
                </Box>

                <Box className={paneClass("execution", true)}>
                  <ExecutionDebugger
                    conversationId={conversationId}
                    currentRunId={currentRunId}
                  />
                </Box>

                <Box className={paneClass("pdf-creator", true)}>
                  <PdfCreator
                    documents={documents}
                    selectedIds={selectedIds}
                    loadingDocuments={loadingDocuments}
                    onToggleDocument={toggleDocument}
                  />
                </Box>
              </Box>
            </Box>
          </Box>

          <Box className="footer">
            <Typography>DocuMind · Retrieval-Augmented Generation</Typography>
            <Typography>Powered by your document knowledge base</Typography>
          </Box>
        </Container>

        <Snackbar
          open={Boolean(notice)}
          autoHideDuration={3500}
          onClose={() => setNotice("")}
          message={notice}
        />
      </Box>
    </ThemeProvider>
  );
}