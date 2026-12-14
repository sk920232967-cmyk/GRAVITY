import type {
  ChatMessage,
  ConversationSummary,
  HealthInfo,
} from "../types";

async function parseJsonSafe<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { error?: string }).error ||
      `Request failed with status ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch("/api/health", { credentials: "include" });
  return parseJsonSafe<HealthInfo>(res);
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const res = await fetch("/api/conversations", { credentials: "include" });
  const data = await parseJsonSafe<{ conversations: ConversationSummary[] }>(res);
  return data.conversations;
}

export async function createNewConversation(
  title = "New Chat"
): Promise<ConversationSummary> {
  const res = await fetch("/api/conversations", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  const data = await parseJsonSafe<{ conversation: ConversationSummary }>(res);
  return data.conversation;
}

export async function fetchConversationDetail(id: string): Promise<{
  conversation: ConversationSummary;
  messages: ChatMessage[];
}> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    credentials: "include",
  });
  return parseJsonSafe<{
    conversation: ConversationSummary;
    messages: ChatMessage[];
  }>(res);
}

export async function renameConversationApi(
  id: string,
  title: string
): Promise<ConversationSummary> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  const data = await parseJsonSafe<{ conversation: ConversationSummary }>(res);
  return data.conversation;
}

export async function deleteConversationApi(id: string): Promise<void> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  await parseJsonSafe<{ ok: boolean }>(res);
}

export async function generatePdfDraftApi(
  prompt: string,
  signal?: AbortSignal
): Promise<{ title: string; content: string }> {
  const res = await fetch("/api/pdf-draft", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt }),
    signal,
  });
  return parseJsonSafe<{ title: string; content: string }>(res);
}

export interface StreamCallbacks {
  onMeta: (payload: {
    conversationId: string;
    userMessage: ChatMessage;
    model: string;
  }) => void;
  onDelta: (text: string) => void;
  onDone: (payload: {
    conversationId: string;
    title: string;
    assistantMessage: ChatMessage;
    modelUsed: string;
  }) => void;
  onError: (message: string) => void;
}

export async function sendChatStream(options: {
  conversationId: string | null;
  message: string;
  files: File[];
  editMessageId?: string | null;
  previousInteractionId?: string | null;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  signal?: AbortSignal;
  callbacks: StreamCallbacks;
}): Promise<void> {
  const form = new FormData();
  if (options.conversationId) {
    form.append("conversationId", options.conversationId);
  }
  if (options.editMessageId) {
    form.append("editMessageId", options.editMessageId);
  }
  if (options.previousInteractionId) {
    form.append("previousInteractionId", options.previousInteractionId);
  }
  if (options.history && options.history.length > 0) {
    form.append("history", JSON.stringify(options.history.slice(-10)));
  }
  form.append("message", options.message);
  for (const file of options.files) {
    form.append("files", file);
  }

  const res = await fetch("/api/chat", {
    method: "POST",
    credentials: "include",
    body: form,
    signal: options.signal,
  });

  if (!res.ok || !res.body) {
    const errPayload = await res.json().catch(() => ({}));
    throw new Error(
      (errPayload as { error?: string }).error ||
        `Request failed with status ${res.status}`
    );
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawJson = dataLines.join("\n");
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === "meta") {
      options.callbacks.onMeta(
        parsed as unknown as Parameters<StreamCallbacks["onMeta"]>[0]
      );
    } else if (eventName === "delta") {
      options.callbacks.onDelta(String(parsed.text || ""));
    } else if (eventName === "done") {
      options.callbacks.onDone(
        parsed as unknown as Parameters<StreamCallbacks["onDone"]>[0]
      );
    } else if (eventName === "error") {
      options.callbacks.onError(
        String(parsed.error || "An error occurred while generating a response.")
      );
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || "";
    for (const part of parts) {
      if (part.trim()) processBlock(part);
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }
}
