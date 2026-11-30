import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import CloseIcon from "@mui/icons-material/Close";
import ContentCopyOutlinedIcon from "@mui/icons-material/ContentCopyOutlined";
import CheckIcon from "@mui/icons-material/Check";
import PsychologyOutlinedIcon from "@mui/icons-material/PsychologyOutlined";

import {
  getMemories,
  updateMemory,
  deleteMemory,
  getApiError,
  type SavedMemory,
} from "../api";
import { copyText, relativeTime } from "../utils/format";

interface MemoryManagerProps {
  onNotice?: (message: string) => void;
}

interface MemoryDraft {
  category: string;
  key: string;
  value: string;
}

const TONES = ["primary", "accent", "violet", "green", "amber", "red"] as const;

// Same category -> same colour, every time.
function toneFor(category: string): string {
  let hash = 0;
  for (const char of category) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length];
}

const toneStyle = (category: string) =>
  ({ "--tone": `var(--${toneFor(category)})` }) as CSSProperties;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export default function MemoryManager({ onNotice }: MemoryManagerProps) {
  const [memories, setMemories] = useState<SavedMemory[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<MemoryDraft>({ category: "", key: "", value: "" });
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SavedMemory | null>(null);

  // Debounce the server-side search.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadMemories = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      setMemories(await getMemories(search));
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    memories.forEach((m) => counts.set(m.category, (counts.get(m.category) ?? 0) + 1));
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [memories]);

  // If the active category disappears (edited or deleted), fall back to "all".
  useEffect(() => {
    if (category !== "all" && !categories.some(([name]) => name === category)) {
      setCategory("all");
    }
  }, [categories, category]);

  const visible = useMemo(
    () => (category === "all" ? memories : memories.filter((m) => m.category === category)),
    [memories, category],
  );

  const updatedThisWeek = memories.filter(
    (m) => m.updatedAt && Date.now() - new Date(m.updatedAt).getTime() < WEEK_MS,
  ).length;

  const latestUpdate = memories.reduce<string | undefined>((latest, m) => {
    if (!m.updatedAt) return latest;
    return !latest || new Date(m.updatedAt) > new Date(latest) ? m.updatedAt : latest;
  }, undefined);

  const startEditing = (memory: SavedMemory) => {
    setEditingId(memory.id);
    setDraft({ category: memory.category, key: memory.key, value: memory.value });
    setError("");
  };

  const cancelEditing = () => {
    setEditingId(null);
    setDraft({ category: "", key: "", value: "" });
    setError("");
  };

  const saveEdit = async (id: string) => {
    if (!draft.category.trim() || !draft.key.trim() || !draft.value.trim()) {
      setError("Category, key, and value are required.");
      return;
    }

    setSavingId(id);
    setError("");

    try {
      const updated = await updateMemory(id, {
        category: draft.category.trim(),
        key: draft.key.trim(),
        value: draft.value.trim(),
      });

      setMemories((current) => current.map((m) => (m.id === id ? updated : m)));
      cancelEditing();
      onNotice?.("Memory updated successfully.");
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setSavingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;

    const target = deleteTarget;
    setDeletingId(target.id);
    setError("");

    try {
      await deleteMemory(target.id);
      setMemories((current) => current.filter((m) => m.id !== target.id));
      if (editingId === target.id) cancelEditing();
      setDeleteTarget(null);
      onNotice?.("Memory forgotten successfully.");
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setDeletingId(null);
    }
  };

  async function handleCopy(memory: SavedMemory) {
    if (await copyText(`${memory.key}: ${memory.value}`)) {
      setCopiedId(memory.id);
      window.setTimeout(() => setCopiedId(null), 1400);
    }
  }

  function toggleExpanded(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const busy = editingId !== null || savingId !== null || deletingId !== null;

  return (
    <div className="mem-root">
      {/* ----- Header ----- */}
      <div className="mem-header">
        <div className="mem-title-wrap">
          <span className="icon-box">
            <PsychologyOutlinedIcon fontSize="small" />
          </span>
          <div>
            <div className="panel-title">Memories</div>
            <div className="panel-caption">
              Facts and preferences your assistant has saved about you.
            </div>
          </div>
        </div>

        <button
          type="button"
          className="ui-btn"
          onClick={() => void loadMemories()}
          disabled={loading}
        >
          {loading ? <CircularProgress size={15} color="inherit" /> : <RefreshIcon sx={{ fontSize: 17 }} />}
          Refresh
        </button>
      </div>

      {/* ----- Stats ----- */}
      <div className="ui-stats">
        <div className="ui-stat">
          <span className="ui-stat-label">Memories</span>
          <span className="ui-stat-value">{memories.length}</span>
        </div>
        <div className="ui-stat" style={{ ["--tone" as string]: "var(--violet)" }}>
          <span className="ui-stat-label">Categories</span>
          <span className="ui-stat-value">{categories.length}</span>
        </div>
        <div className="ui-stat" style={{ ["--tone" as string]: "var(--accent)" }}>
          <span className="ui-stat-label">Updated this week</span>
          <span className="ui-stat-value">{updatedThisWeek}</span>
        </div>
        <div className="ui-stat">
          <span className="ui-stat-label">Last update</span>
          <span className="ui-stat-value mem-stat-text">
            {latestUpdate ? relativeTime(latestUpdate) : "—"}
          </span>
        </div>
      </div>

      {/* ----- Search + filters ----- */}
      <label className="ui-search">
        <SearchIcon sx={{ fontSize: 17 }} />
        <input
          type="search"
          placeholder="Search category, key, or value…"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          aria-label="Search memories"
        />
      </label>

      {categories.length > 0 && (
        <div className="ui-filters mem-filters">
          <button
            type="button"
            className={`ui-filter ${category === "all" ? "active" : ""}`}
            onClick={() => setCategory("all")}
          >
            All <span>{memories.length}</span>
          </button>

          {categories.map(([name, count]) => (
            <button
              key={name}
              type="button"
              className={`ui-filter ${category === name ? "active" : ""}`}
              style={toneStyle(name)}
              onClick={() => setCategory(name)}
            >
              <i className="tone-dot" />
              {name} <span>{count}</span>
            </button>
          ))}
        </div>
      )}

      {error && (
        <Alert severity="error" onClose={() => setError("")}>
          {error}
        </Alert>
      )}

      {/* ----- Memory cards ----- */}
      {loading && memories.length === 0 ? (
        <div className="ui-empty">
          <CircularProgress size={24} color="inherit" />
          <span>Loading memories…</span>
        </div>
      ) : visible.length === 0 ? (
        <div className="ui-empty">
          <PsychologyOutlinedIcon />
          <strong>{search || category !== "all" ? "No matching memories" : "No saved memories yet"}</strong>
          <span>
            {search || category !== "all"
              ? "Try a different search term or category."
              : 'Ask your assistant to remember something, for example: "Remember that I prefer concise answers."'}
          </span>
        </div>
      ) : (
        <div className="mem-grid">
          {visible.map((memory) => {
            const editing = editingId === memory.id;
            const saving = savingId === memory.id;
            const deleting = deletingId === memory.id;
            const long = memory.value.length > 180;
            const isExpanded = expanded.has(memory.id);

            return (
              <div
                key={memory.id}
                className={`mem-card ${editing ? "editing" : ""}`}
                style={toneStyle(memory.category)}
              >
                {editing ? (
                  <div className="mem-edit">
                    <TextField
                      label="Category"
                      size="small"
                      fullWidth
                      value={draft.category}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, category: event.target.value }))
                      }
                    />
                    <TextField
                      label="Key"
                      size="small"
                      fullWidth
                      value={draft.key}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, key: event.target.value }))
                      }
                    />
                    <TextField
                      label="Value"
                      fullWidth
                      multiline
                      minRows={3}
                      value={draft.value}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, value: event.target.value }))
                      }
                    />

                    <div className="mem-edit-actions">
                      <Button startIcon={<CloseIcon />} onClick={cancelEditing} disabled={saving}>
                        Cancel
                      </Button>
                      <Button
                        variant="contained"
                        startIcon={
                          saving ? (
                            <CircularProgress size={16} color="inherit" />
                          ) : (
                            <SaveOutlinedIcon />
                          )
                        }
                        onClick={() => void saveEdit(memory.id)}
                        disabled={saving}
                      >
                        Save changes
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mem-card-head">
                      <span className="ui-pill mem-cat" style={toneStyle(memory.category)}>
                        <i className="dot" />
                        {memory.category}
                      </span>

                      <div className="mem-actions">
                        <button
                          type="button"
                          className="ui-icon-btn"
                          title="Copy"
                          aria-label="Copy memory"
                          onClick={() => void handleCopy(memory)}
                        >
                          {copiedId === memory.id ? (
                            <CheckIcon sx={{ fontSize: 16 }} />
                          ) : (
                            <ContentCopyOutlinedIcon sx={{ fontSize: 16 }} />
                          )}
                        </button>
                        <button
                          type="button"
                          className="ui-icon-btn"
                          title="Edit memory"
                          aria-label="Edit memory"
                          disabled={busy}
                          onClick={() => startEditing(memory)}
                        >
                          <EditOutlinedIcon sx={{ fontSize: 17 }} />
                        </button>
                        <button
                          type="button"
                          className="ui-icon-btn danger"
                          title="Forget memory"
                          aria-label="Forget memory"
                          disabled={busy || deleting}
                          onClick={() => setDeleteTarget(memory)}
                        >
                          <DeleteOutlineIcon sx={{ fontSize: 17 }} />
                        </button>
                      </div>
                    </div>

                    <div className="mem-key">{memory.key}</div>

                    <p className={`mem-value ${long && !isExpanded ? "clamped" : ""}`}>
                      {memory.value}
                    </p>

                    {long && (
                      <button type="button" className="ui-link" onClick={() => toggleExpanded(memory.id)}>
                        {isExpanded ? "Show less" : "Show more"}
                      </button>
                    )}

                    <div className="mem-foot">
                      {memory.source ? (
                        <span className="ui-pill tone-muted">Source: {memory.source}</span>
                      ) : (
                        <span />
                      )}
                      <span
                        className="document-meta"
                        title={memory.updatedAt ? new Date(memory.updatedAt).toLocaleString() : ""}
                      >
                        {memory.updatedAt ? `Updated ${relativeTime(memory.updatedAt)}` : "Date unavailable"}
                      </span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ----- Confirm dialog ----- */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (deletingId === null) setDeleteTarget(null);
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>Forget this memory?</DialogTitle>

        <DialogContent>
          <DialogContentText>
            The assistant will no longer use this saved memory. This action deactivates the memory
            rather than permanently deleting its database record.
          </DialogContentText>

          {deleteTarget && (
            <div className="mem-confirm">
              <div className="mem-key">{deleteTarget.key}</div>
              <p className="mem-value">{deleteTarget.value}</p>
            </div>
          )}
        </DialogContent>

        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)} disabled={deletingId !== null}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            onClick={() => void confirmDelete()}
            disabled={deletingId !== null}
          >
            {deletingId !== null ? <CircularProgress size={20} color="inherit" /> : "Forget memory"}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}