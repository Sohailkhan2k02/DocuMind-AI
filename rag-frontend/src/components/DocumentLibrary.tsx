import { useMemo, useState } from "react";
import {
  Add,
  CheckCircleOutlined,
  Close,
  CloudUploadOutlined,
  DeleteOutlined,
  DescriptionOutlined,
  FolderOpenOutlined,
  PictureAsPdf,
  Refresh,
  Search,
} from "@mui/icons-material";
import { Checkbox, CircularProgress, LinearProgress } from "@mui/material";

import type { ChangeEvent, DragEvent, RefObject } from "react";
import type { RagDocument, PdfUploadJob } from "../api";
import { relativeTime } from "../utils/format";

type IndexingJob = PdfUploadJob & { error?: string | null };
type SortKey = "newest" | "name" | "size";

interface DocumentLibraryProps {
  documents: RagDocument[];
  selectedIds: string[];
  indexingJobs: PdfUploadJob[];
  onDismissIndexingJob: (jobId: string) => void;
  files: File[];
  uploadProgress: number;
  uploading: boolean;
  loadingDocuments: boolean;
  deletingId: string | null;
  fileInputRef: RefObject<HTMLInputElement | null>;
  totalSize: number;
  formatSize: (bytes?: number) => string;
  formatDate: (value?: string) => string;
  onToggleDocument: (id: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onFileSelection: (event: ChangeEvent<HTMLInputElement>) => void;
  onDropFiles: (event: DragEvent<HTMLDivElement>) => void;
  onUpload: () => void;
  onRemoveQueuedFile: (index: number) => void;
  onDeleteDocument: (document: RagDocument) => void;
  onRefresh: () => void;
}

const JOB_STATUS: Record<
  PdfUploadJob["status"],
  { label: string; tone: string; pulse?: boolean }
> = {
  queued: { label: "Queued", tone: "tone-amber", pulse: true },
  running: { label: "Indexing", tone: "tone-accent", pulse: true },
  succeeded: { label: "Indexed", tone: "tone-green" },
  failed: { label: "Failed", tone: "tone-red" },
};

export default function DocumentLibrary({
  documents,
  selectedIds,
  indexingJobs,
  onDismissIndexingJob,
  files,
  uploadProgress,
  uploading,
  loadingDocuments,
  deletingId,
  fileInputRef,
  totalSize,
  formatSize,
  formatDate,
  onToggleDocument,
  onSelectAll,
  onClearSelection,
  onFileSelection,
  onDropFiles,
  onUpload,
  onRemoveQueuedFile,
  onDeleteDocument,
  onRefresh,
}: DocumentLibraryProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("newest");

  const totalChunks = useMemo(
    () => documents.reduce((sum, doc) => sum + (doc.chunkCount ?? 0), 0),
    [documents],
  );

  const visibleDocs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? documents.filter((doc) => doc.fileName.toLowerCase().includes(q))
      : [...documents];

    list.sort((a, b) => {
      if (sort === "name") return a.fileName.localeCompare(b.fileName);
      if (sort === "size") return (b.size ?? 0) - (a.size ?? 0);

      const aTime = a.uploadedAt ? new Date(a.uploadedAt).getTime() : 0;
      const bTime = b.uploadedAt ? new Date(b.uploadedAt).getTime() : 0;
      return bTime - aTime;
    });

    return list;
  }, [documents, query, sort]);

  const pendingJobs = (indexingJobs as IndexingJob[]).filter(
    (job) => job.status !== "succeeded",
  );
  const activeJobCount = pendingJobs.filter(
    (job) => job.status === "queued" || job.status === "running",
  ).length;

  const allSelected = documents.length > 0 && selectedIds.length === documents.length;

  return (
    <div className="card library-card">
      <div className="card-header">
        <span className="icon-box">
          <FolderOpenOutlined fontSize="small" />
        </span>

        <div className="cv-head-text">
          <div className="panel-title">Document library</div>
          <div className="panel-caption">
            Upload PDFs, manage indexed files, and choose which documents the assistant uses
          </div>
        </div>

        <button
          type="button"
          className="ui-icon-btn"
          title="Refresh library"
          aria-label="Refresh library"
          onClick={onRefresh}
          disabled={loadingDocuments}
        >
          {loadingDocuments ? (
            <CircularProgress size={15} color="inherit" />
          ) : (
            <Refresh sx={{ fontSize: 18 }} />
          )}
        </button>
      </div>

      <div className="library-body">
        {/* ----- Stats ----- */}
        <div className="ui-stats">
          <div className="ui-stat">
            <span className="ui-stat-label">Documents</span>
            <span className="ui-stat-value">{documents.length}</span>
          </div>
          <div className="ui-stat" style={{ ["--tone" as string]: "var(--primary)" }}>
            <span className="ui-stat-label">Selected</span>
            <span className="ui-stat-value">{selectedIds.length}</span>
          </div>
          <div className="ui-stat">
            <span className="ui-stat-label">Chunks</span>
            <span className="ui-stat-value">{totalChunks.toLocaleString()}</span>
          </div>
          <div className="ui-stat">
            <span className="ui-stat-label">Storage</span>
            <span className="ui-stat-value">{formatSize(totalSize) || "0 KB"}</span>
          </div>
        </div>

        {/* ----- Drop zone ----- */}
        <div
          className="drop-zone"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(event) => event.preventDefault()}
          onDrop={onDropFiles}
          role="button"
          tabIndex={0}
          aria-label="Add PDF documents"
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <input
            ref={fileInputRef}
            hidden
            type="file"
            accept=".pdf,application/pdf"
            multiple
            onChange={onFileSelection}
          />

          <span className="drop-icon">
            <CloudUploadOutlined />
          </span>

          <div className="drop-text">
            <div className="drop-title">Drop PDFs here or browse</div>
            <div className="drop-caption">PDF files only · up to 10 files, 20 MB each</div>
          </div>

          <button
            type="button"
            className="ui-btn ui-btn-sm"
            onClick={(event) => {
              event.stopPropagation();
              fileInputRef.current?.click();
            }}
          >
            <Add sx={{ fontSize: 16 }} />
            Add
          </button>
        </div>

        {/* ----- Upload queue ----- */}
        {files.length > 0 && (
          <div className="lib-panel">
            <div className="lib-panel-head">
              <span className="ui-label">Ready to upload</span>
              <span className="ui-pill tone-primary">{files.length}</span>
            </div>

            {files.map((file, index) => (
              <div key={`${file.name}-${file.lastModified}-${index}`} className="lib-queue-row">
                <PictureAsPdf sx={{ fontSize: 18, color: "var(--red)" }} />
                <span className="file-name" title={file.name}>
                  {file.name}
                </span>
                <span className="file-size">{formatSize(file.size)}</span>
                <button
                  type="button"
                  className="ui-icon-btn"
                  disabled={uploading}
                  onClick={() => onRemoveQueuedFile(index)}
                  aria-label={`Remove ${file.name} from upload queue`}
                >
                  <Close sx={{ fontSize: 16 }} />
                </button>
              </div>
            ))}

            {uploading && (
              <div className="lib-progress">
                <LinearProgress variant="determinate" value={uploadProgress} />
                <span className="progress-label">Uploading: {uploadProgress}%</span>
              </div>
            )}

            <button
              type="button"
              className="ui-btn ui-btn-primary lib-upload-btn"
              onClick={onUpload}
              disabled={uploading || files.length === 0}
            >
              {uploading ? (
                <CircularProgress size={16} color="inherit" />
              ) : (
                <CloudUploadOutlined sx={{ fontSize: 18 }} />
              )}
              {uploading ? "Uploading…" : "Upload and index"}
            </button>
          </div>
        )}

        {/* ----- Indexing activity ----- */}
        {pendingJobs.length > 0 && (
          <div className="lib-panel">
            <div className="lib-panel-head">
              <span className="ui-label">PDF indexing activity</span>
              {activeJobCount > 0 && (
                <span className="ui-pill tone-accent pulse">
                  <i className="dot" />
                  {activeJobCount} in progress
                </span>
              )}
            </div>

            {pendingJobs.map((job) => {
              const status = JOB_STATUS[job.status];
              const active = job.status === "queued" || job.status === "running";

              return (
                <div key={job.jobId} className="lib-job">
                  <div className="lib-job-row">
                    <PictureAsPdf sx={{ fontSize: 18, color: "var(--muted)" }} />
                    <div className="lib-job-main">
                      <div className="document-name" title={job.fileName}>
                        {job.fileName}
                      </div>
                      <div className="document-meta">
                        {job.status === "queued" && "Waiting for a worker…"}
                        {job.status === "running" && "Extracting text and creating embeddings…"}
                        {job.status === "failed" && (job.error || "Indexing failed.")}
                      </div>
                    </div>

                    <span className={`ui-pill ${status.tone} ${status.pulse ? "pulse" : ""}`}>
                      <i className="dot" />
                      {status.label}
                    </span>

                    {job.status === "failed" && (
                      <button
                        type="button"
                        className="ui-icon-btn"
                        title="Dismiss"
                        aria-label={`Dismiss failed job ${job.fileName}`}
                        onClick={() => onDismissIndexingJob(job.jobId)}
                      >
                        <Close sx={{ fontSize: 16 }} />
                      </button>
                    )}
                  </div>

                  {active && <LinearProgress sx={{ mt: 1 }} />}
                </div>
              );
            })}
          </div>
        )}

        {/* ----- Documents ----- */}
        <div>
          <div className="lib-toolbar">
            <label className="ui-search lib-search">
              <Search sx={{ fontSize: 17 }} />
              <input
                type="search"
                placeholder="Filter documents…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Filter documents"
              />
            </label>

            <select
              className="ui-select"
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
              aria-label="Sort documents"
            >
              <option value="newest">Newest</option>
              <option value="name">Name</option>
              <option value="size">Size</option>
            </select>
          </div>

          <div className="lib-selbar">
            <span className="ui-label">
              Your documents · {visibleDocs.length}
              {query && ` of ${documents.length}`}
            </span>

            <span className="lib-selbar-actions">
              <button
                type="button"
                className="ui-link"
                onClick={onSelectAll}
                disabled={documents.length === 0 || allSelected}
              >
                Select all
              </button>
              <button
                type="button"
                className="ui-link muted"
                onClick={onClearSelection}
                disabled={selectedIds.length === 0}
              >
                Clear
              </button>
            </span>
          </div>

          {loadingDocuments && documents.length === 0 ? (
            <div className="ui-empty">
              <CircularProgress size={22} color="inherit" />
              <span>Loading documents…</span>
            </div>
          ) : documents.length === 0 ? (
            <div className="ui-empty">
              <DescriptionOutlined />
              <strong>No documents yet</strong>
              <span>Upload your first PDF to get started.</span>
            </div>
          ) : visibleDocs.length === 0 ? (
            <div className="ui-empty">
              <strong>No matches</strong>
              <span>No document name contains “{query}”.</span>
            </div>
          ) : (
            <div className="document-list">
              {visibleDocs.map((doc) => {
                const selected = selectedIds.includes(doc.documentId);

                return (
                  <div
                    key={doc.documentId}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected}
                    className={`lib-doc ${selected ? "selected" : ""}`}
                    onClick={() => onToggleDocument(doc.documentId)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onToggleDocument(doc.documentId);
                      }
                    }}
                  >
                    <Checkbox
                      checked={selected}
                      size="small"
                      tabIndex={-1}
                      disableRipple
                      onClick={(event) => event.stopPropagation()}
                      onChange={() => onToggleDocument(doc.documentId)}
                      slotProps={{ input: { "aria-label": `Select ${doc.fileName}` } }}
                    />

                    <span className="pdf-avatar">
                      <PictureAsPdf sx={{ fontSize: 19 }} />
                    </span>

                    <div className="document-info">
                      <div className="document-name" title={doc.fileName}>
                        {doc.fileName}
                      </div>

                      <div className="lib-doc-meta">
                        {formatSize(doc.size) && (
                          <span className="ui-pill tone-muted">{formatSize(doc.size)}</span>
                        )}
                        {doc.chunkCount != null && (
                          <span className="ui-pill tone-muted">{doc.chunkCount} chunks</span>
                        )}
                        {doc.uploadedAt && (
                          <span className="document-meta" title={formatDate(doc.uploadedAt)}>
                            {relativeTime(doc.uploadedAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    <span className="ui-pill tone-green lib-status">
                      <CheckCircleOutlined sx={{ fontSize: 13 }} />
                      Indexed
                    </span>

                    <button
                      type="button"
                      className="ui-icon-btn danger"
                      title="Delete document"
                      aria-label={`Delete ${doc.fileName}`}
                      disabled={deletingId === doc.documentId}
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteDocument(doc);
                      }}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      {deletingId === doc.documentId ? (
                        <CircularProgress size={15} color="inherit" />
                      ) : (
                        <DeleteOutlined sx={{ fontSize: 17 }} />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="library-footer">
        <span className="ui-pill tone-primary">
          {selectedIds.length} of {documents.length} selected
        </span>
        <span className="panel-caption">
          The assistant only searches selected documents.
        </span>
      </div>
    </div>
  );
}