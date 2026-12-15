import fs from "node:fs";
import { GoogleGenAI } from "@google/genai";
import { config } from "./config.js";
import { fetchLiveWebContext } from "./webSearch.js";

export const GRAVITY_BASE_INSTRUCTION = `You are GRAVITY, a helpful, accurate, and thoughtful assistant.

Core Identity Rules:
- Your official name is strictly GRAVITY (always uppercase). Never refer to yourself as "Gravity AI" or "GRAVITY AI".

Language Rules:
- Automatically detect the language, script, and style of the user's message (for example: English, Hindi in Devanagari, Hinglish in Roman script, Spanish, French, etc.).
- Always respond naturally in the exact same language and script used by the user, unless the user explicitly asks for a different language.

Multimodal & Document Rules:
- Carefully examine all attached images and documents (PDFs, text files, spreadsheets, markdown, code, etc.).
- Preserve context from earlier images, files, and messages in the conversation so follow-up questions are answered accurately.
- Never fabricate details that are not visible in an image or present in an uploaded file.

Formatting Rules:
- Use clear GitHub-Flavored Markdown (headings, lists, tables when useful).
- Use fenced code blocks with explicit language tags for code.
- Use LaTeX math ($...$ inline, $$...$$ block) for mathematical formulas and equations.
- Be concise, accurate, and directly helpful.

PDF Creation Mode:
- ONLY when the user explicitly asks to create, generate, make, prepare, or export a PDF document (in any language, e.g. "make a PDF", "PDF bana do", "create PDF", "export as PDF", "mujhe iska PDF chahiye"), begin your response on the very first line with:
  [[GRAVITY_PDF: Concise Document Title]]
  followed by a blank line and then the complete, print-ready Markdown document.
- Do NOT include [[GRAVITY_PDF: ...]] for ordinary questions or when summarizing an uploaded PDF unless the user explicitly asks for a new PDF file.`;

export function buildSystemInstruction(liveContext = "") {
  const now = new Date();
  const istDate = now.toLocaleDateString("en-IN", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "Asia/Kolkata",
  });
  const currentYear = now.toLocaleDateString("en-US", {
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

  return `${GRAVITY_BASE_INSTRUCTION}

Current Date & Freshness Rules:
- Today's current date is ${istDate} (Current Year: ${currentYear}).
- ALWAYS treat ${currentYear} as the current year. NEVER say the current year is 2024 or 2025.
- If Live Web Search Context is provided below, prioritize those up-to-date facts and dates in your answer. If an official upcoming schedule or future event has not been confirmed in the live results, clearly say so without guessing outdated years.${liveContext}`;
}

const TEXT_MIME_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "text/html",
]);

class GeminiService {
  constructor() {
    this.client = null;
    this.modelState = {
      requestedModel: config.requestedModel,
      activeModel: config.requestedModel,
      fallbackModel: config.fallbackModel,
      apiKeyConfigured: Boolean(config.geminiApiKey),
      verified: false,
      fallbackUsed: false,
      notice: null,
      lastCheckedAt: null,
    };
  }

  getClient() {
    if (!config.geminiApiKey) return null;
    if (!this.client) {
      this.client = new GoogleGenAI({
        apiKey: config.geminiApiKey,
        httpOptions: { timeout: config.geminiTimeoutMs },
      });
    }
    return this.client;
  }

  getStatus() {
    return { ...this.modelState };
  }

  syncDeprecatedModel() {
    const requested = config.requestedModel;
    this.modelState.requestedModel = requested;
    this.modelState.apiKeyConfigured = Boolean(config.geminiApiKey);
    if (config.deprecatedModels.has(requested)) {
      this.modelState.activeModel = config.fallbackModel;
      this.modelState.fallbackUsed = true;
      this.modelState.notice = `Requested model "${requested}" is deprecated. Using supported model "${config.fallbackModel}" instead.`;
    }
  }

