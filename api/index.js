import { createApp } from "../server/index.js";
import { geminiService } from "../server/geminiService.js";

let appInstance = null;
let verifyPromise = null;

export default async function handler(req, res) {
  if (!appInstance) {
    appInstance = createApp();
  }
  if (!verifyPromise) {
    verifyPromise = geminiService.verifyModelOnStartup().catch(() => {});
  }
  await verifyPromise;
  return appInstance(req, res);
}
