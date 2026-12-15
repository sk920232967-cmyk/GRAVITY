import React, { useEffect, useState } from "react";
import { Check, Copy, Download, ExternalLink, Smartphone, X } from "lucide-react";
import { GravityLogo } from "./GravityLogo";

interface InstallModalProps {
  open: boolean;
  onClose: () => void;
  hasNativePrompt: boolean;
  onTriggerNativeInstall: () => void;
}

function getPlatformHints() {
  if (typeof navigator === "undefined") {
    return { isIOS: false, isAndroid: false, isInAppBrowser: false };
  }
  const ua = navigator.userAgent || "";
  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isInAppBrowser =
    /FBAN|FBAV|Instagram|WhatsApp|Line|MicroMessenger|Snapchat|;\s*wv\)|GSA\//i.test(
      ua
    );
  return { isIOS, isAndroid, isInAppBrowser };
}

export const InstallModal: React.FC<InstallModalProps> = ({
  open,
  onClose,
  hasNativePrompt,
  onTriggerNativeInstall,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const { isIOS, isAndroid, isInAppBrowser } = getPlatformHints();
  const appUrl =
    typeof window !== "undefined" ? window.location.origin : "https://gravity-ten-rouge.vercel.app";

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <div
      className="lightbox-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-modal-title"
      onClick={onClose}
      data-testid="install-modal"
    >
      <div
        className="install-modal neu-raised"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="install-modal-header">
          <div className="brand-lockup">
            <div
              className="brand-icon-box neu-raised-sm"
              style={{ width: 34, height: 34, borderRadius: 11 }}
            >
              <GravityLogo size={18} />
            </div>
            <div>
              <h2 id="install-modal-title" className="install-modal-title">
                Install GRAVITY
              </h2>
              <p className="install-modal-sub">
                Add GRAVITY as an app on your phone or desktop
              </p>
            </div>
          </div>
          <button
            type="button"
            className="neu-btn neu-icon-btn"
            onClick={onClose}
            aria-label="Close install guide"
          >
            <X size={16} />
          </button>
        </div>

        {hasNativePrompt && (
          <button
            type="button"
            className="neu-btn neu-btn-accent install-primary-btn"
            onClick={onTriggerNativeInstall}
            data-testid="install-modal-native-btn"
          >
            <Download size={16} />
            <span>Install GRAVITY App Now</span>
          </button>
        )}

        {isInAppBrowser && (
          <div className="install-callout neu-inset" role="note">
            <ExternalLink size={16} />
            <span>
              In-app browsers (WhatsApp, Instagram, Google) cannot install apps directly. Tap the top menu and select{" "}
              <strong>{isIOS ? "Open in Safari" : "Open in Chrome"}</strong> first.
            </span>
          </div>
        )}

        <div className="install-steps-list">
          {(!isIOS || isAndroid) && (
            <div className="install-step-card neu-inset">
              <div className="install-step-heading">
                <Smartphone size={15} />
                <span>Android (Google Chrome)</span>
              </div>
              <ol className="install-steps">
                <li>
                  Open this link in <strong>Google Chrome</strong>.
                </li>
                <li>
                  Tap the <strong>⋮</strong> menu in the top-right corner.
                </li>
                <li>
                  Tap <strong>Install app</strong> or <strong>Add to home screen</strong> → confirm <strong>Install</strong>.
                </li>
              </ol>
            </div>
          )}

          {(isIOS || !isAndroid) && (
            <div className="install-step-card neu-inset">
              <div className="install-step-heading">
                <Smartphone size={15} />
                <span>iPhone / iPad (Safari)</span>
              </div>
              <ol className="install-steps">
                <li>
                  Open this link in <strong>Safari</strong>.
                </li>
                <li>
                  Tap the <strong>Share</strong> button (square with upward arrow).
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong> → <strong>Add</strong>.
                </li>
              </ol>
            </div>
          )}
        </div>

        <div className="install-copy-row">
          <div className="install-url-box neu-inset" title={appUrl}>
            {appUrl}
          </div>
          <button
            type="button"
            className="neu-btn"
            onClick={handleCopyUrl}
            style={{ height: 40, padding: "0 14px", fontSize: "0.82rem", fontWeight: 600 }}
            data-testid="copy-install-url-btn"
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            <span>{copied ? "Copied" : "Copy Link"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
