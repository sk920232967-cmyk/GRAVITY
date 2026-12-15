import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { config } from "../config.js";
import {
  addAttachment,
  addMessage,
  createConversation,
  getConversationOwned,
  getConversationOwner,
  getMessagesWithAttachments,
  prepareEditedUserMessage,
  setConversationAutoTitle,
  updateConversationInteraction,
} from "../db.js";
import {
  countWords,
  isValidUuid,
  sanitizeErrorForClient,
  validateUploadedFile,
} from "../security.js";
import { geminiService } from "../geminiService.js";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: config.maxAttachmentsPerMessage,
    fileSize: config.maxDocSizeBytes,
  },
});

const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ownerId || req.ip,
  message: {
    error: "Too many messages sent in a short time. Please wait a moment and try again.",
  },
});

function handleUploadMiddleware(req, res, next) {
  upload.array("files", config.maxAttachmentsPerMessage)(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({
          error: `File exceeds the ${Math.round(config.maxDocSizeBytes / (1024 * 1024))} MB upload limit.`,
        });
      }
      if (err.code === "LIMIT_FILE_COUNT") {
        return res.status(400).json({
          error: `Maximum ${config.maxAttachmentsPerMessage} files can be attached per message.`,
        });
      }
      return res.status(400).json({ error: "Invalid file upload." });
    }
    return res.status(400).json({ error: "Failed to process uploaded files." });
  });
}

function writeSseEvent(res, eventName, payload) {
  if (res.writableEnded) return;
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
}

function hasPdfCreationIntent(messageText, attachments = []) {
  const text = String(messageText || "").trim();
  if (!/\bpdf\b/i.test(text)) return false;
  const hasUploadedPdf = attachments.some(
    (a) => a.mimeType === "application/pdf"
  );
  const createAction =
    /(bana|banao|banaye|banado|bna|create|make|generate|export|prepare|write|draft|convert|save|download|ready|chahiye|de do)/i.test(
      text
    );
  if (hasUploadedPdf) {
    return /(create|make|generate|export|convert|save|new pdf|naya pdf)/i.test(
      text
    );
  }
  return createAction;
}

