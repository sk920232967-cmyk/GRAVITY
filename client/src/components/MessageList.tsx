import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, Check, Copy, FileText, X } from "lucide-react";
import type { ChatMessage } from "../types";
import { GravityLogo } from "./GravityLogo";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface MessageItemProps {
  message: ChatMessage;
  onZoomImage: (url: string, name: string) => void;
}

const MessageItem: React.FC<MessageItemProps> = React.memo(
  ({ message, onZoomImage }) => {
    const [copied, setCopied] = useState(false);

    const handleCopy = async () => {
      try {
        await navigator.clipboard.writeText(message.content);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } catch {
        // Ignore clipboard denial
      }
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

        <div
          className={`message-bubble ${
            isUser ? "neu-inset" : "neu-raised"
          } ${message.isError ? "error-bubble" : ""}`}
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
            message.content ? (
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
      </article>
    );
  }
);
MessageItem.displayName = "MessageItem";

interface MessageListProps {
  messages: ChatMessage[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
}

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  scrollContainerRef,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [zoomed, setZoomed] = useState<{ url: string; name: string } | null>(
    null
  );
  const stickToBottomRef = useRef(true);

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