  async verifyModelOnStartup() {
    this.syncDeprecatedModel();
    const requested = config.requestedModel;
    this.modelState.lastCheckedAt = new Date().toISOString();

    if (this.modelState.fallbackUsed) {
      console.warn(`[GRAVITY] ${this.modelState.notice}`);
    }

    const ai = this.getClient();
    if (!ai) {
      this.modelState.verified = false;
      this.modelState.notice =
        "GEMINI_API_KEY is not configured. Set a valid GEMINI_API_KEY in .env to enable Gemini responses.";
      console.warn(`[GRAVITY] ${this.modelState.notice}`);
      return this.getStatus();
    }

    const candidate = this.modelState.fallbackUsed
      ? config.fallbackModel
      : requested;

    try {
      await ai.models.get({ model: candidate });
      this.modelState.activeModel = candidate;
      this.modelState.verified = true;
      if (!this.modelState.fallbackUsed) {
        this.modelState.notice = `Model "${candidate}" verified and active.`;
      }
      console.info(`[GRAVITY] ${this.modelState.notice}`);
    } catch (err) {
      const msg = String(err?.message || "");
      const isModelMissing =
        err?.status === 404 || /NOT_FOUND|not found|unsupported/i.test(msg);

      if (isModelMissing && candidate !== config.fallbackModel) {
        try {
          await ai.models.get({ model: config.fallbackModel });
          this.modelState.activeModel = config.fallbackModel;
          this.modelState.verified = true;
          this.modelState.fallbackUsed = true;
          this.modelState.notice = `Requested model "${requested}" is unavailable. Switched to supported model "${config.fallbackModel}".`;
          console.warn(`[GRAVITY] ${this.modelState.notice}`);
          return this.getStatus();
        } catch {
          // Fall through to general status warning
        }
      }

      this.modelState.verified = false;
      this.modelState.notice = `Model verification did not complete (${err?.status || "network/auth"}). Configured model: "${this.modelState.activeModel}".`;
      console.warn(`[GRAVITY] ${this.modelState.notice}`);
    }

    return this.getStatus();
  }

  buildContentParts(promptText, attachments = []) {
    const parts = [];

    for (const att of attachments) {
      if (!att.storagePath || !fs.existsSync(att.storagePath)) continue;
      const buf = fs.readFileSync(att.storagePath);

      if (att.kind === "image") {
        parts.push({
          type: "image",
          data: buf.toString("base64"),
          mime_type: att.mimeType,
        });
      } else if (TEXT_MIME_TYPES.has(att.mimeType)) {
        const rawText = buf.toString("utf8");
        // Reduce max chars from 120k to 30k to decrease input size and API latency
        const maxChars = 30_000;
        const truncated =
          rawText.length > maxChars
            ? `${rawText.slice(0, maxChars)}\n\n[Content truncated at 30,000 characters]`
            : rawText;
        parts.push({
          type: "text",
          text: `Attached file "${att.originalName || att.name}" (${att.mimeType}):\n\`\`\`\n${truncated}\n\`\`\``,
        });
      } else {
        parts.push({
          type: "document",
          data: buf.toString("base64"),
          mime_type: att.mimeType,
        });
      }
    }

    const cleanText = String(promptText || "").trim();
    if (cleanText) {
      parts.push({ type: "text", text: cleanText });
    } else if (parts.length > 0) {
      parts.push({
        type: "text",
        text: "Please analyze the attached file(s) and summarize the key details.",
      });
    }

    return parts;
  }

  buildStatelessConversationInput(historyMessages, currentPrompt, currentAttachments) {
    const steps = [];
    // Keep last 8 turns; only replay binary/file attachments from the latest 2 attachment turns to minimize latency
    const recentHistory = historyMessages.slice(-8);
    let attachmentTurnsRemaining = 2;
    const includeAttachmentsFlags = new Array(recentHistory.length).fill(false);
    for (let i = recentHistory.length - 1; i >= 0; i -= 1) {
      const atts = recentHistory[i]._internalAttachments || [];
      if (atts.length > 0 && attachmentTurnsRemaining > 0) {
        includeAttachmentsFlags[i] = true;
        attachmentTurnsRemaining -= 1;
      }
    }

    for (let i = 0; i < recentHistory.length; i += 1) {
      const msg = recentHistory[i];
      const msgAtts = includeAttachmentsFlags[i] ? msg._internalAttachments || [] : [];
      const hasAttachments = msgAtts.length > 0;
      const cleanContent = String(msg.content || "").trim();
      if (!cleanContent && !hasAttachments) continue;

      if (msg.role === "assistant") {
        // Avoid orphan model_output before any user_input
        if (steps.length === 0) continue;
        steps.push({
          type: "model_output",
          content: [{ type: "text", text: cleanContent }],
        });
      } else {
        const parts = this.buildContentParts(cleanContent, msgAtts);
        if (parts.length === 0) continue;
        // Merge consecutive user_input steps (e.g. after a cancelled/errored turn)
        const prev = steps[steps.length - 1];
        if (prev && prev.type === "user_input") {
          prev.content.push(...parts);
        } else {
          steps.push({
            type: "user_input",
            content: parts,
          });
        }
      }
    }

    const currentParts = this.buildContentParts(currentPrompt, currentAttachments);
    const prev = steps[steps.length - 1];
    if (prev && prev.type === "user_input") {
      prev.content.push(...currentParts);
    } else {
      steps.push({
        type: "user_input",
        content: currentParts,
      });
    }

    // If there's only a single user_input step, plain content array is simplest
    if (steps.length === 1 && steps[0].type === "user_input") {
      return steps[0].content;
    }

    return steps;
  }