function derivePdfTitle(cleanText, fallbackPrompt) {
  const headingMatch = String(cleanText || "").match(/^#{1,2}\s+(.+)$/m);
  if (headingMatch) {
    return headingMatch[1].replace(/[*`]/g, "").trim().slice(0, 80);
  }
  const cleaned = String(fallbackPrompt || "GRAVITY Document")
    .replace(/\b(pdf|bana\s*do|banao|create|make|generate|export|ka|ki|ke|of|for|a|an|please|me)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "GRAVITY Document").slice(0, 80);
}

router.post("/chat", chatLimiter, handleUploadMiddleware, async (req, res) => {
  const rawConvId =
    typeof req.body?.conversationId === "string"
      ? req.body.conversationId.trim()
      : "";
  const editMessageId =
    typeof req.body?.editMessageId === "string"
      ? req.body.editMessageId.trim()
      : "";
  const messageText =
    typeof req.body?.message === "string" ? req.body.message.trim() : "";
  const files = Array.isArray(req.files) ? req.files : [];

  if (editMessageId && !isValidUuid(editMessageId)) {
    return res.status(400).json({ error: "Invalid message ID." });
  }

  if (!messageText && files.length === 0 && !editMessageId) {
    return res.status(400).json({
      error: "Please enter a message or attach a file/image.",
    });
  }

  const words = countWords(messageText);
  if (words > config.maxWords) {
    return res.status(400).json({
      error: `Message exceeds the ${config.maxWords}-word limit (${words} words provided).`,
    });
  }

  // Validate all uploaded files before persisting anything
  const validatedFiles = [];
  for (const file of files) {
    const check = validateUploadedFile(file);
    if (!check.ok) {
      return res.status(400).json({ error: check.error });
    }
    validatedFiles.push({ ...check, buffer: file.buffer });
  }

  // Verify or create owned conversation
  let conversation;
  let fallbackClientHistory = [];
  const clientPrevInteractionId =
    typeof req.body?.previousInteractionId === "string"
      ? req.body.previousInteractionId.trim().slice(0, 200)
      : "";

  if (typeof req.body?.history === "string" && req.body.history.length <= 32768) {
    try {
      const parsed = JSON.parse(req.body.history);
      if (Array.isArray(parsed)) {
        fallbackClientHistory = parsed
          .filter(
            (m) =>
              m &&
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string" &&
              m.content.trim().length > 0
          )
          .slice(-10)
          .map((m) => ({
            role: m.role,
            content: m.content.slice(0, 8000),
            _internalAttachments: [],
          }));
      }
    } catch {
      // Ignore malformed optional history
    }
  }

  if (rawConvId) {
    if (!isValidUuid(rawConvId)) {
      return res.status(400).json({ error: "Invalid conversation ID." });
    }
    conversation = getConversationOwned(rawConvId, req.ownerId);
    if (!conversation) {
      const existingOwner = getConversationOwner(rawConvId);
      // Strict access check: never allow accessing another owner's conversation
      if (existingOwner && existingOwner !== req.ownerId) {
        return res.status(404).json({ error: "Conversation not found." });
      }
      // On ephemeral serverless (Vercel /tmp), allow recreating the session's conversation cleanly
      if (process.env.VERCEL) {
        conversation = createConversation({
          id: rawConvId,
          ownerId: req.ownerId,
        });
        if (clientPrevInteractionId) {
          conversation.lastInteractionId = clientPrevInteractionId;
        }
      } else {
        return res.status(404).json({ error: "Conversation not found." });
      }
    }
  } else {
    conversation = createConversation({ ownerId: req.ownerId });
  }

  // Load history or prepare edited message
  let priorMessages = [];
  let userMessage;
  let storedAttachments = [];
  let internalAttachments = [];

  if (editMessageId) {
    if (!rawConvId) {
      return res.status(400).json({ error: "Conversation ID is required when editing." });
    }
    const edited = prepareEditedUserMessage({
      conversationId: rawConvId,
      ownerId: req.ownerId,
      messageId: editMessageId,
      newContent: messageText,
    });
    if (edited) {
      if (!messageText && edited.userMessage.attachments.length === 0) {
        return res.status(400).json({ error: "Edited message cannot be empty." });
      }
      userMessage = edited.userMessage;
      storedAttachments = edited.userMessage.attachments;
      internalAttachments = edited.internalAttachments;
      priorMessages = edited.priorMessages;
      conversation.lastInteractionId = edited.lastInteractionId;
    } else if (process.env.VERCEL) {
      if (!messageText) {
        return res.status(400).json({ error: "Edited message cannot be empty." });
      }
      priorMessages = fallbackClientHistory;
      userMessage = addMessage({
        conversationId: conversation.id,
        role: "user",
        content: messageText,
      });
      conversation.lastInteractionId = clientPrevInteractionId || null;
    } else {
      return res.status(404).json({ error: "Message not found or cannot be edited." });
    }
  } else {
    const dbHistory = getMessagesWithAttachments(conversation.id);
    priorMessages = dbHistory.length > 0 ? dbHistory : fallbackClientHistory;

    userMessage = addMessage({
      conversationId: conversation.id,
      role: "user",
      content: messageText,
    });

    const convUploadDir = path.join(config.uploadDir, conversation.id);
    fs.mkdirSync(convUploadDir, { recursive: true });

    // Only process attachments if files were actually uploaded
    if (validatedFiles.length > 0) {
      for (const vf of validatedFiles) {
        const attId = crypto.randomUUID();
        const ext = path.extname(vf.safeName) || "";
        const diskPath = path.join(convUploadDir, `${attId}${ext}`);
        fs.writeFileSync(diskPath, vf.buffer);

        const publicAtt = addAttachment({
          id: attId,
          conversationId: conversation.id,
          messageId: userMessage.id,
          kind: vf.kind,
          originalName: vf.safeName,
          mimeType: vf.mimeType,
          sizeBytes: vf.sizeBytes,
          storagePath: diskPath,
        });

        storedAttachments.push(publicAtt);
        internalAttachments.push({
          ...publicAtt,
          originalName: vf.safeName,
          storagePath: diskPath,
        });
      }
    }

    userMessage.attachments = storedAttachments;
  }

  // Begin SSE response
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const abortController = new AbortController();
  const timeoutHandle = setTimeout(() => {
    abortController.abort(new Error("timeout"));
  }, config.geminiTimeoutMs);

  const keepaliveHandle = setInterval(() => {
    if (!res.writableEnded) {
      res.write(": keepalive\n\n");
    }
  }, 3500);

  let clientClosed = false;
  res.on("close", () => {
    if (!res.writableEnded) {
      clientClosed = true;
      abortController.abort(new Error("client_disconnected"));
    }
  });

  writeSseEvent(res, "meta", {
    conversationId: conversation.id,
    userMessage,
    model: geminiService.getStatus().activeModel,
  });

  try {
    let rawStreamedText = "";
    let cleanStreamedText = "";
    let prefixBuffer = "";
    let headerResolved = false;
    let detectedPdfTitle = null;

    const emitCleanDelta = (chunk) => {
      if (!chunk) return;
      cleanStreamedText += chunk;
      writeSseEvent(res, "delta", { text: chunk });
    };

    const result = await geminiService.streamChat({
      prompt: messageText,
      attachments: internalAttachments,
      previousInteractionId: conversation.lastInteractionId,
      historyMessages: priorMessages,
      signal: abortController.signal,
      onDelta: (chunk) => {
        rawStreamedText += chunk;
        if (headerResolved) {
          emitCleanDelta(chunk);
          return;
        }
        prefixBuffer += chunk;
        const trimmedStart = prefixBuffer.trimStart();
        if (!trimmedStart) return;

        if (!trimmedStart.startsWith("[")) {
          headerResolved = true;
          emitCleanDelta(prefixBuffer);
          prefixBuffer = "";
          return;
        }

        const tagMatch = prefixBuffer.match(
          /^\s*\[\[GRAVITY_PDF:\s*([^\]]+?)\s*\]\]\s*(?:\r?\n)?/
        );
        if (tagMatch) {
          detectedPdfTitle = tagMatch[1].trim().slice(0, 100);
          headerResolved = true;
          const rest = prefixBuffer.slice(tagMatch[0].length);
          prefixBuffer = "";
          if (rest) emitCleanDelta(rest);
          return;
        }

        if (prefixBuffer.length > 180 || prefixBuffer.includes("\n\n")) {
          headerResolved = true;
          emitCleanDelta(prefixBuffer);
          prefixBuffer = "";
        }
      },
    });

    if (!headerResolved && prefixBuffer) {
      const tagMatch = prefixBuffer.match(
        /^\s*\[\[GRAVITY_PDF:\s*([^\]]+?)\s*\]\]\s*(?:\r?\n)?/
      );
      if (tagMatch) {
        detectedPdfTitle = tagMatch[1].trim().slice(0, 100);
        const rest = prefixBuffer.slice(tagMatch[0].length);
        if (rest) emitCleanDelta(rest);
      } else {
        emitCleanDelta(prefixBuffer);
      }
      prefixBuffer = "";
      headerResolved = true;
    }

    let finalText = cleanStreamedText || "";
    if ((result.wasReplaced || !finalText) && result.text) {
      const tagMatch = result.text.match(
        /^\s*\[\[GRAVITY_PDF:\s*([^\]]+?)\s*\]\]\s*(?:\r?\n)?/
      );
      if (tagMatch) {
        detectedPdfTitle = tagMatch[1].trim().slice(0, 100);
        finalText = result.text.slice(tagMatch[0].length).trimStart();
      } else {
        finalText = result.text;
      }
    } else {
      finalText = finalText.trimStart();
    }

    const pdfTitle =
      detectedPdfTitle ||
      (hasPdfCreationIntent(messageText, internalAttachments)
        ? derivePdfTitle(finalText, messageText)
        : null);

    const assistantMessage = addMessage({
      conversationId: conversation.id,
      role: "assistant",
      content: finalText,
      interactionId: result.interactionId,
      modelUsed: result.modelUsed,
      pdfTitle,
    });

    if (result.interactionId) {
      updateConversationInteraction(
        conversation.id,
        req.ownerId,
        result.interactionId
      );
    }

    let updatedTitle = conversation.title;
    if (!conversation.titleGenerated) {
      const cleaned = messageText.replace(/\s+/g, " ").trim();
      if (cleaned) {
        const wordsPreview = cleaned.split(" ").slice(0, 6).join(" ");
        updatedTitle =
          wordsPreview.length > 48
            ? `${wordsPreview.slice(0, 45)}...`
            : wordsPreview;
      } else if (internalAttachments.length > 0) {
        updatedTitle = `File: ${internalAttachments[0].originalName}`.slice(0, 48);
      }
    }

    writeSseEvent(res, "done", {
      conversationId: conversation.id,
      title: updatedTitle,
      assistantMessage,
      modelUsed: result.modelUsed,
    });

    if (!conversation.titleGenerated) {
      const attachmentNames = internalAttachments.map((a) => a.originalName);
      geminiService
        .generateChatTitle(messageText, finalText, attachmentNames)
        .then((smartTitle) => {
          if (smartTitle) {
            setConversationAutoTitle(conversation.id, req.ownerId, smartTitle);
          }
        })
        .catch(() => {});
    }
  } catch (err) {
    if (!clientClosed) {
      const safeErr = sanitizeErrorForClient(err);
      writeSseEvent(res, "error", {
        code: safeErr.code,
        error: safeErr.message,
        status: safeErr.status,
      });
    }
  } finally {
    clearInterval(keepaliveHandle);
    clearTimeout(timeoutHandle);
    if (!res.writableEnded) {
      res.end();
    }
  }
});

export default router;
