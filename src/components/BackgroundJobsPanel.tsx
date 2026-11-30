import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  CheckOutlined,
  ContentCopyOutlined,
  DescriptionOutlined,
  ErrorOutlined,
  ExpandMore,
  PlayArrow,
  Refresh,
  ReplayOutlined,
  SmartToyOutlined,
  TravelExploreOutlined,
  WorkOutlined,
} from "@mui/icons-material";
import { Alert, CircularProgress, LinearProgress, TextField } from "@mui/material";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import {
  createBackgroundJob,
  getBackgroundJob,
  getRecentBackgroundJobs,
  getApiError,
  type BackgroundJob,
} from "../api";
import { copyText, formatDurationMs, relativeTime, shortId } from "../utils/format";

type JobType = "research" | "document_analysis";
type JobFilter = "all" | "active" | "succeeded" | "failed";

interface BackgroundJobsPanelProps {
  selectedDocumentIds: string[];
  conversationId?: string;
  onNotice?: (message: string) => void;
}

const TEMPLATES: Record<JobType, string[]> = {
  research: [
    "Summarize the latest developments in …",
    "Compare … and … with pros and cons",
    "Explain … in simple terms with examples",
  ],
  document_analysis: [
    "Summarize the key findings of the selected PDFs",
    "List important dates, deadlines and owners",
    "Extract action items, risks and open questions",
  ],
};

const STATUS: Record<
  BackgroundJob["status"],
  { label: string; tone: string; pulse?: boolean }
> = {
  queued: { label: "Queued", tone: "tone-amber", pulse: true },
  running: { label: "Running", tone: "tone-accent", pulse: true },
  succeeded: { label: "Completed", tone: "tone-green" },
  failed: { label: "Failed", tone: "tone-red" },
};

const isActive = (job: BackgroundJob) => job.status === "queued" || job.status === "running";

function jobDuration(job: BackgroundJob): number | undefined {
  if (!job.createdAt || !job.completedAt) return undefined;

  const ms = new Date(job.completedAt).getTime() - new Date(job.createdAt).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}

