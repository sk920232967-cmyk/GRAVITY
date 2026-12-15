import { createApp } from "../server/index.js";
import { geminiService } from "../server/geminiService.js";

let appInstance = null;
let verifyPromise = null;

export default async function handler(req, res) {
  if (!appInstance) {
    appInstance = createApp();
    geminiService.syncDeprecatedModel();
  }
  if (!verifyPromise) {
    verifyPromise = geminiService.verifyModelOnStartup().catch(() => {});
  }
  // Never block chat requests on startup models.get() round-trip; only health awaits verification
  if (req.url && req.url.startsWith("/api/health")) {
    await verifyPromise;
  }
  return appInstance(req, res);
}
