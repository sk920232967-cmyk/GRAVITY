import React, { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type {
  ChatMessage,
  ConversationSummary,
  HealthInfo,
  PendingFile,
  ThemeMode,
} from "./types";
import {
  deleteConversationApi,
  fetchConversationDetail,
  fetchConversations,
  fetchHealth,
  renameConversationApi,
  sendChatStream,
} from "./utils/api";
import { LoadingScreen } from "./components/LoadingScreen";
import { Sidebar } from "./components/Sidebar";
import { Navbar } from "./components/Navbar";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { MessageList } from "./components/MessageList";
import { ChatInputBar } from "./components/ChatInputBar";
import { InstallModal } from "./components/InstallModal";
import { downloadMarkdownPdf } from "./utils/pdfGenerator";

const THEME_STORAGE_KEY = "gravity_theme";
const ACTIVE_CHAT_STORAGE_KEY = "gravity_active_conversation";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

const ALLOWED_DOC_EXTS = new Set([
  ".pdf",
  ".txt",
  ".log",
  ".md",
  ".markdown",
  ".csv",
  ".json",
  ".html",
  ".htm",
  ".docx",
  ".xlsx",
  ".pptx",
]);

function getInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage access errors
  }
  return "dark";
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [bootLoading, setBootLoading] = useState(true);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth > 820 : true
  );
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const [installPrompt, setInstallPrompt] = useState<{
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string }>;
  } | null>(null);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [isAppInstalled, setIsAppInstalled] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const nav = navigator as Navigator & { standalone?: boolean };
    return (
      window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
      nav.standalone === true ||
      /Electron/i.test(navigator.userAgent)
    );
  });

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const submitLockRef = useRef(false);
  const pendingFilesRef = useRef<PendingFile[]>(pendingFiles);
  pendingFilesRef.current = pendingFiles;

  // Apply theme attribute and PWA status-bar color
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", theme === "dark" ? "#17191f" : "#e7ecf3");
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Listen for browser PWA install prompt
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(
        e as unknown as {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: string }>;
        }
      );
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsAppInstalled(true);
      setInstallModalOpen(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const pf of pendingFilesRef.current) {
        if (pf.previewUrl) URL.revokeObjectURL(pf.previewUrl);
      }
    };
  }, []);

  // Bootstrap health, chat history, and last active conversation
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        const [healthData, convList] = await Promise.all([
          fetchHealth().catch(() => null),
          fetchConversations().catch(() => []),
        ]);
        if (cancelled) return;

        if (healthData) setHealth(healthData);
        setConversations(convList);

        let savedId: string | null = null;
        try {
          savedId = localStorage.getItem(ACTIVE_CHAT_STORAGE_KEY);
        } catch {
          savedId = null;
        }

        if (savedId && convList.some((c) => c.id === savedId)) {
          const params = new URLSearchParams(window.location.search);
          if (params.get("new") === "1") {
            persistActiveChatId(null);
            window.history.replaceState({}, "", "/");
          } else {
            try {
              const detail = await fetchConversationDetail(savedId);
              if (!cancelled) {
                setActiveConversationId(detail.conversation.id);
                setMessages(detail.messages);
              }
            } catch {
              // Conversation could not be restored
            }
          }
        }
      } finally {
        if (!cancelled) {
          setTimeout(() => setBootLoading(false), 260);
        }
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistActiveChatId = useCallback((id: string | null) => {
    try {
      if (id) localStorage.setItem(ACTIVE_CHAT_STORAGE_KEY, id);
      else localStorage.removeItem(ACTIVE_CHAT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const clearPendingFiles = useCallback(() => {
    setPendingFiles((prev) => {
      for (const item of prev) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      return [];
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const handleNewChat = useCallback(() => {
    abortRef.current?.abort();
    submitLockRef.current = false;
    setIsBusy(false);
    setActiveConversationId(null);
    persistActiveChatId(null);
    setMessages([]);
    setInput("");
    setInputError(null);
    clearPendingFiles();
    if (window.innerWidth <= 820) {
      setSidebarOpen(false);
    }
  }, [clearPendingFiles, persistActiveChatId]);

  const handleSelectConversation = useCallback(
    async (id: string) => {
      if (id === activeConversationId && messages.length > 0) {
        if (window.innerWidth <= 820) setSidebarOpen(false);
        return;
      }

      abortRef.current?.abort();
      submitLockRef.current = false;
      setIsBusy(false);
      setInputError(null);
      clearPendingFiles();

      try {
        const detail = await fetchConversationDetail(id);
        setActiveConversationId(detail.conversation.id);
        persistActiveChatId(detail.conversation.id);
        setMessages(detail.messages);
      } catch (err) {
        setInputError(
          err instanceof Error ? err.message : "Could not load conversation."
        );
      } finally {
        if (window.innerWidth <= 820) setSidebarOpen(false);
      }
    },
    [activeConversationId, clearPendingFiles, messages.length, persistActiveChatId]
  );

  const handleRenameConversation = useCallback(
    async (id: string, title: string) => {
      const updated = await renameConversationApi(id, title);
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title: updated.title } : c))
      );
    },
    []
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      await deleteConversationApi(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        setActiveConversationId(null);
        persistActiveChatId(null);
        setMessages([]);
      }
    },
    [activeConversationId, persistActiveChatId]
  );

  const handleAddFiles = useCallback(
    (fileList: FileList | null, expectedKind: "image" | "document") => {
      if (!fileList || fileList.length === 0) return;
      setInputError(null);

      const maxFiles = health?.limits.maxAttachmentsPerMessage ?? 5;
      const maxImgBytes = (health?.limits.maxImageSizeMb ?? 10) * 1024 * 1024;
      const maxDocBytes = (health?.limits.maxDocSizeMb ?? 20) * 1024 * 1024;

      const incoming = Array.from(fileList);
      if (pendingFiles.length + incoming.length > maxFiles) {
        setInputError(`You can attach up to ${maxFiles} files per message.`);
        return;
      }

      const accepted: PendingFile[] = [];

      for (const file of incoming) {
        const ext = file.name.includes(".")
          ? `.${file.name.split(".").pop()?.toLowerCase()}`
          : "";
        const isImg = ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase());

        if (expectedKind === "image" && !isImg) {
          setInputError(
            `"${file.name}" is not a supported image (PNG, JPG, WEBP, GIF).`
          );
          return;
        }

        if (expectedKind === "document" && !isImg && !ALLOWED_DOC_EXTS.has(ext)) {
          setInputError(
            `"${file.name}" is not a supported file format (PDF, TXT, MD, CSV, JSON, HTML, DOCX, XLSX, PPTX).`
          );
          return;
        }

        const kind: "image" | "document" = isImg ? "image" : "document";
        const maxSize = kind === "image" ? maxImgBytes : maxDocBytes;
        if (file.size === 0) {
          setInputError(`"${file.name}" is empty.`);
          return;
        }
        if (file.size > maxSize) {
          const mb = Math.round(maxSize / (1024 * 1024));
          setInputError(`"${file.name}" exceeds the ${mb} MB size limit.`);
          return;
        }

        accepted.push({
          localId: crypto.randomUUID(),
          file,
          kind,
          previewUrl: kind === "image" ? URL.createObjectURL(file) : undefined,
        });
      }

      setPendingFiles((prev) => [...prev, ...accepted]);
    },
    [health, pendingFiles.length]
  );

  const handleRemoveFile = useCallback((localId: string) => {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.localId === localId);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.localId !== localId);
    });
  }, []);

  const executeSend = useCallback(
    async (overrideText?: string) => {
      if (submitLockRef.current) return;

      const textToSend = (overrideText ?? input).trim();
      const filesToSend = overrideText ? [] : [...pendingFiles];

      if (!textToSend && filesToSend.length === 0) return;

      submitLockRef.current = true;
      setIsBusy(true);
      setInputError(null);

      const tempUserId = `temp-user-${Date.now()}`;
      const tempAssistantId = `temp-assistant-${Date.now()}`;

      const optimisticUserMsg: ChatMessage = {
        id: tempUserId,
        conversationId: activeConversationId || "pending",
        role: "user",
        content: textToSend,
        createdAt: Date.now(),
        attachments: filesToSend.map((pf) => ({
          id: pf.localId,
          kind: pf.kind,
          name: pf.file.name,
          mimeType: pf.file.type,
          sizeBytes: pf.file.size,
          url: pf.previewUrl || "#",
        })),
      };

      const optimisticAssistantMsg: ChatMessage = {
        id: tempAssistantId,
        conversationId: activeConversationId || "pending",
        role: "assistant",
        content: "",
        createdAt: Date.now() + 1,
        attachments: [],
        isStreaming: true,
      };

      setMessages((prev) => [...prev, optimisticUserMsg, optimisticAssistantMsg]);
      if (!overrideText) {
        setInput("");
        setPendingFiles([]);
      }

      const controller = new AbortController();
      abortRef.current = controller;

      const lastInteractionId =
        [...messages]
          .reverse()
          .find((m) => m.role === "assistant" && m.interactionId)
          ?.interactionId || null;

      const compactHistory = messages
        .filter((m) => !m.isError && !m.isStreaming && m.content.trim())
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      try {
        await sendChatStream({
          conversationId: activeConversationId,
          message: textToSend,
          files: filesToSend.map((pf) => pf.file),
          previousInteractionId: lastInteractionId,
          history: compactHistory,
          signal: controller.signal,
          callbacks: {
            onMeta: ({ conversationId, userMessage }) => {
              setActiveConversationId(conversationId);
              persistActiveChatId(conversationId);

              const previewTitle =
                textToSend.replace(/\s+/g, " ").slice(0, 42) ||
                filesToSend[0]?.file.name ||
                "New Chat";

              setConversations((prev) => {
                if (prev.some((c) => c.id === conversationId)) return prev;
                const now = Date.now();
                return [
                  {
                    id: conversationId,
                    title: previewTitle,
                    titleGenerated: false,
                    messageCount: 1,
                    createdAt: now,
                    updatedAt: now,
                  },
                  ...prev,
                ];
              });

              // Replace temporary user message with server-persisted message & attachment URLs
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempUserId
                    ? userMessage
                    : m.id === tempAssistantId
                      ? { ...m, conversationId }
                      : m
                )
              );

              // Release blob previews once server URLs are active
              for (const pf of filesToSend) {
                if (pf.previewUrl) URL.revokeObjectURL(pf.previewUrl);
              }
            },
            onDelta: (deltaText) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId
                    ? { ...m, content: m.content + deltaText }
                    : m
                )
              );
            },
            onDone: ({ conversationId, title, assistantMessage }) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId ? assistantMessage : m
                )
              );

              setConversations((prev) => {
                const existing = prev.find((c) => c.id === conversationId);
                const now = Date.now();
                if (existing) {
                  return [
                    { ...existing, title, updatedAt: now },
                    ...prev.filter((c) => c.id !== conversationId),
                  ];
                }
                return [
                  {
                    id: conversationId,
                    title,
                    titleGenerated: true,
                    messageCount: 2,
                    createdAt: now,
                    updatedAt: now,
                  },
                  ...prev,
                ];
              });

              // Refresh smart AI-generated title asynchronously after stream closes
              setTimeout(() => {
                fetchConversations()
                  .then((list) => setConversations(list))
                  .catch(() => {});
              }, 3500);

              if (assistantMessage.pdfTitle && assistantMessage.content) {
                downloadMarkdownPdf({
                  title: assistantMessage.pdfTitle,
                  content: assistantMessage.content,
                  filename: assistantMessage.pdfTitle,
                }).catch(() => {});
              }
            },
            onError: (errMsg) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId
                    ? {
                        ...m,
                        content: errMsg,
                        isStreaming: false,
                        isError: true,
                      }
                    : m
                )
              );
            },
          },
        });
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempAssistantId
                ? {
                    ...m,
                    content: m.content || "Generation stopped.",
                    isStreaming: false,
                  }
                : m
            )
          );
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : "Failed to connect to GRAVITY server.";
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempAssistantId
                ? { ...m, content: msg, isStreaming: false, isError: true }
                : m
            )
          );
        }
      } finally {
        submitLockRef.current = false;
        setIsBusy(false);
        abortRef.current = null;
      }
    },
    [activeConversationId, input, messages, pendingFiles, persistActiveChatId]
  );

  const handleEditAndResend = useCallback(
    async (messageId: string, newContent: string) => {
      if (submitLockRef.current || !activeConversationId) return;
      const trimmed = newContent.trim();
      const targetIndex = messages.findIndex((m) => m.id === messageId);
      if (targetIndex === -1) return;
      const targetMsg = messages[targetIndex];
      if (targetMsg.role !== "user") return;
      if (!trimmed && targetMsg.attachments.length === 0) return;

      submitLockRef.current = true;
      setIsBusy(true);
      setInputError(null);

      const priorSlice = messages.slice(0, targetIndex);
      const lastInteractionId =
        [...priorSlice]
          .reverse()
          .find((m) => m.role === "assistant" && m.interactionId)
          ?.interactionId || null;

      const compactHistory = priorSlice
        .filter((m) => !m.isError && !m.isStreaming && m.content.trim())
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      const updatedUserMsg: ChatMessage = {
        ...targetMsg,
        content: trimmed,
      };
      const tempAssistantId = `temp-assistant-${Date.now()}`;
      const optimisticAssistantMsg: ChatMessage = {
        id: tempAssistantId,
        conversationId: activeConversationId,
        role: "assistant",
        content: "",
        createdAt: Date.now(),
        attachments: [],
        isStreaming: true,
      };

      setMessages([...priorSlice, updatedUserMsg, optimisticAssistantMsg]);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await sendChatStream({
          conversationId: activeConversationId,
          message: trimmed,
          files: [],
          editMessageId: messageId,
          previousInteractionId: lastInteractionId,
          history: compactHistory,
          signal: controller.signal,
          callbacks: {
            onMeta: ({ conversationId, userMessage }) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === messageId
                    ? userMessage
                    : m.id === tempAssistantId
                      ? { ...m, conversationId }
                      : m
                )
              );
            },
            onDelta: (deltaText) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId
                    ? { ...m, content: m.content + deltaText }
                    : m
                )
              );
            },
            onDone: ({ conversationId, title, assistantMessage }) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId ? assistantMessage : m
                )
              );
              setConversations((prev) => {
                const existing = prev.find((c) => c.id === conversationId);
                const now = Date.now();
                if (existing) {
                  return [
                    { ...existing, title, updatedAt: now },
                    ...prev.filter((c) => c.id !== conversationId),
                  ];
                }
                return prev;
              });

              if (assistantMessage.pdfTitle && assistantMessage.content) {
                downloadMarkdownPdf({
                  title: assistantMessage.pdfTitle,
                  content: assistantMessage.content,
                  filename: assistantMessage.pdfTitle,
                }).catch(() => {});
              }
            },
            onError: (errMsg) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === tempAssistantId
                    ? {
                        ...m,
                        content: errMsg,
                        isStreaming: false,
                        isError: true,
                      }
                    : m
                )
              );
            },
          },
        });
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempAssistantId
                ? {
                    ...m,
                    content: m.content || "Generation stopped.",
                    isStreaming: false,
                  }
                : m
            )
          );
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : "Failed to connect to GRAVITY server.";
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempAssistantId
                ? { ...m, content: msg, isStreaming: false, isError: true }
                : m
            )
          );
        }
      } finally {
        submitLockRef.current = false;
        setIsBusy(false);
        abortRef.current = null;
      }
    },
    [activeConversationId, messages]
  );

  const triggerNativeInstall = useCallback(async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstallModalOpen(false);
      }
    } finally {
      setInstallPrompt(null);
    }
  }, [installPrompt]);

  const handleInstallApp = useCallback(async () => {
    if (installPrompt) {
      await triggerNativeInstall();
      return;
    }
    setInstallModalOpen(true);
  }, [installPrompt, triggerNativeInstall]);

  const showNoticeBanner =
    health && !bannerDismissed && !health.apiKeyConfigured;

  return (
    <>
      <LoadingScreen visible={bootLoading} />

      <div className="app-shell">
        <Sidebar
          open={sidebarOpen}
          conversations={conversations}
          activeConversationId={activeConversationId}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onNewChat={handleNewChat}
          onSelectConversation={handleSelectConversation}
          onRenameConversation={handleRenameConversation}
          onDeleteConversation={handleDeleteConversation}
          onCloseMobile={() => setSidebarOpen(false)}
          canInstall={!isAppInstalled}
          onInstallApp={handleInstallApp}
        />

        <main className="main-workspace">
          <Navbar
            sidebarOpen={sidebarOpen}
            theme={theme}
            health={health}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onToggleTheme={handleToggleTheme}
            onNewChat={handleNewChat}
            showInstall={!isAppInstalled}
            onInstallApp={handleInstallApp}
          />

          {showNoticeBanner && health?.notice && (
            <div className="notice-banner warn neu-raised-sm" role="status">
              <span>{health.notice}</span>
              <button
                type="button"
                className="chat-action-mini"
                onClick={() => setBannerDismissed(true)}
                aria-label="Dismiss notice"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className="chat-scroll-area" ref={scrollContainerRef}>
            <div className="chat-container">
              {messages.length === 0 ? (
                <WelcomeScreen onSelectPrompt={(prompt) => executeSend(prompt)} />
              ) : (
                <MessageList
                  messages={messages}
                  scrollContainerRef={scrollContainerRef}
                  isBusy={isBusy}
                  onEditMessage={handleEditAndResend}
                />
              )}
            </div>
          </div>

          <ChatInputBar
            input={input}
            onChangeInput={setInput}
            pendingFiles={pendingFiles}
            onAddFiles={handleAddFiles}
            onRemoveFile={handleRemoveFile}
            onSend={() => executeSend()}
            onStop={() => abortRef.current?.abort()}
            isBusy={isBusy}
            errorMsg={inputError}
            onClearError={() => setInputError(null)}
          />
        </main>
      </div>

      <InstallModal
        open={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
        hasNativePrompt={Boolean(installPrompt)}
        onTriggerNativeInstall={triggerNativeInstall}
      />
    </>
  );
};

export default App;
