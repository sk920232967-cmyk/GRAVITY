import React, { useRef, useState } from "react";
import {
  Check,
  Download,
  MessageSquarePlus,
  Moon,
  Pencil,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import type { ConversationSummary, ThemeMode } from "../types";
import { GravityLogo } from "./GravityLogo";

interface SidebarProps {
  open: boolean;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onCloseMobile: () => void;
  canInstall?: boolean;
  onInstallApp?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  conversations,
  activeConversationId,
  theme,
  onToggleTheme,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onCloseMobile,
  canInstall = false,
  onInstallApp,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  const clearHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
  };

  const startRename = (e: React.MouseEvent, conv: ConversationSummary) => {
    e.stopPropagation();
    setEditingId(conv.id);
    setDraftTitle(conv.title);
  };

  const commitRename = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editingId) return;
    const clean = draftTitle.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    setBusyId(editingId);
    try {
      await onRenameConversation(editingId, clean);
    } finally {
      setBusyId(null);
      setEditingId(null);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setBusyId(id);
    try {
      await onDeleteConversation(id);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <div
        className={`sidebar-backdrop ${open ? "visible" : ""}`}
        onClick={onCloseMobile}
        aria-hidden="true"
      />
      <aside
        className={`sidebar ${open ? "" : "collapsed"}`}
        aria-label="GRAVITY Chat History"
      >
        <div className="sidebar-header">
          <div className="brand-lockup">
            <div className="brand-icon-box neu-raised-sm">
              <GravityLogo size={20} />
            </div>
            <span className="brand-name">GRAVITY</span>
          </div>

          <button
            type="button"
            className="neu-btn neu-icon-btn mobile-only-close"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            style={{ width: 34, height: 34, minWidth: 34 }}
          >
            <X size={16} />
          </button>
        </div>

        <button
          type="button"
          className="neu-btn new-chat-btn"
          onClick={onNewChat}
          data-testid="new-chat-btn"
        >
          <MessageSquarePlus size={18} />
          <span>New Chat</span>
        </button>

        <div className="sidebar-section-label">Chat History</div>

        <div className="chat-list" role="list">
          {conversations.length === 0 ? (
            <div className="sidebar-empty">
              Your conversations will be saved here automatically.
            </div>
          ) : (
            conversations.map((conv) => {
              const isActive = conv.id === activeConversationId;
              const isEditing = editingId === conv.id;

              return (
                <div
                  key={conv.id}
                  role="listitem"
                  className={`chat-item ${isActive ? "active" : ""}`}
                  onPointerDown={(e) => {
                    if (isEditing || (e.pointerType === "mouse" && e.button !== 0)) {
                      return;
                    }
                    const target = e.target as HTMLElement;
                    if (target.closest("button, input")) return;
                    holdStartRef.current = { x: e.clientX, y: e.clientY };
                    holdTimerRef.current = window.setTimeout(() => {
                      holdTimerRef.current = null;
                      suppressClickRef.current = true;
                      setEditingId(conv.id);
                      setDraftTitle(conv.title);
                    }, 450);
                  }}
                  onPointerMove={(e) => {
                    if (!holdStartRef.current) return;
                    if (
                      Math.abs(e.clientX - holdStartRef.current.x) > 10 ||
                      Math.abs(e.clientY - holdStartRef.current.y) > 10
                    ) {
                      clearHold();
                    }
                  }}
                  onPointerUp={clearHold}
                  onPointerLeave={clearHold}
                  onPointerCancel={clearHold}
                  onClick={() => {
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    if (!isEditing) onSelectConversation(conv.id);
                  }}
                >
                  {isEditing ? (
                    <form
                      onSubmit={commitRename}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <input
                        className="chat-rename-input"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        maxLength={80}
                        autoFocus
                        aria-label="Rename conversation"
                      />
                      <button
                        type="submit"
                        className="chat-action-mini"
                        disabled={busyId === conv.id}
                        aria-label="Save title"
                      >
                        <Check size={14} />
                      </button>
                      <button
                        type="button"
                        className="chat-action-mini"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                      >
                        <X size={14} />
                      </button>
                    </form>
                  ) : (
                    <>
                      <span className="chat-item-title" title={conv.title}>
                        {conv.title}
                      </span>
                      <div className="chat-item-actions">
                        <button
                          type="button"
                          className="chat-action-mini"
                          onClick={(e) => startRename(e, conv)}
                          aria-label={`Rename ${conv.title}`}
                          title="Rename chat"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="chat-action-mini danger"
                          disabled={busyId === conv.id}
                          onClick={(e) => handleDelete(e, conv.id)}
                          aria-label={`Delete ${conv.title}`}
                          title="Delete chat"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="sidebar-footer" style={{ flexDirection: "column" }}>
          {canInstall && onInstallApp && (
            <button
              type="button"
              className="neu-btn neu-btn-accent"
              onClick={onInstallApp}
              style={{ width: "100%", height: 40, fontSize: "0.82rem", fontWeight: 600 }}
              data-testid="install-app-btn"
            >
              <Download size={15} />
              <span>Install App</span>
            </button>
          )}
          <button
            type="button"
            className="neu-btn"
            onClick={onToggleTheme}
            style={{ width: "100%", height: 40, fontSize: "0.82rem", fontWeight: 600 }}
            aria-label="Toggle Black or White theme"
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            <span>{theme === "dark" ? "White Theme" : "Black Theme"}</span>
          </button>
        </div>
      </aside>
    </>
  );
};
