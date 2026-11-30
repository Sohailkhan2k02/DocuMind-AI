import { useCallback, useEffect, useMemo, useState } from "react";
import { CircularProgress } from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import BuildOutlinedIcon from "@mui/icons-material/BuildOutlined";
import MemoryOutlinedIcon from "@mui/icons-material/MemoryOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import UnfoldMoreIcon from "@mui/icons-material/UnfoldMore";
import UnfoldLessIcon from "@mui/icons-material/UnfoldLess";
import SpeedOutlinedIcon from "@mui/icons-material/SpeedOutlined";
import {
  getAgentRun,
  getAgentRunEvents,
  getConversationAgentRuns,
  getApiError,
  type AgentRun,
  type AgentRunEvent,
} from "../api";

interface ExecutionDebuggerProps {
  conversationId?: string;
  currentRunId?: string;
}

type Kind = "tool" | "model" | "node" | "error";
type Filter = "all" | Kind;

/* ---------- helpers ---------- */

function formatDuration(ms?: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatDateTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function formatTime(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleTimeString();
}

function formatJson(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function eventLabel(event: AgentRunEvent): string {
  const labels: Record<string, string> = {
    graph_start: "Graph started",
    graph_end: "Graph finished",
    node_start: "Node started",
    node_end: "Node finished",
    tool_start: "Tool started",
    tool_end: "Tool finished",
    model_usage: "Model call",
    error: "Error",
  };

  return labels[event.eventType] ?? event.eventType;
}

function eventKind(event: AgentRunEvent): Kind {
  if (event.eventType === "error" || event.status === "failed") return "error";
  if (event.eventType === "tool_start" || event.eventType === "tool_end") return "tool";
  if (event.eventType === "model_usage") return "model";
  return "node";
}

function KindIcon({ kind }: { kind: Kind }) {
  switch (kind) {
    case "tool":
      return <BuildOutlinedIcon fontSize="inherit" />;
    case "model":
      return <MemoryOutlinedIcon fontSize="inherit" />;
    case "error":
      return <ErrorOutlineIcon fontSize="inherit" />;
    default:
      return <AccountTreeOutlinedIcon fontSize="inherit" />;
  }
}

function isActive(status?: string) {
  return status === "running" || status === "queued";
}

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All" },
  { id: "tool", label: "Tools" },
  { id: "model", label: "Model" },
  { id: "node", label: "Nodes" },
  { id: "error", label: "Errors" },
];

/* ---------- small components ---------- */

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  const [copied, setCopied] = useState(false);
  const text = formatJson(value);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Clipboard may be unavailable (insecure context); ignore.
    }
  }

  return (
    <div className="exec-json-block">
      <div className="exec-json-head">
        <span>{label}</span>
        {text && (
          <button type="button" className="exec-link-btn" onClick={() => void copy()}>
            <ContentCopyIcon sx={{ fontSize: 13 }} />
            {copied ? "Copied" : "Copy"}
          </button>
        )}
      </div>
      {text ? (
        <pre className="exec-json">{text}</pre>
      ) : (
        <div className="exec-json-empty">No data recorded</div>
      )}
    </div>
  );
}

function StatusPill({ status }: { status?: string }) {
  return (
    <span className={`exec-status exec-status-${status ?? "unknown"}`}>
      <i className="exec-status-dot" />
      {status ?? "unknown"}
    </span>
  );
}

/* ---------- main component ---------- */

