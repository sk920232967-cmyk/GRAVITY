import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, Check, Copy, FileDown, FileText, Pencil, X } from "lucide-react";
import type { ChatMessage } from "../types";
import { downloadMarkdownPdf, sanitizePdfFilename } from "../utils/pdfGenerator";
import { clampToMaxWords, MAX_INPUT_WORDS } from "../utils/words";
import { GravityLogo } from "./GravityLogo";
import { MarkdownRenderer } from "./MarkdownRenderer";

const HOLD_DURATION_MS = 450;

interface MessageItemProps {
  message: ChatMessage;
  isBusy: boolean;
  holdMenuOpen: boolean;
  isEditing: boolean;
  onOpenHoldMenu: (messageId: string) => void;
  onCloseHoldMenu: () => void;
  onStartEdit: (messageId: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (messageId: string, newContent: string) => void;
  onZoomImage: (url: string, name: string) => void;
}

const MessageItem: React.FC<MessageItemProps> = React.memo(
  ({
    message,
    isBusy,
    holdMenuOpen,
    isEditing,
    onOpenHoldMenu,
    onCloseHoldMenu,
    onStartEdit,
    onCancelEdit,
    onSaveEdit,
    onZoomImage,
  }) => {
    const [copied, setCopied] = useState(false);
    const [exportingPdf, setExportingPdf] = useState(false);
    const [isHolding, setIsHolding] = useState(false);
    const [draftText, setDraftText] = useState(message.content);
    const holdTimerRef = useRef<number | null>(null);
    const startPosRef = useRef<{ x: number; y: number } | null>(null);

    useEffect(() => {
      if (isEditing) {
        setDraftText(message.content);
      }
    }, [isEditing, message.content]);

    useEffect(() => {
      return () => {
        if (holdTimerRef.current !== null) {
          window.clearTimeout(holdTimerRef.current);
        }
      };
    }, []);

    const clearHoldTimer = () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      startPosRef.current = null;
      setIsHolding(false);
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (
        !isUser ||
        isBusy ||
        isEditing ||
        message.id.startsWith("temp-") ||
        (e.pointerType === "mouse" && e.button !== 0)
      ) {
        return;
      }
      const target = e.target as HTMLElement;
      if (target.closest("button, a, img, textarea, input")) return;

      startPosRef.current = { x: e.clientX, y: e.clientY };
      setIsHolding(true);
      holdTimerRef.current = window.setTimeout(() => {
        holdTimerRef.current = null;
        setIsHolding(false);
        onOpenHoldMenu(message.id);
      }, HOLD_DURATION_MS);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!startPosRef.current) return;
      const dx = Math.abs(e.clientX - startPosRef.current.x);
      const dy = Math.abs(e.clientY - startPosRef.current.y);
      if (dx > 10 || dy > 10) {
        clearHoldTimer();
      }
    };

    const handleCopy = async () => {
      try {
        await navigator.clipboard.writeText(message.content);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } catch {
        // Ignore clipboard denial
      }
    };

    const handleDownloadMessagePdf = async () => {
      if (exportingPdf || !message.content.trim()) return;
      setExportingPdf(true);
      try {
        const title = message.pdfTitle || "GRAVITY Document";
        await downloadMarkdownPdf({
          title,
          content: message.content,
          filename: title,
        });
      } finally {
        setExportingPdf(false);
      }
    };

    const handleSave = () => {
      const clean = draftText.trim();
      if (!clean && message.attachments.length === 0) return;
      onSaveEdit(message.id, clean);
    };

    const isUser = message.role === "user";

