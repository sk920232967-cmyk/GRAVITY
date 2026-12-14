import React, { useEffect, useState } from "react";
import { Download, FileText, Sparkles, X } from "lucide-react";
import type { ChatMessage } from "../types";
import { generatePdfDraftApi } from "../utils/api";
import { downloadMarkdownPdf, exportConversationPdf } from "../utils/pdfGenerator";
import { clampToMaxWords, MAX_INPUT_WORDS } from "../utils/words";

interface PdfGeneratorModalProps {
  open: boolean;
  onClose: () => void;
  activeChatTitle?: string;
  messages: ChatMessage[];
}

const PDF_TEMPLATES = [
  {
    label: "Study Notes",
    prompt: "Create concise 1-page study notes on REST API design best practices with examples.",
  },
  {
    label: "Resume Template",
    prompt: "Create a clean modern software developer resume template in Markdown.",
  },
  {
    label: "Project Proposal",
    prompt: "Write a clear 1-page project proposal for building a mobile-first web application.",
  },
];

export const PdfGeneratorModal: React.FC<PdfGeneratorModalProps> = ({
  open,
  onClose,
  activeChatTitle,
  messages,
}) => {
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("GRAVITY Document");
  const [content, setContent] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isGenerating && !isDownloading) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isDownloading, isGenerating, onClose, open]);

  if (!open) return null;

  const handleGenerateWithAi = async (customPrompt?: string) => {
    const query = (customPrompt ?? prompt).trim();
    if (!query || isGenerating) return;
    setErrorMsg(null);
    setIsGenerating(true);

    try {
      const draft = await generatePdfDraftApi(query);
      setTitle(draft.title || "GRAVITY Document");
      setContent(draft.content || "");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to generate PDF content."
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!content.trim() || isDownloading) return;
    setErrorMsg(null);
    setIsDownloading(true);
    try {
      await downloadMarkdownPdf({ title, content, filename: title });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to export PDF file."
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const handleExportCurrentChat = async () => {
    if (messages.length === 0 || isDownloading) return;
    setErrorMsg(null);
    setIsDownloading(true);
    try {
      await exportConversationPdf(activeChatTitle || "GRAVITY Chat", messages);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to export chat PDF."
      );
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <div
      className="lightbox-overlay"
      onClick={() => {
        if (!isGenerating && !isDownloading) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="GRAVITY PDF Generator"
      data-testid="pdf-generator-modal"
    >
      <div
        className="pdf-modal neu-raised"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pdf-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="brand-icon-box neu-raised-sm" style={{ width: 34, height: 34 }}>
              <FileText size={17} />
            </div>
            <div>
              <h2 className="pdf-modal-title">GRAVITY PDF GENERATOR</h2>
              <p className="pdf-modal-subtitle">
                Generate content with GRAVITY or write custom text and download as PDF
              </p>
            </div>
          </div>

          <button
            type="button"
            className="neu-btn neu-icon-btn"
            onClick={onClose}
            disabled={isGenerating || isDownloading}
            aria-label="Close PDF Generator"
            style={{ width: 36, height: 36, minWidth: 36 }}
          >
            <X size={16} />
          </button>
        </div>

        {errorMsg && (
          <div className="input-error-toast neu-raised-sm" role="alert">
            <span>{errorMsg}</span>
            <button
              type="button"
              className="chat-action-mini"
              onClick={() => setErrorMsg(null)}
              aria-label="Dismiss error"
            >
              <X size={14} />
            </button>
          </div>
        )}

        <div className="pdf-section">
          <label className="pdf-label" htmlFor="pdf-ai-prompt">
            Generate PDF Content with GRAVITY
          </label>
          <div className="pdf-ai-row">
            <input
              id="pdf-ai-prompt"
              type="text"
              className="pdf-input neu-inset"
              placeholder="e.g. Create Python interview notes or a leave application..."
              value={prompt}
              disabled={isGenerating}
              data-testid="pdf-prompt-input"
              onChange={(e) => {
                const clamped = clampToMaxWords(e.target.value, MAX_INPUT_WORDS);
                setPrompt(clamped.text);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleGenerateWithAi();
                }
              }}
            />
            <button
              type="button"
              className="neu-btn neu-btn-accent pdf-gen-btn"
              onClick={() => handleGenerateWithAi()}
              disabled={!prompt.trim() || isGenerating}
              data-testid="pdf-ai-generate-btn"
            >
              {isGenerating ? (
                <span className="send-spinner" />
              ) : (
                <Sparkles size={15} />
              )}
              <span>{isGenerating ? "Writing..." : "Generate"}</span>
            </button>
          </div>

          <div className="pdf-templates">
            {PDF_TEMPLATES.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                className="neu-btn pdf-template-chip"
                disabled={isGenerating}
                onClick={() => {
                  setPrompt(tpl.prompt);
                  handleGenerateWithAi(tpl.prompt);
                }}
              >
                {tpl.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pdf-section">
          <label className="pdf-label" htmlFor="pdf-doc-title">
            PDF Title
          </label>
          <input
            id="pdf-doc-title"
            type="text"
            className="pdf-input neu-inset"
            value={title}
            maxLength={100}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Document Title"
            data-testid="pdf-title-input"
          />
        </div>

        <div className="pdf-section" style={{ flex: 1, minHeight: 0 }}>
          <label className="pdf-label" htmlFor="pdf-doc-content">
            PDF Content (Markdown &amp; Multilingual supported)
          </label>
          <textarea
            id="pdf-doc-content"
            className="pdf-textarea neu-inset"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Generated content will appear here, or write/paste your own text..."
            data-testid="pdf-content-textarea"
          />
        </div>

        <div className="pdf-modal-footer">
          {messages.length > 0 && (
            <button
              type="button"
              className="neu-btn pdf-footer-btn"
              onClick={handleExportCurrentChat}
              disabled={isDownloading}
              data-testid="pdf-export-chat-btn"
            >
              <Download size={15} />
              <span>Export Current Chat</span>
            </button>
          )}

          <div style={{ display: "flex", gap: 10, marginLeft: "auto" }}>
            <button
              type="button"
              className="neu-btn pdf-footer-btn"
              onClick={onClose}
              disabled={isGenerating || isDownloading}
            >
              Cancel
            </button>
            <button
              type="button"
              className="neu-btn neu-btn-accent pdf-footer-btn"
              onClick={handleDownloadPdf}
              disabled={!content.trim() || isDownloading}
              data-testid="pdf-download-btn"
            >
              <Download size={15} />
              <span>{isDownloading ? "Creating..." : "Download PDF"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
