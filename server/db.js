import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

let dbInstance = null;

export function getDb() {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const db = new DatabaseSync(config.dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'New Chat',
      title_generated INTEGER NOT NULL DEFAULT 0,
      last_interaction_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated
      ON conversations (owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      interaction_id TEXT,
      model_used TEXT,
      pdf_title TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv_created
      ON messages (conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('image', 'document')),
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      storage_path TEXT NOT NULL,
      gemini_file_uri TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_attachments_msg
      ON attachments (message_id);
  `);

  const msgCols = db.prepare(`PRAGMA table_info(messages)`).all();
  if (!msgCols.some((c) => c.name === "pdf_title")) {
    db.exec(`ALTER TABLE messages ADD COLUMN pdf_title TEXT`);
  }

  dbInstance = db;
  return db;
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function listConversations(ownerId) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT c.id, c.title, c.title_generated, c.created_at, c.updated_at,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
       FROM conversations c
       WHERE c.owner_id = ?
       ORDER BY c.updated_at DESC`
    )
    .all(ownerId);

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    titleGenerated: Boolean(r.title_generated),
    messageCount: r.message_count,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getConversationOwned(conversationId, ownerId) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, owner_id, title, title_generated, last_interaction_id, created_at, updated_at
       FROM conversations
       WHERE id = ? AND owner_id = ?`
    )
    .get(conversationId, ownerId);

  if (!row) return null;
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    titleGenerated: Boolean(row.title_generated),
    lastInteractionId: row.last_interaction_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getConversationOwner(conversationId) {
  const db = getDb();
  const row = db
    .prepare(`SELECT owner_id FROM conversations WHERE id = ?`)
    .get(conversationId);
  return row ? row.owner_id : null;
}

export function createConversation({ id, ownerId, title = "New Chat" }) {
  const db = getDb();
  const convId = id || crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO conversations (id, owner_id, title, title_generated, last_interaction_id, created_at, updated_at)
     VALUES (?, ?, ?, 0, NULL, ?, ?)`
  ).run(convId, ownerId, title.slice(0, 100), now, now);

  return {
    id: convId,
    title: title.slice(0, 100),
    titleGenerated: false,
    lastInteractionId: null,
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function renameConversation(conversationId, ownerId, title) {
  const db = getDb();
  const cleanTitle = String(title || "").trim().slice(0, 100);
  if (!cleanTitle) return null;
  const now = Date.now();
  const res = db
    .prepare(
      `UPDATE conversations
       SET title = ?, title_generated = 1, updated_at = ?
       WHERE id = ? AND owner_id = ?`
    )
    .run(cleanTitle, now, conversationId, ownerId);

  if (res.changes === 0) return null;
  return getConversationOwned(conversationId, ownerId);
}

export function setConversationAutoTitle(conversationId, ownerId, title) {
  const db = getDb();
  const cleanTitle = String(title || "").trim().slice(0, 100);
  if (!cleanTitle) return;
  db.prepare(
    `UPDATE conversations
     SET title = ?, title_generated = 1
     WHERE id = ? AND owner_id = ? AND title_generated = 0`
  ).run(cleanTitle, conversationId, ownerId);
}

export function updateConversationInteraction(
  conversationId,
  ownerId,
  interactionId
) {
  const db = getDb();
  const now = Date.now();
  db.prepare(
    `UPDATE conversations
     SET last_interaction_id = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).run(interactionId || null, now, conversationId, ownerId);
}

export function deleteConversation(conversationId, ownerId) {
  const db = getDb();
  const conv = getConversationOwned(conversationId, ownerId);
  if (!conv) return false;

  const attachmentRows = db
    .prepare(
      `SELECT storage_path FROM attachments WHERE conversation_id = ?`
    )
    .all(conversationId);

  const res = db
    .prepare(`DELETE FROM conversations WHERE id = ? AND owner_id = ?`)
    .run(conversationId, ownerId);

  if (res.changes > 0) {
    for (const att of attachmentRows) {
      if (att.storage_path) {
        try {
          fs.unlinkSync(att.storage_path);
        } catch {
          // Ignore missing files
        }
      }
    }
    return true;
  }
  return false;
}

export function addMessage({
  id,
  conversationId,
  role,
  content,
  interactionId = null,
  modelUsed = null,
  pdfTitle = null,
}) {
  const db = getDb();
  const msgId = id || crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, interaction_id, model_used, pdf_title, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(msgId, conversationId, role, content, interactionId, modelUsed, pdfTitle, now);

  db.prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`).run(
    now,
    conversationId
  );

  return {
    id: msgId,
    conversationId,
    role,
    content,
    interactionId,
    modelUsed,
    pdfTitle,
    createdAt: now,
    attachments: [],
  };
}

export function prepareEditedUserMessage({
  conversationId,
  ownerId,
  messageId,
  newContent,
}) {
  const db = getDb();
  const conv = getConversationOwned(conversationId, ownerId);
  if (!conv) return null;

  const target = db
    .prepare(
      `SELECT rowid, id, conversation_id, role, content, created_at
       FROM messages
       WHERE id = ? AND conversation_id = ?`
    )
    .get(messageId, conversationId);

  if (!target || target.role !== "user") {
    return null;
  }

  const laterMessages = db
    .prepare(
      `SELECT id FROM messages
       WHERE conversation_id = ?
         AND (created_at > ? OR (created_at = ? AND rowid > ?))`
    )
    .all(conversationId, target.created_at, target.created_at, target.rowid);

  if (laterMessages.length > 0) {
    const placeholders = laterMessages.map(() => "?").join(", ");
    const laterIds = laterMessages.map((m) => m.id);
    const attRows = db
      .prepare(
        `SELECT storage_path FROM attachments WHERE message_id IN (${placeholders})`
      )
      .all(...laterIds);

    db.prepare(`DELETE FROM messages WHERE id IN (${placeholders})`).run(
      ...laterIds
    );

    for (const att of attRows) {
      if (att.storage_path) {
        try {
          fs.unlinkSync(att.storage_path);
        } catch {
          // Ignore missing files
        }
      }
    }
  }

  const now = Date.now();
  db.prepare(`UPDATE messages SET content = ? WHERE id = ?`).run(
    newContent,
    target.id
  );

  const prevAssistant = db
    .prepare(
      `SELECT interaction_id FROM messages
       WHERE conversation_id = ?
         AND role = 'assistant'
         AND interaction_id IS NOT NULL
         AND (created_at < ? OR (created_at = ? AND rowid < ?))
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`
    )
    .get(conversationId, target.created_at, target.created_at, target.rowid);

  const rewoundInteractionId = prevAssistant?.interaction_id || null;
  db.prepare(
    `UPDATE conversations
     SET last_interaction_id = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).run(rewoundInteractionId, now, conversationId, ownerId);

  const allMessages = getMessagesWithAttachments(conversationId);
  const targetIdx = allMessages.findIndex((m) => m.id === target.id);
  const priorMessages = targetIdx > 0 ? allMessages.slice(0, targetIdx) : [];
  const updatedRow = allMessages[targetIdx];

  return {
    userMessage: {
      id: updatedRow.id,
      conversationId: updatedRow.conversationId,
      role: updatedRow.role,
      content: updatedRow.content,
      interactionId: updatedRow.interactionId,
      modelUsed: updatedRow.modelUsed,
      createdAt: updatedRow.createdAt,
      attachments: updatedRow.attachments,
    },
    internalAttachments: updatedRow._internalAttachments || [],
    priorMessages,
    lastInteractionId: rewoundInteractionId,
  };
}

export function addAttachment({
  id,
  conversationId,
  messageId,
  kind,
  originalName,
  mimeType,
  sizeBytes,
  storagePath,
  geminiFileUri = null,
}) {
  const db = getDb();
  const attId = id || crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO attachments (id, conversation_id, message_id, kind, original_name, mime_type, size_bytes, storage_path, gemini_file_uri, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    attId,
    conversationId,
    messageId,
    kind,
    originalName,
    mimeType,
    sizeBytes,
    storagePath,
    geminiFileUri,
    now
  );

  return {
    id: attId,
    kind,
    name: originalName,
    mimeType,
    sizeBytes,
    url: `/api/attachments/${attId}`,
  };
}

export function getMessagesWithAttachments(conversationId) {
  const db = getDb();
  const messages = db
    .prepare(
      `SELECT id, conversation_id, role, content, interaction_id, model_used, pdf_title, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC`
    )
    .all(conversationId);

  const attachments = db
    .prepare(
      `SELECT id, message_id, kind, original_name, mime_type, size_bytes, storage_path, gemini_file_uri
       FROM attachments
       WHERE conversation_id = ?
       ORDER BY created_at ASC`
    )
    .all(conversationId);

  const byMsg = new Map();
  for (const att of attachments) {
    const arr = byMsg.get(att.message_id) || [];
    arr.push({
      id: att.id,
      kind: att.kind,
      name: att.original_name,
      mimeType: att.mime_type,
      sizeBytes: att.size_bytes,
      storagePath: att.storage_path,
      geminiFileUri: att.gemini_file_uri,
      url: `/api/attachments/${att.id}`,
    });
    byMsg.set(att.message_id, arr);
  }

  return messages.map((m) => ({
    id: m.id,
    conversationId: m.conversation_id,
    role: m.role,
    content: m.content,
    interactionId: m.interaction_id,
    modelUsed: m.model_used,
    pdfTitle: m.pdf_title || null,
    createdAt: m.created_at,
    attachments: (byMsg.get(m.id) || []).map(
      ({ storagePath: _sp, geminiFileUri: _u, ...publicAtt }) => publicAtt
    ),
    _internalAttachments: byMsg.get(m.id) || [],
  }));
}

export function getAttachmentOwned(attachmentId, ownerId) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT a.id, a.kind, a.original_name, a.mime_type, a.size_bytes, a.storage_path
       FROM attachments a
       JOIN conversations c ON c.id = a.conversation_id
       WHERE a.id = ? AND c.owner_id = ?`
    )
    .get(attachmentId, ownerId);

  return row || null;
}
