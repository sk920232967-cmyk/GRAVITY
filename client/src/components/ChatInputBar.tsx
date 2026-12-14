import React, { useEffect, useRef, useState } from "react";
import {
  FilePlus2,
  FileText,
  Image as ImageIcon,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  SendHorizontal,
  Square,
  X,
} from "lucide-react";
import type { PendingFile } from "../types";
import {
  createSpeechController,
  isSpeechRecognitionSupported,
  type SpeechController,
} from "../utils/speech";
import { clampToMaxWords, countWords, MAX_INPUT_WORDS } from "../utils/words";

interface ChatInputBarProps {
  input: string;
  onChangeInput: (val: string) => void;
  pendingFiles: PendingFile[];
  onAddFiles: (files: FileList | null, expectedKind: "image" | "document") => void;
  onRemoveFile: (localId: string) => void;
  onSend: () => void;
  onStop?: () => void;
  onOpenPdfGenerator?: () => void;
  isBusy: boolean;
  errorMsg: string | null;
  onClearError: () => void;
}

export const ChatInputBar: React.FC<ChatInputBarProps> = ({
  input,
  onChangeInput,
  pendingFiles,
  onAddFiles,
  onRemoveFile,
  onSend,
  onStop,
  onOpenPdfGenerator,
  isBusy,
  errorMsg,
  onClearError,
}) => {
  const [plusOpen, setPlusOpen] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [localAlert, setLocalAlert] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const plusContainerRef = useRef<HTMLDivElement | null>(null);
  const speechRef = useRef<SpeechController | null>(null);
  const inputRef = useRef(input);
  inputRef.current = input;

  const speechSupported = isSpeechRecognitionSupported();
  const displayValue = interimText
    ? `${input}${input && !/\s$/.test(input) ? " " : ""}${interimText}`
    : input;

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [displayValue]);

  // Close Plus popover on outside click or Escape key
  useEffect(() => {
    if (!plusOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (
        plusContainerRef.current &&
        !plusContainerRef.current.contains(e.target as Node)
      ) {
        setPlusOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPlusOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [plusOpen]);

  // Stop speech recognition cleanly on unmount
  useEffect(() => {
    return () => {
      speechRef.current?.stop();
    };
  }, []);

  const handleTextChange = (raw: string) => {
    if (localAlert) setLocalAlert(null);
    if (errorMsg) onClearError();
    const clamped = clampToMaxWords(raw, MAX_INPUT_WORDS);
    if (clamped.wasTruncated) {
      setLocalAlert(`Maximum ${MAX_INPUT_WORDS} words allowed per message.`);
    }
    onChangeInput(clamped.text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isBusy && canSend) {
        if (isListening) speechRef.current?.stop();
        onSend();
      }
    }
  };

  const toggleMic = () => {
    setLocalAlert(null);
    if (errorMsg) onClearError();

    if (!speechSupported) {
      setLocalAlert(
        "Voice recognition is not supported in this browser. Please use Chrome, Edge, or Safari."
      );
      return;
    }

    if (isListening) {
      speechRef.current?.stop();
      return;
    }

    const controller = createSpeechController({
      onStart: () => {
        setIsListening(true);
        setInterimText("");
      },
      onTranscript: (finalChunk, interimChunk) => {
        if (finalChunk.trim()) {
          const base = inputRef.current;
          const joined = base
            ? `${base}${/\s$/.test(base) ? "" : " "}${finalChunk.trim()}`
            : finalChunk.trim();
          const clamped = clampToMaxWords(joined, MAX_INPUT_WORDS);
          onChangeInput(clamped.text);
          if (clamped.wasTruncated) {
            setLocalAlert(`Reached the ${MAX_INPUT_WORDS}-word limit.`);
          }
        }
        setInterimText(interimChunk.trim());
      },
      onError: (msg) => {
        setLocalAlert(msg);
      },
      onEnd: () => {
        setIsListening(false);
        setInterimText("");
        textareaRef.current?.focus();
      },
    });

    speechRef.current = controller;
    controller.start();
  };

  const canSend =
    !isBusy &&
    (input.trim().length > 0 || pendingFiles.length > 0) &&
    countWords(input) <= MAX_INPUT_WORDS;

  const activeAlert = errorMsg || localAlert;

  return (
    <div className="input-dock">
      <div className="input-dock-inner">
        {activeAlert && (
          <div className="input-error-toast neu-raised-sm" role="alert">
            <span>{activeAlert}</span>
            <button
              type="button"
              className="chat-action-mini"
              onClick={() => {
                setLocalAlert(null);
                onClearError();
              }}
              aria-label="Dismiss error"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {isListening && (
          <div className="listening-pill neu-raised-sm" role="status">
            <span className="listening-pulse" />
            <span>Listening… speak now, then review or send</span>
          </div>
        )}

        {pendingFiles.length > 0 && (
          <div className="pending-attachments-strip">
            {pendingFiles.map((pf) => (
              <div key={pf.localId} className="pending-item neu-raised-sm">
                {pf.kind === "image" && pf.previewUrl ? (
                  <img
                    src={pf.previewUrl}
                    alt={pf.file.name}
                    className="pending-thumb"
                  />
                ) : (
                  <div className="pending-file-icon neu-inset">
                    <FileText size={18} />
                  </div>
                )}
                <span className="pending-name" title={pf.file.name}>
                  {pf.file.name}
                </span>
                <button
                  type="button"
                  className="pending-remove"
                  onClick={() => onRemoveFile(pf.localId)}
                  aria-label={`Remove ${pf.file.name}`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="composer-bar neu-raised">
          {/* LEFT: Plus (+) menu */}
          <div className="composer-left" ref={plusContainerRef}>
            <button
              type="button"
              className="neu-btn neu-icon-btn"
              onClick={() => setPlusOpen((v) => !v)}
              disabled={isBusy}
              aria-label="Add File or Image"
              aria-expanded={plusOpen}
              data-testid="plus-menu-btn"
            >
              <Plus
                size={19}
                style={{
                  transform: plusOpen ? "rotate(45deg)" : "rotate(0deg)",
                  transition: "transform 180ms ease",
                }}
              />
            </button>

            {plusOpen && (
              <div className="plus-menu neu-raised" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="plus-menu-item"
                  onClick={() => {
                    setPlusOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <Paperclip size={16} />
                  <span>Add File</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="plus-menu-item"
                  onClick={() => {
                    setPlusOpen(false);
                    imageInputRef.current?.click();
                  }}
                >
                  <ImageIcon size={16} />
                  <span>Add Image</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="plus-menu-item"
                  onClick={() => {
                    setPlusOpen(false);
                    onOpenPdfGenerator?.();
                  }}
                  data-testid="plus-create-pdf-btn"
                >
                  <FilePlus2 size={16} />
                  <span>Create PDF</span>
                </button>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              accept=".pdf,.txt,.md,.markdown,.csv,.json,.html,.htm,.docx,.xlsx,.pptx,application/pdf,text/plain,text/markdown,text/csv,application/json"
              onChange={(e) => {
                onAddFiles(e.target.files, "document");
                e.target.value = "";
              }}
            />

            <input
              ref={imageInputRef}
              type="file"
              multiple
              hidden
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => {
                onAddFiles(e.target.files, "image");
                e.target.value = "";
              }}
            />
          </div>

          {/* MIDDLE: Message input */}
          <div className="composer-middle neu-inset">
            <textarea
              ref={textareaRef}
              rows={1}
              className="composer-textarea"
              placeholder="Message GRAVITY..."
              value={displayValue}
              onChange={(e) => handleTextChange(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isBusy}
              aria-label="Message GRAVITY"
              data-testid="chat-input"
            />
          </div>

          {/* RIGHT: Microphone + Send */}
          <div className="composer-right">
            <button
              type="button"
              className={`neu-btn neu-icon-btn mic-btn ${
                isListening ? "listening" : ""
              }`}
              onClick={toggleMic}
              disabled={isBusy}
              aria-label={isListening ? "Stop listening" : "Start voice input"}
              title={
                speechSupported
                  ? isListening
                    ? "Stop listening"
                    : "Voice input"
                  : "Speech recognition unavailable in this browser"
              }
              data-testid="mic-btn"
            >
              {isListening ? <MicOff size={18} /> : <Mic size={18} />}
            </button>

            <button
              type="button"
              className="neu-btn neu-icon-btn neu-btn-accent"
              onClick={() => {
                if (isBusy) {
                  onStop?.();
                  return;
                }
                if (isListening) speechRef.current?.stop();
                onSend();
              }}
              disabled={!isBusy && !canSend}
              aria-label={isBusy ? "Stop generating" : "Send message"}
              title={isBusy ? "Stop generating" : "Send message"}
              data-testid="send-btn"
            >
              {isBusy ? (
                <Square size={15} fill="currentColor" />
              ) : (
                <SendHorizontal size={18} />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
