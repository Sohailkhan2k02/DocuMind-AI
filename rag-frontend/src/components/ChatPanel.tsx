import {
  ArticleOutlined,
  AutoAwesome,
  CheckOutlined,
  ContentCopyOutlined,
  EventOutlined,
  ExpandMore,
  FormatQuoteOutlined,
  KeyboardArrowDown,
  LibraryBooksOutlined,
  ListAltOutlined,
  PictureAsPdf,
  SendRounded,
  SmartToyOutlined,
  SourceOutlined,
  StopRounded,
  TravelExploreOutlined,
  TuneOutlined,
} from "@mui/icons-material";
import { CircularProgress, TextField } from "@mui/material";


import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, UIEvent } from "react";
import type { RagSource } from "../api";
import { copyText } from "../utils/format";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources?: RagSource[];
}

interface ChatPanelProps {
  messages: ChatMessage[];
  question: string;
  asking: boolean;
  selectedCount: number;
  showSources: boolean;
  onToggleSources: () => void;
  onQuestionChange: (value: string) => void;
  onSubmit: (event?: FormEvent<HTMLFormElement>, suggestedQuestion?: string) => void;
  chatEndRef: React.RefObject<HTMLDivElement | null>;
  selectedNames?: string[];
  onOpenDocuments?: () => void;
  /** Stops the current generation (aborts the stream). */
  onStop?: () => void;
  /** Human-readable status while the agent works, e.g. "Searching your PDFs…". */
  activity?: string | null;
}

const suggestions = [
  {
    title: "Summarize",
    prompt: "Summarize the selected documents",
    hint: "Get the big picture in seconds",
    Icon: ArticleOutlined,
  },
  {
    title: "Key points",
    prompt: "What are the key points?",
    hint: "Pull out what matters most",
    Icon: ListAltOutlined,
  },
  {
    title: "Dates & deadlines",
    prompt: "List important dates and deadlines",
    hint: "Never miss an important date",
    Icon: EventOutlined,
  },
];

const capabilities = [
  { label: "Cited answers", Icon: FormatQuoteOutlined },
  { label: "Multi-PDF search", Icon: LibraryBooksOutlined },
  { label: "Web search", Icon: TravelExploreOutlined },
];

/* ---------- Citation helpers ---------- */

// "1, 2" -> "[\[1\]](#cite-1) [\[2\]](#cite-2)"  (markdown links handled by the `a` renderer)
function toCiteLinks(nums: string): string {
  return nums
    .split(/[,，]/)
    .map((n) => n.trim())
    .filter(Boolean)
    .map((n) => `[\\[${n}\\]](#cite-${n})`)
    .join(" ");
}

// Converts every citation style the model may produce into a link such as [1](#cite-1):
//   【2†】  【1†source】  【3†L5-L9】  (1†)  (1†source)  [1]  [1, 2]
function linkifyCitations(text: string): string {
  return text
    .replace(/【\s*(\d+(?:\s*[,，]\s*\d+)*)[^】]*】/g, (_m, nums: string) =>
      toCiteLinks(nums),
    )
    .replace(/\(\s*(\d+)\s*†[^)]*\)/g, (_m, n: string) => toCiteLinks(n))
    .replace(
      /\[\s*(\d+(?:\s*,\s*\d+)*)\s*\](?!\()/g,
      (_m, nums: string) => toCiteLinks(nums),
    );
}