export default function BackgroundJobsPanel({
  selectedDocumentIds,
  conversationId,
  onNotice,
}: BackgroundJobsPanelProps) {
  const [jobType, setJobType] = useState<JobType>("research");
  const [question, setQuestion] = useState("");
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [filter, setFilter] = useState<JobFilter>("all");
  const [submitting, setSubmitting] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [refreshingJobId, setRefreshingJobId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState("");

  // PDF indexing jobs are shown in the Documents tab, not here.
  const visibleJobs = useMemo(
    () => jobs.filter((job) => job.type === "research" || job.type === "document_analysis"),
    [jobs],
  );

  const counts = useMemo(
    () => ({
      all: visibleJobs.length,
      active: visibleJobs.filter(isActive).length,
      succeeded: visibleJobs.filter((job) => job.status === "succeeded").length,
      failed: visibleJobs.filter((job) => job.status === "failed").length,
    }),
    [visibleJobs],
  );

  const averageMs = useMemo(() => {
    const durations = visibleJobs
      .map(jobDuration)
      .filter((value): value is number => value !== undefined);

    return durations.length
      ? durations.reduce((sum, value) => sum + value, 0) / durations.length
      : undefined;
  }, [visibleJobs]);

  const filteredJobs = useMemo(() => {
    switch (filter) {
      case "active":
        return visibleJobs.filter(isActive);
      case "succeeded":
        return visibleJobs.filter((job) => job.status === "succeeded");
      case "failed":
        return visibleJobs.filter((job) => job.status === "failed");
      default:
        return visibleJobs;
    }
  }, [visibleJobs, filter]);

  const activeJobIds = jobs
    .filter(isActive)
    .map((job) => job.jobId)
    .filter(Boolean)
    .join(",");

  const loadJobs = useCallback(async () => {
    setLoadingHistory(true);
    setError("");

    try {
      const savedJobs = await getRecentBackgroundJobs(30);

      setJobs((current) => {
        // Keep jobs submitted while history was loading.
        const merged = new Map<string, BackgroundJob>();
        savedJobs.forEach((job) => merged.set(job.jobId, job));
        current.forEach((job) => {
          if (!merged.has(job.jobId)) merged.set(job.jobId, job);
        });

        return Array.from(merged.values()).sort(
          (a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime(),
        );
      });
    } catch (err: unknown) {
      setError(`Couldn't load job history. ${getApiError(err)}`);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (!activeJobIds) return;

    let cancelled = false;

    const pollJobs = async () => {
      await Promise.all(
        activeJobIds.split(",").map(async (id) => {
          try {
            const updatedJob = await getBackgroundJob(id);
            if (cancelled) return;

            setJobs((current) => current.map((job) => (job.jobId === id ? updatedJob : job)));
          } catch {
            // Keep the last known status; manual refresh remains available.
          }
        }),
      );
    };

    void pollJobs();
    const timer = window.setInterval(() => void pollJobs(), 3000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobIds]);

  async function handleRefresh(jobId: string) {
    setRefreshingJobId(jobId);
    setError("");

    try {
      const updatedJob = await getBackgroundJob(jobId);
      setJobs((current) => current.map((job) => (job.jobId === jobId ? updatedJob : job)));
    } catch (err: unknown) {
      setError(`Couldn't refresh job status. ${getApiError(err)}`);
    } finally {
      setRefreshingJobId(null);
    }
  }

  async function submitJob(
    type: JobType,
    text: string,
    documentIds: string[],
  ): Promise<boolean> {
    setSubmitting(true);
    setError("");

    try {
      const job = await createBackgroundJob(
        type,
        text,
        type === "document_analysis" ? documentIds : [],
        conversationId,
      );

      setJobs((current) => [job, ...current.filter((item) => item.jobId !== job.jobId)]);
      onNotice?.("Background job submitted.");
      return true;
    } catch (err: unknown) {
      setError(`Couldn't submit the background job. ${getApiError(err)}`);
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const text = question.trim();
    if (!text || submitting) return;

    if (jobType === "document_analysis" && selectedDocumentIds.length === 0) {
      setError("Select at least one PDF for document analysis.");
      return;
    }

    if (await submitJob(jobType, text, selectedDocumentIds)) {
      setQuestion("");
      setFilter("all");
    }
  }

  async function handleRetry(job: BackgroundJob) {
    const text = job.input?.question?.trim();
    if (!text || (job.type !== "research" && job.type !== "document_analysis")) return;

    await submitJob(job.type, text, job.input?.documentIds ?? []);
  }

  async function handleCopy(id: string, text: string) {
    if (await copyText(text)) {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1400);
    }
  }

  function toggleCollapsed(jobId: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(jobId)) next.delete(jobId);
      else next.add(jobId);
      return next;
    });
  }

  const analysisBlocked = jobType === "document_analysis" && selectedDocumentIds.length === 0;

  return (
    <div className="jobs-panel">
      {/* ----- Header ----- */}
      <div className="mem-header">
        <div className="mem-title-wrap">
          <span className="icon-box">
            <WorkOutlined fontSize="small" />
          </span>
          <div>
            <div className="panel-title">Background jobs</div>
            <div className="panel-caption">
              Run longer tasks while you continue using the assistant.
            </div>
          </div>
        </div>

        <button type="button" className="ui-btn" onClick={() => void loadJobs()} disabled={loadingHistory}>
          {loadingHistory ? <CircularProgress size={15} color="inherit" /> : <Refresh sx={{ fontSize: 17 }} />}
          Reload
        </button>
      </div>

      {/* ----- Stats ----- */}
      <div className="ui-stats">
        <div className="ui-stat" style={{ ["--tone" as string]: "var(--accent)" }}>
          <span className="ui-stat-label">Active</span>
          <span className="ui-stat-value">{counts.active}</span>
        </div>
        <div className="ui-stat" style={{ ["--tone" as string]: "var(--green)" }}>
          <span className="ui-stat-label">Completed</span>
          <span className="ui-stat-value">{counts.succeeded}</span>
        </div>
        <div className="ui-stat" style={{ ["--tone" as string]: "var(--red)" }}>
          <span className="ui-stat-label">Failed</span>
          <span className="ui-stat-value">{counts.failed}</span>
        </div>
        <div className="ui-stat">
          <span className="ui-stat-label">Avg duration</span>
          <span className="ui-stat-value mem-stat-text">{formatDurationMs(averageMs)}</span>
        </div>
      </div>

      {error && (
        <Alert severity="error" onClose={() => setError("")} sx={{ mt: 2 }}>
          {error}
        </Alert>
      )}

      <div className="jobs-layout">
        {/* ----- New job form ----- */}
        <form className="ui-panel jobs-form" onSubmit={handleSubmit}>
          <div className="ui-label">New job</div>

          <div className="ui-seg" role="tablist" aria-label="Task type">
            <button
              type="button"
              role="tab"
              aria-selected={jobType === "research"}
              className={jobType === "research" ? "active" : ""}
              onClick={() => setJobType("research")}
            >
              <TravelExploreOutlined sx={{ fontSize: 17 }} />
              <span>
                Web research
                <small>Search the web and summarize</small>
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={jobType === "document_analysis"}
              className={jobType === "document_analysis" ? "active" : ""}
              onClick={() => setJobType("document_analysis")}
            >
              <DescriptionOutlined sx={{ fontSize: 17 }} />
              <span>
                Document analysis
                <small>Analyze selected PDFs</small>
              </span>
            </button>
          </div>

          <div>
            <div className="ui-label job-sublabel">Quick starts</div>
            <div className="job-templates">
              {TEMPLATES[jobType].map((template) => (
                <button
                  key={template}
                  type="button"
                  className="ui-filter"
                  onClick={() => setQuestion(template)}
                >
                  {template}
                </button>
              ))}
            </div>
          </div>

          <TextField
            fullWidth
            multiline
            minRows={4}
            maxRows={8}
            label="What should the assistant do?"
            placeholder={
              jobType === "research"
                ? "Research a topic and summarize the findings…"
                : "Analyze the selected PDFs and summarize the key findings…"
            }
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            slotProps={{ htmlInput: { maxLength: 5000 } }}
            disabled={submitting}
          />

          <div className="job-form-foot">
            {jobType === "document_analysis" ? (
              <span className={`ui-pill ${analysisBlocked ? "tone-amber" : "tone-primary"}`}>
                {analysisBlocked
                  ? "Select PDFs in the Documents tab"
                  : `${selectedDocumentIds.length} PDF(s) selected`}
              </span>
            ) : (
              <span className="ui-pill tone-muted">Uses web search</span>
            )}
            <span className="document-meta">{question.length}/5000</span>
          </div>

          <button
            type="submit"
            className="ui-btn ui-btn-primary job-submit"
            disabled={submitting || !question.trim() || analysisBlocked}
          >
            {submitting ? <CircularProgress size={17} color="inherit" /> : <PlayArrow sx={{ fontSize: 19 }} />}
            {submitting ? "Submitting…" : "Start background job"}
          </button>
        </form>

        {/* ----- Job list ----- */}
        <div className="jobs-main">
          <div className="ui-filters">
            {(
              [
                ["all", "All"],
                ["active", "Active"],
                ["succeeded", "Completed"],
                ["failed", "Failed"],
              ] as Array<[JobFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`ui-filter ${filter === id ? "active" : ""}`}
                onClick={() => setFilter(id)}
              >
                {label} <span>{counts[id]}</span>
              </button>
            ))}
          </div>

          {loadingHistory && visibleJobs.length === 0 ? (
            <div className="ui-empty">
              <CircularProgress size={22} color="inherit" />
              <span>Loading jobs…</span>
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="ui-empty">
              <SmartToyOutlined />
              <strong>{visibleJobs.length === 0 ? "No background jobs yet" : "No jobs in this view"}</strong>
              <span>
                {visibleJobs.length === 0
                  ? "Submit a task to see its progress here."
                  : "Try another filter."}
              </span>
            </div>
          ) : (
            <div className="jobs-list">
              {filteredJobs.map((job) => {
                const status = STATUS[job.status];
                const duration = jobDuration(job);
                const isCollapsed = collapsed.has(job.jobId);
                const answer = job.result?.answer;
                const sources = job.result?.sources ?? [];

                return (
                  <div key={job.jobId} className={`job-card status-${job.status}`}>
                    <div className="job-head">
                      <span className={`ui-pill ${status.tone} ${status.pulse ? "pulse" : ""}`}>
                        <i className="dot" />
                        {status.label}
                      </span>

                      <span className="ui-pill tone-muted">
                        {job.type === "research" ? "Research" : "Document analysis"}
                      </span>

                      <span className="document-meta">{relativeTime(job.createdAt)}</span>

                      <span className="job-head-spacer" />

                      <button
                        type="button"
                        className="ui-icon-btn"
                        title="Copy job ID"
                        aria-label="Copy job ID"
                        onClick={() => void handleCopy(`id-${job.jobId}`, job.jobId)}
                      >
                        {copiedId === `id-${job.jobId}` ? (
                          <CheckOutlined sx={{ fontSize: 15 }} />
                        ) : (
                          <span className="job-id">{shortId(job.jobId)}</span>
                        )}
                      </button>

                      <button
                        type="button"
                        className="ui-icon-btn"
                        title="Refresh status"
                        aria-label="Refresh job status"
                        disabled={refreshingJobId === job.jobId}
                        onClick={() => void handleRefresh(job.jobId)}
                      >
                        {refreshingJobId === job.jobId ? (
                          <CircularProgress size={14} color="inherit" />
                        ) : (
                          <Refresh sx={{ fontSize: 17 }} />
                        )}
                      </button>
                    </div>

                    <div className="job-question">{job.input?.question || "Background task"}</div>

                    <div className="job-meta">
                      {duration !== undefined && (
                        <span className="ui-pill tone-muted">Took {formatDurationMs(duration)}</span>
                      )}

                      {job.input?.documentIds && job.input.documentIds.length > 0 && (
                        <span className="ui-pill tone-primary">
                          {job.input.documentIds.length} PDF(s)
                        </span>
                      )}

                      {job.attempts != null && job.maxAttempts != null && job.maxAttempts > 0 && (
                        <span
                          className="job-attempts"
                          title={`Attempt ${job.attempts} of ${job.maxAttempts}`}
                        >
                          {Array.from({ length: job.maxAttempts }).map((_, index) => (
                            <i key={index} className={index < job.attempts! ? "used" : ""} />
                          ))}
                          <em>
                            {job.attempts}/{job.maxAttempts} attempts
                          </em>
                        </span>
                      )}
                    </div>

                    {isActive(job) && (
                      <div className="job-progress">
                        <LinearProgress />
                        <span>
                          {job.status === "queued"
                            ? "Waiting for a worker…"
                            : "Task is being processed…"}
                        </span>
                      </div>
                    )}

                    {job.status === "failed" && (
                      <div className="exec-alert exec-alert-inline" role="alert">
                        <ErrorOutlined sx={{ fontSize: 18 }} />
                        <span>{job.error || "The background job failed."}</span>
                        <button
                          type="button"
                          className="ui-btn ui-btn-sm"
                          disabled={submitting || !job.input?.question}
                          onClick={() => void handleRetry(job)}
                        >
                          <ReplayOutlined sx={{ fontSize: 15 }} />
                          Retry
                        </button>
                      </div>
                    )}

                    {job.status === "succeeded" && (
                      <div className="job-result">
                        <div className="job-result-head">
                          <span className="ui-label">Result</span>

                          <span className="job-result-actions">
                            {answer && (
                              <button
                                type="button"
                                className="ui-btn ui-btn-ghost ui-btn-sm"
                                onClick={() => void handleCopy(`ans-${job.jobId}`, answer)}
                              >
                                {copiedId === `ans-${job.jobId}` ? (
                                  <CheckOutlined sx={{ fontSize: 15 }} />
                                ) : (
                                  <ContentCopyOutlined sx={{ fontSize: 15 }} />
                                )}
                                {copiedId === `ans-${job.jobId}` ? "Copied" : "Copy"}
                              </button>
                            )}

                            <button
                              type="button"
                              className="ui-btn ui-btn-ghost ui-btn-sm"
                              aria-expanded={!isCollapsed}
                              onClick={() => toggleCollapsed(job.jobId)}
                            >
                              {isCollapsed ? "Show" : "Hide"}
                              <ExpandMore
                                sx={{ fontSize: 17 }}
                                className={`chev ${isCollapsed ? "" : "flip"}`}
                              />
                            </button>
                          </span>
                        </div>

                        {!isCollapsed &&
                          (answer ? (
                            <>
                              <div className="markdown-content job-answer">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>{answer}</ReactMarkdown>
                              </div>

                              {sources.length > 0 && (
                                <div className="job-sources">
                                  <div className="ui-label job-sublabel">
                                    Sources · {sources.length}
                                  </div>

                                  {sources.map((source, index) => (
                                    <div
                                      key={`${source.source ?? source.fileName ?? "source"}-${source.chunkNumber ?? index}-${index}`}
                                      className="src-card"
                                    >
                                      <div className="src-head">
                                        <span className="src-num">{index + 1}</span>
                                        <span className="source-filename">
                                          {source.fileName ?? source.source ?? `Source ${index + 1}`}
                                        </span>
                                      </div>
                                      <p className="source-text">{source.text}</p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="panel-caption">
                              Task completed. No answer was returned in the job result.
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}