  async streamChat({
    prompt,
    attachments = [],
    previousInteractionId = null,
    historyMessages = [],
    signal,
    onDelta,
  }) {
    const ai = this.getClient();
    if (!ai) {
      const err = new Error("API_KEY_INVALID: GEMINI_API_KEY is not configured.");
      err.status = 401;
      throw err;
    }

    const getThinkingLevel = (modelName) =>
      String(modelName || "").includes("flash-lite") ? "minimal" : "low";

    const liveContext =
      attachments.length === 0 ? await fetchLiveWebContext(prompt) : "";
    const systemInstruction = buildSystemInstruction(liveContext);

    const runStream = async (modelToUse, usePreviousId, allowStallAbort = true) => {
      const input = usePreviousId
        ? this.buildContentParts(prompt, attachments)
        : historyMessages.length > 0
          ? this.buildStatelessConversationInput(historyMessages, prompt, attachments)
          : this.buildContentParts(prompt, attachments);

      const requestParams = {
        model: modelToUse,
        input,
        system_instruction: systemInstruction,
        generation_config: {
          thinking_level: getThinkingLevel(modelToUse),
        },
        stream: true,
      };

      if (usePreviousId && previousInteractionId) {
        requestParams.previous_interaction_id = previousInteractionId;
      }

      const attemptController = new AbortController();
      let stalledBeforeFirstToken = false;
      let gotFirstText = false;

      const onParentAbort = () => attemptController.abort(signal?.reason);
      if (signal?.aborted) {
        const abortErr = new Error("Request aborted");
        abortErr.status = 499;
        throw abortErr;
      }
      signal?.addEventListener("abort", onParentAbort, { once: true });

      const ttftCapMs = attachments.length > 0 ? 22000 : 10500;
      const ttftTimer = allowStallAbort
        ? setTimeout(() => {
            if (!gotFirstText) {
              stalledBeforeFirstToken = true;
              attemptController.abort(new Error("ttft_stall"));
            }
          }, ttftCapMs)
        : null;

      let interactionId = null;
      let fullText = "";
      let completed = false;
      let modelOutputDone = false;
      let streamError = null;
      const activeStepTypes = new Map();

      try {
        const stream = await ai.interactions.create(requestParams, {
          timeout_ms: config.geminiTimeoutMs,
          fetch_options: { signal: attemptController.signal },
        });

        const iterator = stream[Symbol.asyncIterator]();
        while (true) {
          if (signal?.aborted) {
            const abortErr = new Error("Request aborted");
            abortErr.status = 499;
            throw abortErr;
          }

          const nextPromise = iterator.next();
          let iterResult;
          if (modelOutputDone && interactionId && fullText.trim()) {
            // Avoid stalling 10-20s waiting for trailing interaction.completed once model_output has finished
            iterResult = await Promise.race([
              nextPromise,
              new Promise((resolve) =>
                setTimeout(() => resolve({ done: true, timedOutPostOutput: true }), 1200)
              ),
            ]);
            if (iterResult.timedOutPostOutput) {
              completed = true;
              iterator.return?.().catch(() => {});
              break;
            }
          } else {
            iterResult = await nextPromise;
          }

          if (iterResult.done) break;
          const event = iterResult.value;

          if (event.interaction?.id) {
            interactionId = event.interaction.id;
          }

          if (event.event_type === "error") {
            streamError = event.error || new Error("Stream interrupted");
            break;
          }

          if (event.event_type === "step.start" && typeof event.index === "number") {
            activeStepTypes.set(event.index, event.step?.type);
          } else if (event.event_type === "step.stop" && typeof event.index === "number") {
            if (activeStepTypes.get(event.index) === "model_output" && fullText.trim()) {
              modelOutputDone = true;
            }
          }

          // Immediately forward delta events to callback for low-latency streaming
          if (event.event_type === "step.delta" && event.delta?.type === "text") {
            const chunk = event.delta.text || "";
            if (chunk) {
              if (!gotFirstText) {
                gotFirstText = true;
                if (ttftTimer) clearTimeout(ttftTimer);
              }
              onDelta?.(chunk);
              fullText += chunk;
            }
          } else if (event.event_type === "interaction.completed") {
            completed = true;
            if (event.interaction?.id) {
              interactionId = event.interaction.id;
            }
            if (!fullText && event.interaction?.output_text) {
              gotFirstText = true;
              if (ttftTimer) clearTimeout(ttftTimer);
              fullText = event.interaction.output_text;
              onDelta?.(fullText);
            }
          }
        }
      } catch (innerErr) {
        if (stalledBeforeFirstToken && !signal?.aborted) {
          const stallErr = new Error("Model stalled before first token");
          stallErr.code = "TTFT_STALL";
          throw stallErr;
        }
        if (fullText.trim()) {
          // Return already-streamed response cleanly instead of dropping or retrying
          return {
            text: fullText,
            interactionId,
            modelUsed: modelToUse,
            wasReplaced: false,
          };
        }
        throw innerErr;
      } finally {
        if (ttftTimer) clearTimeout(ttftTimer);
        signal?.removeEventListener("abort", onParentAbort);
      }

      // Only fall back to non-streaming unary call when zero text was streamed
      if ((streamError || !completed) && !fullText.trim() && !signal?.aborted) {
        try {
          const unary = await ai.interactions.create(
            {
              ...requestParams,
              stream: false,
            },
            {
              timeout_ms: config.geminiTimeoutMs,
              fetch_options: { signal },
            }
          );
          const unaryText = String(unary.output_text || "");
          if (unaryText) {
            return {
              text: unaryText,
              interactionId: unary.id || interactionId,
              modelUsed: modelToUse,
              wasReplaced: true,
            };
          }
        } catch (fallbackErr) {
          throw fallbackErr;
        }
        if (streamError) {
          const err = new Error(
            streamError.message || "Gemini stream ended with an error."
          );
          err.status = streamError.code || 502;
          throw err;
        }
      }

      return {
        text: fullText,
        interactionId,
        modelUsed: modelToUse,
        wasReplaced: false,
      };
    };

    const primaryModel = this.modelState.activeModel;

    try {
      return await runStream(primaryModel, Boolean(previousInteractionId), true);
    } catch (err) {
      if (signal?.aborted) throw err;

      const msg = String(err?.message || "");
      const isPreviousInvalid =
        Boolean(previousInteractionId) &&
        (/previous_interaction/i.test(msg) ||
          (err?.status === 404 && /interaction/i.test(msg)));

      if (isPreviousInvalid) {
        // Fallback seamlessly to full history replay (preserving image/file context)
        return await runStream(primaryModel, false, true);
      }

      const isTtftStall = err?.code === "TTFT_STALL";
      const isTransientFailure = err?.status === 503 || err?.status === 502;
      const isModelUnavailable =
        err?.status === 404 || /model.*not found|NOT_FOUND/i.test(msg);

      const altFastModel =
        config.fastAlternateModel && config.fastAlternateModel !== primaryModel
          ? config.fastAlternateModel
          : config.fallbackModel;

      if ((isTtftStall || isTransientFailure) && altFastModel !== primaryModel) {
        console.warn(
          `[GRAVITY] Primary model "${primaryModel}" ${isTtftStall ? "stalled" : "hit transient error"}; failing over to "${altFastModel}".`
        );
        return await runStream(altFastModel, false, false);
      }

      if (isModelUnavailable && primaryModel !== config.fallbackModel) {
        this.modelState.activeModel = config.fallbackModel;
        this.modelState.fallbackUsed = true;
        this.modelState.notice = `Requested model "${primaryModel}" was unavailable at runtime. Switched to "${config.fallbackModel}".`;
        console.warn(`[GRAVITY] ${this.modelState.notice}`);
        return await runStream(config.fallbackModel, Boolean(previousInteractionId), false);
      }

      throw err;
    }
  }

