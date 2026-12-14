export type ThemeMode = "dark" | "light";

export interface AttachmentItem {
  id: string;
  kind: "image" | "document";
  name: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  interactionId?: string | null;
  modelUsed?: string | null;
  pdfTitle?: string | null;
  createdAt: number;
  attachments: AttachmentItem[];
  isStreaming?: boolean;
  isError?: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  titleGenerated: boolean;
  messageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface PendingFile {
  localId: string;
  file: File;
  kind: "image" | "document";
  previewUrl?: string;
}

export interface HealthInfo {
  ok: boolean;
  service: string;
  apiKeyConfigured: boolean;
  requestedModel: string;
  activeModel: string;
  fallbackUsed: boolean;
  verified: boolean;
  notice: string | null;
  limits: {
    maxWords: number;
    maxImageSizeMb: number;
    maxDocSizeMb: number;
    maxAttachmentsPerMessage: number;
  };
}
