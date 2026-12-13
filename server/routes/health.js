import express from "express";
import { config } from "../config.js";
import { geminiService } from "../geminiService.js";

const router = express.Router();

router.get("/health", (_req, res) => {
  const modelStatus = geminiService.getStatus();
  res.json({
    ok: true,
    service: "GRAVITY",
    apiKeyConfigured: modelStatus.apiKeyConfigured,
    requestedModel: modelStatus.requestedModel,
    activeModel: modelStatus.activeModel,
    fallbackUsed: modelStatus.fallbackUsed,
    verified: modelStatus.verified,
    notice: modelStatus.notice,
    limits: {
      maxWords: config.maxWords,
      maxImageSizeMb: Math.round(config.maxImageSizeBytes / (1024 * 1024)),
      maxDocSizeMb: Math.round(config.maxDocSizeBytes / (1024 * 1024)),
      maxAttachmentsPerMessage: config.maxAttachmentsPerMessage,
    },
  });
});

export default router;