    return (
      <article
        className={`message-row ${isUser ? "user" : "assistant"}`}
        aria-label={isUser ? "Your message" : "GRAVITY response"}
      >
        {!isUser && (
          <div className="assistant-avatar neu-raised-sm" title="GRAVITY">
            <GravityLogo size={18} />
          </div>
        )}

        <div className={`message-bubble-wrap ${isUser ? "user" : "assistant"}`}>
          <div
            className={`message-bubble ${
              isUser ? "neu-inset" : "neu-raised"
            } ${message.isError ? "error-bubble" : ""} ${
              isHolding ? "holding" : ""
            }`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={clearHoldTimer}
            onPointerLeave={clearHoldTimer}
            onPointerCancel={clearHoldTimer}
            onContextMenu={(e) => {
              if (isUser && !isBusy && !isEditing && !message.id.startsWith("temp-")) {
                e.preventDefault();
                onOpenHoldMenu(message.id);
              }
            }}
          >
            {message.attachments.length > 0 && (
              <div className="message-attachments">
                {message.attachments.map((att) =>
                  att.kind === "image" ? (
                    <img
                      key={att.id}
                      src={att.url}
                      alt={att.name}
                      className="msg-image-thumb"
                      loading="lazy"
                      onClick={() => onZoomImage(att.url, att.name)}
                    />
                  ) : (
                    <a
                      key={att.id}
                      href={att.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="msg-file-chip neu-raised-sm"
                      title={att.name}
                    >
                      <FileText size={16} />
                      <span>{att.name}</span>
                    </a>
                  )
                )}
              </div>
            )}

            {isUser ? (
              isEditing ? (
                <div className="message-edit-box">
                  <textarea
                    className="message-edit-textarea neu-raised-sm"
                    value={draftText}
                    rows={2}
                    autoFocus
                    aria-label="Edit message"
                    data-testid="edit-message-textarea"
                    onChange={(e) => {
                      const clamped = clampToMaxWords(
                        e.target.value,
                        MAX_INPUT_WORDS
                      );
                      setDraftText(clamped.text);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleSave();
                      } else if (e.key === "Escape") {
                        onCancelEdit();
                      }
                    }}
                  />
                  <div className="message-edit-actions">
                    <button
                      type="button"
                      className="neu-btn message-edit-btn"
                      onClick={onCancelEdit}
                    >
                      <X size={14} />
                      <span>Cancel</span>
                    </button>
                    <button
                      type="button"
                      className="neu-btn neu-btn-accent message-edit-btn"
                      onClick={handleSave}
                      disabled={
                        !draftText.trim() && message.attachments.length === 0
                      }
                      data-testid="save-edit-btn"
                    >
                      <Check size={14} />
                      <span>Save & Send</span>
                    </button>
                  </div>
                </div>
              ) : message.content ? (
                <div style={{ whiteSpace: "pre-wrap" }}>{message.content}</div>
              ) : null
            ) : message.isStreaming && !message.content ? (
              <div className="typing-dots" aria-label="GRAVITY is thinking">
                <span />
                <span />
                <span />
              </div>
            ) : (
              <MarkdownRenderer content={message.content} />
            )}

            {!isUser &&
              !message.isStreaming &&
              message.pdfTitle &&
              message.content && (
                <button
                  type="button"
                  className="neu-btn msg-pdf-card"
                  onClick={handleDownloadMessagePdf}
                  disabled={exportingPdf}
                  data-testid="msg-pdf-card"
                >
                  <div className="msg-pdf-icon neu-inset">
                    <FileDown size={18} />
                  </div>
                  <div className="msg-pdf-info">
                    <span className="msg-pdf-name">
                      {sanitizePdfFilename(message.pdfTitle)}
                    </span>
                    <span className="msg-pdf-sub">
                      {exportingPdf ? "Generating PDF..." : "Click to download PDF"}
                    </span>
                  </div>
                </button>
              )}

            {!isUser && !message.isStreaming && message.content && (
              <div className="message-meta-bar">
                <span>GRAVITY</span>
                <button
                  type="button"
                  className="copy-msg-btn"
                  onClick={handleCopy}
                  aria-label="Copy response"
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
              </div>
            )}
          </div>

          {isUser && holdMenuOpen && !isEditing && (
            <div
              className="hold-action-bar neu-raised"
              role="toolbar"
              aria-label="Message options"
              data-testid="message-hold-menu"
            >
              <button
                type="button"
                className="hold-action-btn"
                onClick={() => onStartEdit(message.id)}
                data-testid="hold-edit-btn"
              >
                <Pencil size={14} />
                <span>Edit</span>
              </button>
              {message.content && (
                <button
                  type="button"
                  className="hold-action-btn"
                  onClick={() => {
                    handleCopy();
                    onCloseHoldMenu();
                  }}
                >
                  <Copy size={14} />
                  <span>Copy</span>
                </button>
              )}
              <button
                type="button"
                className="hold-action-btn"
                onClick={onCloseHoldMenu}
                aria-label="Close options"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </article>
    );
  }
);
MessageItem.displayName = "MessageItem";

interface MessageListProps {
  messages: ChatMessage[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  isBusy?: boolean;
  onEditMessage?: (messageId: string, newContent: string) => Promise<void> | void;
}

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  scrollContainerRef,
  isBusy = false,
  onEditMessage,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [zoomed, setZoomed] = useState<{ url: string; name: string } | null>(
    null
  );
  const [holdMenuId, setHoldMenuId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const stickToBottomRef = useRef(true);

  useEffect(() => {
    if (!holdMenuId) return;
    const closeOnOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest(".hold-action-bar")) {
        setHoldMenuId(null);
      }
    };
    const closeOnEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHoldMenuId(null);
    };
    document.addEventListener("mousedown", closeOnOutside);
    document.addEventListener("keydown", closeOnEsc);
    return () => {
      document.removeEventListener("mousedown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEsc);
    };
  }, [holdMenuId]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const handleScroll = () => {
      const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const nearBottom = distFromBottom < 96;
      stickToBottomRef.current = nearBottom;
      setShowScrollBtn(!nearBottom);
    };

    el.addEventListener("scroll", handleScroll, { passive: true });
    return () => el.removeEventListener("scroll", handleScroll);
  }, [scrollContainerRef]);

