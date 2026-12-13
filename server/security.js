import crypto from "node:crypto";
import path from "node:path";
import { config } from "./config.js";

const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const SESSION_COOKIE_NAME = "gravity_sid";

export function isValidUuid(value) {
  return typeof value === "string" && UUID_V4_RE.test(value);
}

export function countWords(text) {
  if (typeof text !== "string") return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function signOwnerToken(ownerId) {
  const hmac = crypto
    .createHmac("sha256", config.sessionSecret)
    .update(ownerId)
    .digest("hex");
  return `${ownerId}.${hmac}`;
}

export function verifyOwnerToken(token) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [ownerId, sig] = parts;
  if (!isValidUuid(ownerId) || !/^[0-9a-f]{64}$/i.test(sig)) {
    return null;
  }
  const expected = crypto
    .createHmac("sha256", config.sessionSecret)
    .update(ownerId)
    .digest("hex");
  const sigBuf = Buffer.from(sig, "hex");
  const expectedBuf = Buffer.from(expected, "hex");
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  return ownerId;
}

export function attachOwnerSession(req, res, next) {
  const rawCookie = req.cookies?.[SESSION_COOKIE_NAME];
  let ownerId = verifyOwnerToken(rawCookie);

  if (!ownerId) {
    ownerId = crypto.randomUUID();
    const signed = signOwnerToken(ownerId);
    res.cookie(SESSION_COOKIE_NAME, signed, {
      httpOnly: true,
      sameSite: "lax",
      secure: config.isProd && req.secure,
      maxAge: 90 * 24 * 60 * 60 * 1000,
      path: "/",
    });
  }

  req.ownerId = ownerId;
  next();
}

export function sanitizeFilename(name) {
  const base = path.basename(String(name || "file"));
  const cleaned = base.replace(/[^\w.\- ()]/g, "_").replace(/_{2,}/g, "_");
  return cleaned.slice(0, 120) || "attachment";
}

const IMAGE_MIME_MAP = new Map([
  ["image/png", [".png"]],
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/webp", [".webp"]],
  ["image/gif", [".gif"]],
]);

const DOC_MIME_MAP = new Map([
  ["application/pdf", [".pdf"]],
  ["text/plain", [".txt", ".log", ".env"]],
  ["text/markdown", [".md", ".markdown"]],
  ["text/csv", [".csv"]],
  ["application/json", [".json"]],
  ["text/html", [".html", ".htm"]],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    [".docx"],
  ],
  [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    [".xlsx"],
  ],
  [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    [".pptx"],
  ],
]);

const EXT_TO_MIME = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".pdf", "application/pdf"],
  [".txt", "text/plain"],
  [".log", "text/plain"],
  [".md", "text/markdown"],
  [".markdown", "text/markdown"],
  [".csv", "text/csv"],
  [".json", "application/json"],
  [".html", "text/html"],
  [".htm", "text/html"],
  [
    ".docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  [
    ".xlsx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
  [
    ".pptx",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
]);

function checkMagicBytes(buffer, mime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;

  switch (mime) {
    case "image/png":
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case "image/jpeg":
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    case "image/webp":
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
      );
    case "image/gif": {
      if (buffer.length < 6) return false;
      const head = buffer.subarray(0, 6).toString("ascii");
      return head === "GIF87a" || head === "GIF89a";
    }
    case "application/pdf":
      return (
        buffer.length >= 5 &&
        buffer.subarray(0, 5).toString("ascii") === "%PDF-"
      );
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        buffer[2] === 0x03 &&
        buffer[3] === 0x04
      );
    case "text/plain":
    case "text/markdown":
    case "text/csv":
    case "application/json":
    case "text/html": {
      // Reject binary files containing NUL bytes
      const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
      return !sample.includes(0x00);
    }
    default:
      return false;
  }
}

export function validateUploadedFile(file) {
  if (!file || !file.buffer) {
    return { ok: false, error: "Uploaded file is empty or invalid." };
  }

  const ext = path.extname(file.originalname || "").toLowerCase();
  let mime = (file.mimetype || "").toLowerCase().split(";")[0].trim();

  // Browsers sometimes report application/octet-stream or text/plain for .md/.csv/.json
  if (
    !mime ||
    mime === "application/octet-stream" ||
    (mime === "text/plain" && EXT_TO_MIME.has(ext))
  ) {
    const inferred = EXT_TO_MIME.get(ext);
    if (inferred) mime = inferred;
  }

  const isImage = IMAGE_MIME_MAP.has(mime);
  const isDoc = DOC_MIME_MAP.has(mime);

  if (!isImage && !isDoc) {
    return {
      ok: false,
      error: `Unsupported file format (${ext || mime || "unknown"}). Allowed: PNG, JPG, WEBP, GIF, PDF, TXT, MD, CSV, JSON, HTML, DOCX, XLSX, PPTX.`,
    };
  }

  const allowedExts = isImage
    ? IMAGE_MIME_MAP.get(mime)
    : DOC_MIME_MAP.get(mime);
  if (ext && allowedExts && !allowedExts.includes(ext)) {
    return {
      ok: false,
      error: `File extension ${ext} does not match file type ${mime}.`,
    };
  }

  const maxBytes = isImage ? config.maxImageSizeBytes : config.maxDocSizeBytes;
  if (file.size > maxBytes || file.buffer.length > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    return {
      ok: false,
      error: `File "${sanitizeFilename(file.originalname)}" exceeds the ${maxMb} MB limit.`,
    };
  }

  if (file.buffer.length === 0) {
    return { ok: false, error: "Cannot upload an empty file." };
  }

  if (!checkMagicBytes(file.buffer, mime)) {
    return {
      ok: false,
      error: `File "${sanitizeFilename(file.originalname)}" failed content signature verification.`,
    };
  }

  return {
    ok: true,
    kind: isImage ? "image" : "document",
    mimeType: mime,
    safeName: sanitizeFilename(file.originalname),
    sizeBytes: file.buffer.length,
  };
}

export function sanitizeErrorForClient(err) {
  const msg = String(err?.message || "");
  const status = err?.status || err?.statusCode || err?.code;

  if (
    status === 429 ||
    /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)
  ) {
    return {
      status: 429,
      code: "QUOTA_EXCEEDED",
      message:
        "Gemini API rate limit or quota reached. Please wait a moment and try again, or check your API plan quota.",
    };
  }

  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED|invalid api key/i.test(
      msg
    )
  ) {
    return {
      status: 503,
      code: "API_AUTH_ERROR",
      message:
        "Gemini API authentication failed on the server. Verify GEMINI_API_KEY in the server environment.",
    };
  }

  if (status === 408 || status === 504 || /timeout|aborted|ETIMEDOUT/i.test(msg)) {
    return {
      status: 504,
      code: "TIMEOUT",
      message:
        "The request timed out while waiting for Gemini. Please try again with a shorter prompt or smaller file.",
    };
  }

  if (status === 404 || /NOT_FOUND|model.*not found/i.test(msg)) {
    return {
      status: 502,
      code: "MODEL_UNAVAILABLE",
      message:
        "The configured Gemini model was unavailable. Please retry or check server model configuration.",
    };
  }

  if (status === 400 || /INVALID_ARGUMENT/i.test(msg)) {
    return {
      status: 400,
      code: "INVALID_REQUEST",
      message:
        "The request or attached file could not be processed by Gemini. Check file format and input length.",
    };
  }

  return {
    status: 500,
    code: "INTERNAL_ERROR",
    message:
      "GRAVITY encountered an error processing your request. Please try again.",
  };
}