export default function ExecutionDebugger({
  conversationId,
  currentRunId,
}: ExecutionDebuggerProps) {
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [events, setEvents] = useState<AgentRunEvent[]>([]);
  const [runStatus, setRunStatus] = useState<string>();
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const selectedRun = useMemo(
    () => runs.find((run) => run._id === selectedRunId),
    [runs, selectedRunId],
  );

  const displayedStatus = runStatus ?? selectedRun?.status;

  const loadEvents = useCallback(async (runId: string, silent = false) => {
    if (!silent) setLoadingEvents(true);

    try {
      const result = await getAgentRunEvents(runId);
      setEvents(result.events);
      setRunStatus(result.status);
      if (!silent) setError("");
    } catch (err: unknown) {
      if (!silent) {
        setEvents([]);
        setError(getApiError(err));
      }
    } finally {
      if (!silent) setLoadingEvents(false);
    }
  }, []);

  const loadRuns = useCallback(async () => {
    if (!conversationId) {
      if (currentRunId) {
        setLoadingRuns(true);
        setError("");

        try {
          const run = await getAgentRun(currentRunId);
          setRuns([run]);
          setSelectedRunId(run._id);
        } catch (err: unknown) {
          setRuns([]);
          setSelectedRunId(undefined);
          setError(getApiError(err));
        } finally {
          setLoadingRuns(false);
        }

        return;
      }

      setRuns([]);
      setSelectedRunId(undefined);
      setEvents([]);
      setRunStatus(undefined);
      return;
    }

    setLoadingRuns(true);
    setError("");

    try {
      let nextRuns = await getConversationAgentRuns(conversationId);

      if (currentRunId && !nextRuns.some((run) => run._id === currentRunId)) {
        try {
          const currentRun = await getAgentRun(currentRunId);
          nextRuns = [currentRun, ...nextRuns.filter((run) => run._id !== currentRun._id)];
        } catch {
          // Keep the conversation's run history if the current run can't be fetched.
        }
      }

      setRuns(nextRuns);

      setSelectedRunId((previous) => {
        if (currentRunId && nextRuns.some((run) => run._id === currentRunId)) {
          return currentRunId;
        }
        if (previous && nextRuns.some((run) => run._id === previous)) {
          return previous;
        }
        return nextRuns[0]?._id;
      });
    } catch (err: unknown) {
      setError(getApiError(err));
    } finally {
      setLoadingRuns(false);
    }
  }, [conversationId, currentRunId]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    setExpanded(new Set());
    setFilter("all");

    if (!selectedRunId) {
      setEvents([]);
      setRunStatus(undefined);
      return;
    }

    void loadEvents(selectedRunId);
  }, [selectedRunId, loadEvents]);

  // Live-update a run that is still queued or running.
  useEffect(() => {
    if (!selectedRunId || !isActive(displayedStatus)) return;

    const timer = window.setInterval(() => {
      void loadEvents(selectedRunId, true);
    }, 2000);

    return () => window.clearInterval(timer);
  }, [selectedRunId, displayedStatus, loadEvents]);

  // When the events API reports a new status, refresh the run list once.
  useEffect(() => {
    if (runStatus && selectedRun && runStatus !== selectedRun.status) {
      void loadRuns();
    }
  }, [runStatus, selectedRun, loadRuns]);

  const handleRefresh = useCallback(async () => {
    await loadRuns();
    if (selectedRunId) await loadEvents(selectedRunId);
  }, [loadRuns, loadEvents, selectedRunId]);

  /* ----- derived data ----- */

  const items = useMemo(
    () =>
      events.map((event, index) => ({
        event,
        key: event._id || `${event.sequence}-${index}`,
        kind: eventKind(event),
      })),
    [events],
  );

  const counts = useMemo(() => {
    const result: Record<Filter, number> = {
      all: items.length,
      tool: 0,
      model: 0,
      node: 0,
      error: 0,
    };
    items.forEach((item) => {
      result[item.kind] += 1;
    });
    return result;
  }, [items]);

  const visibleItems = useMemo(
    () => (filter === "all" ? items : items.filter((item) => item.kind === filter)),
    [items, filter],
  );

  const tokenTotals = useMemo(
    () =>
      events.reduce(
        (total, event) => ({
          input: total.input + (event.tokenUsage?.input ?? 0),
          output: total.output + (event.tokenUsage?.output ?? 0),
          total: total.total + (event.tokenUsage?.total ?? 0),
        }),
        { input: 0, output: 0, total: 0 },
      ),
    [events],
  );

  const toolCalls = events.filter((event) => event.eventType === "tool_start").length;
  const modelCalls = counts.model;
  const maxDuration = Math.max(1, ...events.map((event) => event.durationMs ?? 0));

  const inputShare =
    tokenTotals.input + tokenTotals.output > 0
      ? (tokenTotals.input / (tokenTotals.input + tokenTotals.output)) * 100
      : 0;

  const runDurationMs =
    selectedRun?.startedAt && selectedRun.completedAt
      ? new Date(selectedRun.completedAt).getTime() - new Date(selectedRun.startedAt).getTime()
      : undefined;

  const allExpanded = visibleItems.length > 0 && visibleItems.every((item) => expanded.has(item.key));

  function toggle(key: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleAll() {
    setExpanded(allExpanded ? new Set() : new Set(visibleItems.map((item) => item.key)));
  }

  /* ----- render ----- */

  return (
    <div className="exec-root">
      <div className="exec-header">
        <div className="exec-title-wrap">
          <span className="exec-logo">
            <AccountTreeOutlinedIcon fontSize="small" />
          </span>
          <div>
            <h3 className="exec-title">Execution debugger</h3>
            <p className="exec-subtitle">
              Trace every node, tool call and model request behind an answer.
            </p>
          </div>
        </div>

        <button
          type="button"
          className="exec-btn"
          disabled={loadingRuns || loadingEvents}
          onClick={() => void handleRefresh()}
        >
          <RefreshIcon sx={{ fontSize: 16 }} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="exec-alert" role="alert">
          <ErrorOutlineIcon sx={{ fontSize: 18 }} />
          <span>{error}</span>
          <button type="button" className="exec-link-btn" onClick={() => setError("")}>
            Dismiss
          </button>
        </div>
      )}

      {!conversationId && !currentRunId ? (
        <div className="exec-panel exec-empty">
          <span className="exec-empty-icon">
            <AccountTreeOutlinedIcon />
          </span>
          <strong>No execution selected</strong>
          <span>Ask a question in Chat to create a run, then inspect its execution here.</span>
        </div>
      ) : (
        <div className="exec-layout">
          {/* ----- Run history ----- */}
          <aside className="exec-panel exec-runs">
            <div className="exec-panel-head">
              <span className="exec-label">Run history</span>
              <span className="exec-count">{runs.length}</span>
            </div>

            {loadingRuns ? (
              <div className="exec-center">
                <CircularProgress size={20} color="inherit" />
              </div>
            ) : runs.length === 0 ? (
              <div className="exec-muted exec-pad">No runs found for this conversation.</div>
            ) : (
              <div className="exec-run-list">
                {runs.map((run) => (
                  <button
                    key={run._id}
                    type="button"
                    className={`exec-run ${run._id === selectedRunId ? "active" : ""}`}
                    onClick={() => setSelectedRunId(run._id)}
                  >
                    <span className={`exec-run-dot exec-status-${run.status}`} />
                    <span className="exec-run-main">
                      <span className="exec-run-task">
                        {run.task || run.resultSummary || `Run ${run._id.slice(-6)}`}
                      </span>
                      <span className="exec-run-meta">
                        {formatDateTime(run.createdAt || run.startedAt)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </aside>

          {/* ----- Details ----- */}
          <section className="exec-main">
            {/* overview */}
            <div className="exec-panel exec-overview">
              <div className="exec-overview-head">
                <div className="exec-min0">
                  <span className="exec-label">Run</span>
                  <div className="exec-runid">{selectedRunId || "—"}</div>
                  {selectedRun?.task && <div className="exec-task">{selectedRun.task}</div>}
                </div>
                <StatusPill status={displayedStatus} />
              </div>

              {selectedRun?.status === "failed" && selectedRun.error && (
                <div className="exec-alert exec-alert-inline" role="alert">
                  <ErrorOutlineIcon sx={{ fontSize: 18 }} />
                  <span>
                    {typeof selectedRun.error === "string"
                      ? selectedRun.error
                      : selectedRun.error.message || "Execution failed"}
                  </span>
                </div>
              )}

              <div className="exec-stats">
                <div className="exec-stat">
                  <span className="exec-stat-label">
                    <SpeedOutlinedIcon sx={{ fontSize: 14 }} /> Duration
                  </span>
                  <span className="exec-stat-value">{formatDuration(runDurationMs)}</span>
                </div>

                <div className="exec-stat">
                  <span className="exec-stat-label">Events</span>
                  <span className="exec-stat-value">{events.length}</span>
                </div>

                <div className="exec-stat">
                  <span className="exec-stat-label">Tool calls</span>
                  <span className="exec-stat-value exec-cyan">{toolCalls}</span>
                </div>

                <div className="exec-stat">
                  <span className="exec-stat-label">Model calls</span>
                  <span className="exec-stat-value exec-violet">{modelCalls}</span>
                </div>

                <div className="exec-stat exec-stat-wide">
                  <span className="exec-stat-label">Tokens</span>
                  <span className="exec-stat-value">
                    {tokenTotals.total.toLocaleString()}
                  </span>
                  <div className="exec-token-bar" title="Input vs output tokens">
                    <span style={{ width: `${inputShare}%` }} />
                  </div>
                  <span className="exec-stat-foot">
                    <i className="exec-dot exec-dot-in" /> in {tokenTotals.input.toLocaleString()}
                    <i className="exec-dot exec-dot-out" /> out {tokenTotals.output.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>

            {/* timeline */}
            <div className="exec-panel exec-timeline-panel">
              <div className="exec-panel-head exec-wrap">
                <div>
                  <span className="exec-label">Execution timeline</span>
                  <div className="exec-muted exec-small">Events in backend sequence order</div>
                </div>

                <button
                  type="button"
                  className="exec-btn exec-btn-ghost"
                  onClick={toggleAll}
                  disabled={visibleItems.length === 0}
                >
                  {allExpanded ? (
                    <UnfoldLessIcon sx={{ fontSize: 16 }} />
                  ) : (
                    <UnfoldMoreIcon sx={{ fontSize: 16 }} />
                  )}
                  {allExpanded ? "Collapse all" : "Expand all"}
                </button>
              </div>

              <div className="exec-filters">
                {FILTERS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`exec-filter ${filter === item.id ? "active" : ""}`}
                    onClick={() => setFilter(item.id)}
                  >
                    {item.label}
                    <span>{counts[item.id]}</span>
                  </button>
                ))}
              </div>

              {loadingEvents ? (
                <div className="exec-center exec-pad">
                  <CircularProgress size={22} color="inherit" />
                  <span className="exec-muted">Loading execution events…</span>
                </div>
              ) : events.length === 0 ? (
                <div className="exec-muted exec-pad">
                  No events have been recorded for this run yet.
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="exec-muted exec-pad">No events match this filter.</div>
              ) : (
                <div className="exec-timeline">
                  {visibleItems.map(({ event, key, kind }) => {
                    const open = expanded.has(key);
                    const durationPct = ((event.durationMs ?? 0) / maxDuration) * 100;

                    return (
                      <div key={key} className={`exec-row kind-${kind}`}>
                        <div className="exec-rail">
                          <span className="exec-node">
                            <KindIcon kind={kind} />
                          </span>
                        </div>

                        <div className={`exec-event ${open ? "open" : ""}`}>
                          <button
                            type="button"
                            className="exec-event-head"
                            onClick={() => toggle(key)}
                            aria-expanded={open}
                          >
                            <span className="exec-event-main">
                              <span className="exec-event-title">
                                <b>{event.sequence}.</b> {event.name || eventLabel(event)}
                              </span>
                              <span className="exec-event-sub">
                                {eventLabel(event)} · {formatTime(event.startedAt || event.createdAt)}
                              </span>
                            </span>

                            <span className="exec-event-side">
                              {event.tokenUsage?.total != null && (
                                <span className="exec-chip exec-chip-violet">
                                  {event.tokenUsage.total.toLocaleString()} tok
                                </span>
                              )}

                              <span className="exec-duration">
                                <span className="exec-duration-text">
                                  {formatDuration(event.durationMs)}
                                </span>
                                <span className="exec-bar">
                                  <span style={{ width: `${Math.max(durationPct, event.durationMs ? 4 : 0)}%` }} />
                                </span>
                              </span>

                              <ExpandMoreIcon className="exec-chevron" fontSize="small" />
                            </span>
                          </button>

                          {open && (
                            <div className="exec-event-body">
                              {event.tokenUsage && (
                                <div className="exec-token-line">
                                  input <b>{event.tokenUsage.input ?? "—"}</b> · output{" "}
                                  <b>{event.tokenUsage.output ?? "—"}</b> · total{" "}
                                  <b>{event.tokenUsage.total ?? "—"}</b>
                                </div>
                              )}

                              {event.error?.message && (
                                <div className="exec-alert exec-alert-inline" role="alert">
                                  <ErrorOutlineIcon sx={{ fontSize: 18 }} />
                                  <span>{event.error.message}</span>
                                </div>
                              )}

                              <JsonBlock label="Input" value={event.input} />
                              <JsonBlock label="Output" value={event.output} />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}