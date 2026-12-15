import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { config, ROOT_DIR } from "./config.js";
import { closeDb, getDb } from "./db.js";
import { attachOwnerSession, sanitizeErrorForClient } from "./security.js";
import { geminiService } from "./geminiService.js";
import healthRouter from "./routes/health.js";
import conversationsRouter from "./routes/conversations.js";
import chatRouter from "./routes/chat.js";

export function createApp() {
  getDb();

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "blob:"],
          connectSrc: ["'self'"],
          manifestSrc: ["'self'"],
          workerSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      if (!origin) {
        return callback(null, { origin: true, credentials: true });
      }
      const host = req.headers.host;
      const sameOriginHttps = host ? `https://${host}` : null;
      const sameOriginHttp = host ? `http://${host}` : null;

      if (
        config.allowedOrigins.includes(origin) ||
        (sameOriginHttps && origin === sameOriginHttps) ||
        (sameOriginHttp && origin === sameOriginHttp)
      ) {
        return callback(null, {
          origin: true,
          credentials: true,
          methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
          allowedHeaders: ["Content-Type"],
        });
      }
      return callback(new Error("CORS origin denied"));
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: "256kb" }));

  const globalApiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 180,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use("/api", globalApiLimiter, attachOwnerSession);
  app.use("/api", healthRouter);
  app.use("/api", conversationsRouter);
  app.use("/api", chatRouter);

  // Serve built frontend in production (or whenever client/dist exists)
  const distDir = path.join(ROOT_DIR, "client", "dist");
  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        maxAge: "1h",
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith(".html") ||
            filePath.endsWith("sw.js") ||
            filePath.endsWith("manifest.webmanifest")
          ) {
            res.setHeader("Cache-Control", "no-cache");
          }
          if (filePath.endsWith(".webmanifest")) {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
          }
        },
      })
    );
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api")) return next();
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  // Global safe error handler
  app.use((err, _req, res, _next) => {
    if (err?.message === "CORS origin denied") {
      return res.status(403).json({ error: "Origin not allowed." });
    }
    const safe = sanitizeErrorForClient(err);
    return res.status(safe.status).json({ error: safe.message, code: safe.code });
  });

  return app;
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const app = createApp();
  await geminiService.verifyModelOnStartup();

  const server = app.listen(config.port, () => {
    console.info(`[GRAVITY] Server running on http://localhost:${config.port}`);
  });

  server.requestTimeout = config.geminiTimeoutMs + 5000;

  const shutdown = () => {
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