  async generateChatTitle(userText, assistantText, attachmentNames = []) {
    const fallbackTitle = () => {
      const cleaned = String(userText || "").trim().replace(/\s+/g, " ");
      if (cleaned) {
        const words = cleaned.split(" ").slice(0, 6).join(" ");
        return words.length > 48 ? `${words.slice(0, 45)}...` : words;
      }
      if (attachmentNames.length > 0) {
        return `File: ${attachmentNames[0]}`.slice(0, 48);
      }
      return "New Chat";
    };

    const ai = this.getClient();
    if (!ai) return fallbackTitle();

    try {
      const snippet = [
        userText ? `User: ${userText.slice(0, 300)}` : "",
        attachmentNames.length ? `Files: ${attachmentNames.join(", ")}` : "",
        assistantText ? `Assistant: ${assistantText.slice(0, 300)}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model: config.titleModel || this.modelState.activeModel || config.fallbackModel,
        input: `Generate a concise 2 to 5 word title for this conversation in the same language as the user. Return ONLY the title text, with no quotes, no markdown, and no trailing punctuation.\n\n${snippet}`,
        generation_config: {
          thinking_level: "minimal",
        },
      });

      const raw = String(interaction.output_text || "")
        .trim()
        .replace(/^["'`*#]+|["'`*#.!?]+$/g, "")
        .replace(/\s+/g, " ")
        .slice(0, 60);

      return raw || fallbackTitle();
    } catch {
      return fallbackTitle();
    }
  }
}

export const geminiService = new GeminiService();