function buildMarkdownComponents(onCite: (number: number) => void): Components {
  return {
    a: ({ href, children, node: _node, ...props }) => {
      const match = href?.match(/^#cite-(\d+)$/);

      if (match) {
        return (
          <button
            type="button"
            className="citation-link"
            onClick={() => onCite(Number(match[1]))}
          >
            {children}
          </button>
        );
      }

      return (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          title={props.title}
          className={props.className}
        >
          {children}
        </a>
      );
    },
  };
}

function getSourceId(source: RagSource, index: number) {
  return (
    source.id ??
    `${source.documentId ?? source.fileName ?? "source"}-${source.chunkNumber ?? index}`
  );
}

function summarizeSources(sources: RagSource[]): Array<[string, number]> {
  const counts = new Map<string, number>();

  sources.forEach((source) => {
    const name = source.fileName ?? source.source ?? "Source";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  });

  return Array.from(counts.entries());
}

/* ---------- One message ----------
   Memoized: while an answer streams, only the streaming row re-renders
   instead of re-parsing the markdown of the whole conversation. */

interface MessageRowProps {
  message: ChatMessage;
  showSources: boolean;
  /** Changes when the global "expand/collapse all passages" button is used. */
  resetKey: number;
  streaming: boolean;
  activity: string | null;
}

const MessageRow = memo(function MessageRow({
  message,
  showSources,
  resetKey,
  streaming,
  activity,
}: MessageRowProps) {
  const sources = message.sources ?? [];
  const isAssistant = message.role === "assistant";

  const [openOverride, setOpenOverride] = useState<boolean | undefined>(undefined);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState(false);
  const cardRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const open = openOverride ?? showSources;

  // The header toggle resets every per-message override.
  useEffect(() => {
    setOpenOverride(undefined);
  }, [resetKey]);

  const text = useMemo(
    () => (isAssistant ? linkifyCitations(message.content) : message.content),
    [isAssistant, message.content],
  );

  // `number` is the 1-based citation number shown in the answer text.
  function handleCite(number: number) {
    const index = number - 1;

    if (!sources[index]) {
      console.warn(
        `[CITATION] No source for [${number}] — this message has ${sources.length} source(s).`,
      );
      return;
    }

    const scrollToCard = () => {
      const element = cardRefs.current[index];
      if (!element) return;

      element.scrollIntoView({ behavior: "smooth", block: "center" });
      element.classList.add("source-flash");
      window.setTimeout(() => element.classList.remove("source-flash"), 1500);
    };

    if (!open) {
      setOpenOverride(true);
      window.setTimeout(scrollToCard, 150);
    } else {
      scrollToCard();
    }
  }

  // Keep the markdown components stable between renders, otherwise React
  // would remount every citation button on each streamed token.
  const citeRef = useRef(handleCite);
  citeRef.current = handleCite;

  const components = useMemo(
    () => buildMarkdownComponents((number) => citeRef.current(number)),
    [],
  );

  async function handleCopy() {
    if (await copyText(message.content)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    }
  }

  return (
    <div className={`message-row ${message.role}`}>
      {isAssistant && (
        <span className="chat-avatar sm">
          <SmartToyOutlined sx={{ fontSize: 18 }} />
        </span>
      )}

      <div className="message-content">
        <div className="message-author">{isAssistant ? "DocuMind" : "You"}</div>

        
        {streaming && (activity || !message.content) && (
          <div className="thinking-state" role="status" aria-live="polite">
            <div className="typing" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <span className="thinking-label">
              {activity || "Thinking…"}
            </span>
          </div>
        )}

        {message.content && (
          <div
            className={`message-bubble ${message.role} ${
              streaming ? "streaming" : ""
            }`}
          >
            <div className="markdown-content">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={components}
              >
                {text}
              </ReactMarkdown>
            </div>
          </div>
        )}

        {isAssistant && !streaming && message.content && (
          <div className="msg-actions">
            <button
              type="button"
              className="ui-btn ui-btn-ghost ui-btn-sm"
              onClick={() => void handleCopy()}
            >
              {copied ? (
                <CheckOutlined sx={{ fontSize: 15 }} />
              ) : (
                <ContentCopyOutlined sx={{ fontSize: 15 }} />
              )}
              {copied ? "Copied" : "Copy"}
            </button>

            {sources.length > 0 && (
              <button
                type="button"
                className="ui-btn ui-btn-ghost ui-btn-sm"
                aria-expanded={open}
                onClick={() => setOpenOverride(!open)}
              >
                <SourceOutlined sx={{ fontSize: 15 }} />
                {sources.length} source{sources.length === 1 ? "" : "s"}
                <ExpandMore sx={{ fontSize: 17 }} className={`chev ${open ? "flip" : ""}`} />
              </button>
            )}
          </div>
        )}

        {isAssistant && !streaming && sources.length > 0 && (
          <div className="src-box">
            <div className="src-summary">
              {summarizeSources(sources).map(([name, count]) => (
                <span key={name} className="ui-pill tone-primary src-file" title={name}>
                  <PictureAsPdf sx={{ fontSize: 13 }} />
                  <span className="chip-text">{name}</span>
                  <b>×{count}</b>
                </span>
              ))}
            </div>

            {open &&
              sources.map((source, index) => {
                const long = source.text.length > 240;
                const isExpanded = expanded.has(index);
                const percent =
                  source.score != null
                    ? Math.max(0, Math.min(100, Math.round(source.score * 100)))
                    : null;

                return (
                  <div
                    key={`${getSourceId(source, index)}-${index}`}
                    ref={(element) => {
                      cardRefs.current[index] = element;
                    }}
                    data-source-id={getSourceId(source, index)}
                    className="src-card"
                  >
                    <div className="src-head">
                      <span className="src-num">{index + 1}</span>
                      <PictureAsPdf sx={{ fontSize: 16, color: "var(--red)" }} />
                      <span className="source-filename">
                        {source.fileName ?? source.source ?? "Source document"}
                      </span>
                      {source.pageNumber != null && (
                        <span className="ui-pill tone-primary">Page {source.pageNumber}</span>
                      )}
                      {source.chunkNumber != null && (
                        <span className="ui-pill tone-muted">Chunk {source.chunkNumber}</span>
                      )}
                    </div>

                    {percent != null && (
                      <div className="src-match" title={`${percent}% similarity`}>
                        <span className="src-match-bar">
                          <i style={{ width: `${percent}%` }} />
                        </span>
                        <em>{percent}% match</em>
                      </div>
                    )}

                    <p className={`source-text ${isExpanded ? "expanded" : ""}`}>{source.text}</p>

                    {long && (
                      <button
                        type="button"
                        className="ui-link"
                        onClick={() =>
                          setExpanded((current) => {
                            const next = new Set(current);
                            if (next.has(index)) next.delete(index);
                            else next.add(index);
                            return next;
                          })
                        }
                      >
                        {isExpanded ? "Show less" : "Show more"}
                      </button>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
});

/* ---------- Panel ---------- */

export default function ChatPanel({
  messages,
  question,
  asking,
  selectedCount,
  showSources,
  onToggleSources,
  onQuestionChange,
  onSubmit,
  chatEndRef,
  selectedNames = [],
  onOpenDocuments,
  onStop,
  activity = null,
}: ChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true); // follow new content only while the user is at the bottom
  const [showJump, setShowJump] = useState(false);
  const [resetKey, setResetKey] = useState(0);

  const totalPassages = messages.reduce((sum, m) => sum + (m.sources?.length ?? 0), 0);

  const lastMessage = messages.at(-1);
  const streamingId = asking && lastMessage?.role === "assistant" ? lastMessage.id : null;

  function toggleAllSources() {
    setResetKey((key) => key + 1);
    onToggleSources();
  }

  // Sending a question always jumps to the bottom.
  useEffect(() => {
    if (asking) stickRef.current = true;
  }, [asking]);

  // Follow the stream — instantly while generating (smooth scrolling every
  // token fights itself), smoothly otherwise.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !stickRef.current) return;

    element.scrollTo({ top: element.scrollHeight, behavior: asking ? "auto" : "smooth" });
  }, [messages, asking, activity]);

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;

    stickRef.current = nearBottom;
    setShowJump(!nearBottom);
  }

  function jumpToLatest() {
    const element = scrollRef.current;
    if (!element) return;

    stickRef.current = true;
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }

  // Enter sends, Shift+Enter inserts a new line
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!asking && question.trim()) onSubmit();
    }
  }

  return (
    <div className="chat-panel">
      {/* ----- Header ----- */}
      <div className="chat-heading">
        <span className="chat-avatar">
          <SmartToyOutlined />
        </span>

        <div className="chat-heading-main">
          <div className="panel-title">Document assistant</div>
          <div className="panel-caption">Answers grounded in your selected PDFs</div>
        </div>

        <div className="chat-heading-pills">
          <span className="ui-pill tone-muted">{messages.length} messages</span>
          {totalPassages > 0 && (
            <span className="ui-pill tone-accent">{totalPassages} passages cited</span>
          )}
        </div>

        <button
          type="button"
          className={`ui-icon-btn ${showSources ? "on" : ""}`}
          title={showSources ? "Collapse all source passages" : "Expand all source passages"}
          aria-label="Toggle source passages"
          aria-pressed={showSources}
          onClick={toggleAllSources}
        >
          <TuneOutlined sx={{ fontSize: 19 }} />
        </button>
      </div>

      {/* ----- Context bar ----- */}
      <div className="chat-ctx">
        <span className="icon-box sm">
          <SourceOutlined sx={{ fontSize: 17 }} />
        </span>

        <div className="chat-ctx-main">
          <div className="ui-label">Active sources</div>

          {selectedNames.length ? (
            <div className="active-doc-chips">
              {selectedNames.slice(0, 3).map((name, index) => (
                <span key={`${name}-${index}`} className="ui-pill tone-primary active-doc-chip" title={name}>
                  <PictureAsPdf sx={{ fontSize: 13 }} />
                  <span className="chip-text">{name}</span>
                </span>
              ))}
              {selectedNames.length > 3 && (
                <span className="ui-pill tone-muted">+{selectedNames.length - 3} more</span>
              )}
            </div>
          ) : (
            <div className="panel-caption">
              General chat and web search — select PDFs in the Documents tab for document context
            </div>
          )}
        </div>

        <span className={`ui-pill ${selectedCount ? "tone-primary" : "tone-muted"}`}>
          {selectedCount} selected
        </span>

        {onOpenDocuments && (
          <button type="button" className="ui-btn ui-btn-sm" onClick={onOpenDocuments}>
            Manage
          </button>
        )}
      </div>

      {/* ----- Messages ----- */}
      <div className="chat-scroll-wrap">
        <div className="chat-messages" ref={scrollRef} onScroll={handleScroll}>
          {messages.length === 0 ? (
            <div className="welcome-state">
              <span className="welcome-orb">
                <AutoAwesome />
              </span>

              <h3 className="welcome-title">Ask your documents anything</h3>

              <p className="welcome-description">
                Select your PDFs in the Documents tab, then ask a question. The assistant retrieves
                the most relevant passages and cites them in its answer.
              </p>

              <div className="suggestion-grid">
                {suggestions.map(({ title, prompt, hint, Icon }) => (
                  <button
                    key={title}
                    type="button"
                    className="suggestion-card"
                    disabled={asking}
                    onClick={() => onSubmit(undefined, prompt)}
                  >
                    <span className="suggestion-icon">
                      <Icon fontSize="small" />
                    </span>
                    <span className="suggestion-text">
                      <b>{title}</b>
                      <small>{hint}</small>
                    </span>
                    <SendRounded sx={{ fontSize: 16 }} className="suggestion-go" />
                  </button>
                ))}
              </div>

              <div className="capability-row">
                {capabilities.map(({ label, Icon }) => (
                  <span key={label} className="ui-pill tone-muted">
                    <Icon sx={{ fontSize: 14 }} />
                    {label}
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="chat-stack">
              {messages.map((message) => {
                const isStreaming = message.id === streamingId;

                return (
                  <MessageRow
                    key={message.id}
                    message={message}
                    showSources={showSources}
                    resetKey={resetKey}
                    streaming={isStreaming}
                    activity={isStreaming ? activity : null}
                  />
                );
              })}
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {showJump && messages.length > 0 && (
          <button type="button" className="jump-latest" onClick={jumpToLatest}>
            <KeyboardArrowDown sx={{ fontSize: 18 }} />
            {asking ? "Follow answer" : "Jump to latest"}
          </button>
        )}
      </div>

      {/* ----- Composer ----- */}
      <form className="chat-composer" onSubmit={(event) => onSubmit(event)}>
        <TextField
          fullWidth
          multiline
          maxRows={5}
          size="small"
          placeholder={
            asking
              ? "Answering… you can type your next question"
              : selectedCount
                ? "Ask about your PDFs, or ask anything else…"
                : "Ask your AI assistant anything…"
          }
          value={question}
          onChange={(event) => onQuestionChange(event.target.value)}
          onKeyDown={handleKeyDown}
          slotProps={{ htmlInput: { maxLength: 5000 } }}
        />

        {asking ? (
          <button
            type="button"
            className="ui-btn chat-send stop"
            onClick={onStop}
            disabled={!onStop}
            aria-label="Stop generating"
            title="Stop generating"
          >
            <StopRounded sx={{ fontSize: 22 }} />
          </button>
        ) : (
          <button
            type="submit"
            className="ui-btn ui-btn-primary chat-send"
            disabled={!question.trim()}
            aria-label="Send message"
          >
            <SendRounded sx={{ fontSize: 20 }} />
          </button>
        )}

        <div className="composer-foot">
          <span>{question.length}/5000</span>
          <span>Enter to send · Shift+Enter for a new line</span>
          <span>AI answers can be inaccurate — verify against the sources.</span>
        </div>
      </form>
    </div>
  );
}