  useEffect(() => {
    if (stickToBottomRef.current) {
      requestAnimationFrame(() => {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
      });
    }
  }, [messages]);

  const scrollToBottom = () => {
    stickToBottomRef.current = true;
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <>
      {messages.map((msg) => (
        <MessageItem
          key={msg.id}
          message={msg}
          isBusy={isBusy}
          holdMenuOpen={holdMenuId === msg.id}
          isEditing={editingMsgId === msg.id}
          onOpenHoldMenu={(id) => {
            setEditingMsgId(null);
            setHoldMenuId(id);
          }}
          onCloseHoldMenu={() => setHoldMenuId(null)}
          onStartEdit={(id) => {
            setHoldMenuId(null);
            setEditingMsgId(id);
          }}
          onCancelEdit={() => setEditingMsgId(null)}
          onSaveEdit={(id, newContent) => {
            setEditingMsgId(null);
            setHoldMenuId(null);
            onEditMessage?.(id, newContent);
          }}
          onZoomImage={(url, name) => setZoomed({ url, name })}
        />
      ))}
      <div ref={bottomRef} style={{ height: 4 }} />

      {showScrollBtn && (
        <button
          type="button"
          className="neu-btn scroll-bottom-btn"
          onClick={scrollToBottom}
          aria-label="Scroll to bottom"
        >
          <ArrowDown size={17} />
        </button>
      )}

      {zoomed && (
        <div
          className="lightbox-overlay"
          onClick={() => setZoomed(null)}
          role="dialog"
          aria-modal="true"
          aria-label={zoomed.name}
        >
          <div
            className="lightbox-content neu-raised"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="neu-btn neu-icon-btn lightbox-close"
              onClick={() => setZoomed(null)}
              aria-label="Close preview"
            >
              <X size={17} />
            </button>
            <img src={zoomed.url} alt={zoomed.name} className="lightbox-img" />
          </div>
        </div>
      )}
    </>
  );
};
