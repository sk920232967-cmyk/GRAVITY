import fs from "node:fs";
import express from "express";
import {
  listConversations,
  createConversation,
  getConversationOwned,
  getMessagesWithAttachments,
  renameConversation,
  deleteConversation,
  getAttachmentOwned,
} from "../db.js";
import { isValidUuid } from "../security.js";

const router = express.Router();

router.get("/conversations", (req, res) => {
  const conversations = listConversations(req.ownerId);
  res.json({ conversations });
});

router.post("/conversations", (req, res) => {
  const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const title = rawTitle ? rawTitle.slice(0, 100) : "New Chat";
  const conversation = createConversation({
    ownerId: req.ownerId,
    title,
  });
  res.status(201).json({ conversation });
});

router.get("/conversations/:id", (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid conversation ID." });
  }
  const conversation = getConversationOwned(id, req.ownerId);
  if (!conversation) {
    return res.status(404).json({ error: "Conversation not found." });
  }
  const messages = getMessagesWithAttachments(id).map(
    ({ _internalAttachments: _internal, ...pub }) => pub
  );
  res.json({ conversation, messages });
});

router.patch("/conversations/:id", (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid conversation ID." });
  }
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  if (!title) {
    return res.status(400).json({ error: "Conversation title cannot be empty." });
  }
  const updated = renameConversation(id, req.ownerId, title);
  if (!updated) {
    return res.status(404).json({ error: "Conversation not found." });
  }
  res.json({ conversation: updated });
});

router.delete("/conversations/:id", (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid conversation ID." });
  }
  const deleted = deleteConversation(id, req.ownerId);
  if (!deleted) {
    return res.status(404).json({ error: "Conversation not found." });
  }
  res.json({ ok: true, id });
});

router.get("/attachments/:id", (req, res) => {
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: "Invalid attachment ID." });
  }
  const att = getAttachmentOwned(id, req.ownerId);
  if (!att || !att.storage_path || !fs.existsSync(att.storage_path)) {
    return res.status(404).json({ error: "Attachment not found." });
  }

  const safeInlineTypes = new Set([
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
    "application/pdf",
  ]);
  const isSafeInline = safeInlineTypes.has(att.mime_type);
  const servedMime =
    att.mime_type === "text/html"
      ? "text/plain; charset=utf-8"
      : att.mime_type;
  const disposition = isSafeInline ? "inline" : "attachment";
  const safeName = att.original_name.replace(/["\r\n\\]/g, "");

  res.setHeader("Content-Type", servedMime);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader(
    "Content-Disposition",
    `${disposition}; filename="${safeName}"`
  );
  res.setHeader("Cache-Control", "private, max-age=86400");
  fs.createReadStream(att.storage_path).pipe(res);
});

export default router;
