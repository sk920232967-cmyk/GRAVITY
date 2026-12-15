import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(ROOT_DIR, ".env") });

const isVercel = Boolean(process.env.VERCEL);

export const DATA_DIR = path.resolve(
  process.env.GRAVITY_DATA_DIR ||
    (isVercel ? "/tmp/gravity-data" : path.join(ROOT_DIR, "data"))
);
export const UPLOAD_DIR = path.resolve(
  process.env.GRAVITY_UPLOAD_DIR ||
    (isVercel ? "/tmp/gravity-uploads" : path.join(ROOT_DIR, "uploads"))
);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function loadOrCreateSessionSecret() {
  const fromEnv = (process.env.SESSION_SECRET || "").trim();
  if (fromEnv.length >= 16) {
    return fromEnv;
  }
  const secretPath = path.join(DATA_DIR, ".session-secret");
  try {
    if (fs.existsSync(secretPath)) {
      const saved = fs.readFileSync(secretPath, "utf8").trim();
      if (saved.length >= 32) return saved;
    }
  } catch {
    // Fall through to generate a fresh secret
  }
  const generated = crypto.randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  } catch {
    // Non-fatal in read-only environments
  }
  return generated;
}

const rawApiKey = (process.env.GEMINI_API_KEY || "").trim();
const isPlaceholderKey =
  !rawApiKey ||
  rawApiKey === "YOUR_NEW_API_KEY" ||
  rawApiKey === "your_api_key_here";

const defaultTimeoutStr = isVercel ? "55000" : "90000";
const parsedTimeout = Number.parseInt(
  process.env.GEMINI_TIMEOUT_MS || defaultTimeoutStr,
  10
);
const geminiTimeoutMs = Number.isFinite(parsedTimeout)
  ? Math.min(Math.max(parsedTimeout, 10000), 300000)
  : isVercel
    ? 55000
    : 90000;

const vercelOrigins = [
  process.env.VERCEL_URL,
  process.env.VERCEL_BRANCH_URL,
  process.env.VERCEL_PROJECT_PRODUCTION_URL,
]
  .filter(Boolean)
  .map((host) => `https://${host.replace(/^https?:\/\//, "")}`);

const allowedOrigins = Array.from(
  new Set([
    ...(process.env.ALLOWED_ORIGINS ||
      "http://localhost:5173,http://localhost:3001"
    )
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    ...vercelOrigins,
  ])
);

export const config = {
  port: Number.parseInt(process.env.PORT || "3001", 10) || 3001,
  nodeEnv: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  geminiApiKey: isPlaceholderKey ? "" : rawApiKey,
  requestedModel: (process.env.GEMINI_MODEL || "gemini-3.1-flash-lite").trim(),
  fallbackModel: "gemini-4-hydrogen",
  fastAlternateModel:
    (process.env.GEMINI_MODEL || "gemini-3.1-flash-lite").trim() ===
    "gemini-3.1-flash-lite"
      ? "gemini-3.5-flash-lite"
      : "gemini-3.1-flash-lite",
  titleModel: "gemini-3.1-flash-lite",
  supportedModels: [
    "gemini-4-hydrogen",
    "gemini-4-neon",
    "gemini-4-carbon",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite",
  ],
  deprecatedModels: new Set([
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-2.0-flash-lite",
    "gemini-1.5-pro",
    "gemini-1.5-flash",
    "gemini-3-pro-preview",
    "gemini-3.5-flash",
    "gemini-3.7-flash",
    "gemini-4-argon",
  ]),
  geminiTimeoutMs,
  allowedOrigins,
  sessionSecret: loadOrCreateSessionSecret(),
  maxWords: 350,
  maxImageSizeBytes: 10 * 1024 * 1024, // 10 MB
  maxDocSizeBytes: 20 * 1024 * 1024, // 20 MB
  maxAttachmentsPerMessage: 5,
  dataDir: DATA_DIR,
  uploadDir: UPLOAD_DIR,
  dbPath: path.join(DATA_DIR, "gravity.sqlite"),
};
