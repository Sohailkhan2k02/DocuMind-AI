import { useMemo, useState } from "react";
import { Add, DeleteOutlined, ForumOutlined, Search } from "@mui/icons-material";
import { CircularProgress } from "@mui/material";

import type { Conversation } from "../api";
import { relativeTime } from "../utils/format";

interface ConversationSidebarProps {
  conversations: Conversation[];
  conversationId?: string;
  loadingConversations: boolean;
  loadingConversation: boolean;
  asking: boolean;
  deletingConversationId: string | null;
  onNewChat: () => void;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (conversation: Conversation) => void;
  formatDate: (value?: string) => string;
}

const GROUPS = ["Today", "Yesterday", "Previous 7 days", "Earlier"] as const;
type Group = (typeof GROUPS)[number];

function groupOf(value?: string): Group {
  if (!value) return "Earlier";

  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "Earlier";

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const day = 86_400_000;
  const today = startOfToday.getTime();

  if (time >= today) return "Today";
  if (time >= today - day) return "Yesterday";
  if (time >= today - 7 * day) return "Previous 7 days";
  return "Earlier";
}

export default function ConversationSidebar({
  conversations,
  conversationId,
  loadingConversations,
  loadingConversation,
  asking,
  deletingConversationId,
  onNewChat,
  onOpenConversation,
  onDeleteConversation,
}: ConversationSidebarProps) {
  const [query, setQuery] = useState("");
  const busy = asking || loadingConversation;

  const totalMessages = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.messageCount ?? 0), 0),
    [conversations],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;

    return conversations.filter((c) =>
      (c.title || "New conversation").toLowerCase().includes(q),
    );
  }, [conversations, query]);

  const grouped = useMemo(() => {
    const map = new Map<Group, Conversation[]>();
    GROUPS.forEach((group) => map.set(group, []));

    filtered.forEach((conversation) => {
      const group = groupOf(
        conversation.updatedAt ?? conversation.lastMessageAt ?? conversation.createdAt,
      );
      map.get(group)!.push(conversation);
    });

    return GROUPS.map((group) => ({ group, items: map.get(group)! })).filter(
      (entry) => entry.items.length > 0,
    );
  }, [filtered]);

  return (
    <div className="card cv-card">
      <div className="card-header">
        <span className="icon-box">
          <ForumOutlined fontSize="small" />
        </span>

        <div className="cv-head-text">
          <div className="panel-title">Conversations</div>
          <div className="panel-caption">Resume or manage your chats</div>
        </div>

        <button
          type="button"
          className="ui-btn ui-btn-primary ui-btn-sm"
          onClick={onNewChat}
          disabled={busy}
        >
          <Add sx={{ fontSize: 16 }} />
          New chat
        </button>
      </div>

      <div className="cv-tools">
        <div className="ui-stats cols-2">
          <div className="ui-stat">
            <span className="ui-stat-label">Chats</span>
            <span className="ui-stat-value">{conversations.length}</span>
          </div>
          <div className="ui-stat">
            <span className="ui-stat-label">Messages</span>
            <span className="ui-stat-value">{totalMessages}</span>
          </div>
        </div>

        <label className="ui-search">
          <Search sx={{ fontSize: 17 }} />
          <input
            type="search"
            placeholder="Search conversations…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search conversations"
          />
        </label>
      </div>

      {loadingConversations ? (
        <div className="ui-empty">
          <CircularProgress size={20} color="inherit" />
          <span>Loading history…</span>
        </div>
      ) : conversations.length === 0 ? (
        <div className="ui-empty">
          <strong>No conversations yet</strong>
          <span>Start a new chat and it will show up here.</span>
        </div>
      ) : grouped.length === 0 ? (
        <div className="ui-empty">
          <strong>No matches</strong>
          <span>Try a different search term.</span>
        </div>
      ) : (
        <div className="cv-list">
          {grouped.map(({ group, items }) => (
            <div key={group}>
              <div className="ui-label cv-group-label">
                {group} · {items.length}
              </div>

              {items.map((conversation) => {
                const active = conversationId === conversation._id;
                const deleting = deletingConversationId === conversation._id;
                const when = relativeTime(
                  conversation.updatedAt ?? conversation.lastMessageAt ?? conversation.createdAt,
                );

                return (
                  <div
                    key={conversation._id}
                    className={`cv-item ${active ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className="cv-open"
                      disabled={busy}
                      aria-current={active ? "true" : undefined}
                      onClick={() => onOpenConversation(conversation._id)}
                    >
                      <div className="cv-title">
                        {conversation.title || "New conversation"}
                      </div>
                      <div className="cv-meta">
                        <span>{conversation.messageCount ?? 0} messages</span>
                        {when && <span>· {when}</span>}
                        {conversation.status === "archived" && (
                          <span className="ui-pill tone-amber">Archived</span>
                        )}
                      </div>
                    </button>

                    <div className="cv-actions">
                      <button
                        type="button"
                        className="ui-icon-btn danger"
                        title="Delete conversation"
                        aria-label={`Delete ${conversation.title || "conversation"}`}
                        disabled={deleting || busy}
                        onClick={() => onDeleteConversation(conversation)}
                      >
                        {deleting ? (
                          <CircularProgress size={14} color="inherit" />
                        ) : (
                          <DeleteOutlined sx={{ fontSize: 17 }} />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}