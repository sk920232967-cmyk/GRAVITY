import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

// Isolate DB and uploads in a temp directory for tests
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gravity-test-"));
process.env.GRAVITY_DATA_DIR = path.join(tmpRoot, "data");
process.env.GRAVITY_UPLOAD_DIR = path.join(tmpRoot, "uploads");
process.env.NODE_ENV = "test";

const { createApp } = await import("../index.js");
const { closeDb } = await import("../db.js");
const { geminiService, buildSystemInstruction } = await import(
  "../geminiService.js"
);
const { needsLiveWebInfo } = await import("../webSearch.js");
const { countWords, validateUploadedFile, sanitizeErrorForClient } =
  await import("../security.js");

const PNG_MAGIC_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const PDF_MAGIC_BYTES = Buffer.from("%PDF-1.4\n%test-pdf-content\n", "ascii");

describe("GRAVITY Security & Validation", () => {
  it("counts words accurately and detects >350 words", () => {
    assert.equal(countWords(""), 0);
    assert.equal(countWords("   \n\t "), 0);
    assert.equal(countWords("hello world from GRAVITY"), 4);
    const exact350 = Array.from({ length: 350 }, (_, i) => `w${i}`).join(" ");
    const over350 = `${exact350} extra`;
    assert.equal(countWords(exact350), 350);
    assert.equal(countWords(over350), 351);
  });

  it("validates image and document magic bytes and rejects spoofed files", () => {
    const validPng = validateUploadedFile({
      originalname: "photo.png",
      mimetype: "image/png",
      size: PNG_MAGIC_BYTES.length,
      buffer: PNG_MAGIC_BYTES,
    });
    assert.equal(validPng.ok, true);
    assert.equal(validPng.kind, "image");

    const spoofedPng = validateUploadedFile({
      originalname: "evil.png",
      mimetype: "image/png",
      size: 20,
      buffer: Buffer.from("<script>alert(1)</script>"),
    });
    assert.equal(spoofedPng.ok, false);

    const validPdf = validateUploadedFile({
      originalname: "report.pdf",
      mimetype: "application/pdf",
      size: PDF_MAGIC_BYTES.length,
      buffer: PDF_MAGIC_BYTES,
    });
    assert.equal(validPdf.ok, true);
    assert.equal(validPdf.kind, "document");

    const spoofedPdf = validateUploadedFile({
      originalname: "fake.pdf",
      mimetype: "application/pdf",
      size: 16,
      buffer: Buffer.from("NOT_A_PDF_HEADER"),
    });
    assert.equal(spoofedPdf.ok, false);

    const binaryTxt = validateUploadedFile({
      originalname: "bin.txt",
      mimetype: "text/plain",
      size: 4,
      buffer: Buffer.from([0x41, 0x00, 0x42, 0x43]),
    });
    assert.equal(binaryTxt.ok, false);

    const exeFile = validateUploadedFile({
      originalname: "payload.exe",
      mimetype: "application/x-msdownload",
      size: 10,
      buffer: Buffer.from("MZ12345678"),
    });
    assert.equal(exeFile.ok, false);
  });

  it("builds valid Interactions Step[] history and merges consecutive user turns", () => {
    const steps = geminiService.buildStatelessConversationInput(
      [
        { role: "user", content: "hlo", _internalAttachments: [] },
        { role: "user", content: "still there?", _internalAttachments: [] },
        { role: "assistant", content: "Yes, I am here!", _internalAttachments: [] },
      ],
      "What did I ask?",
      []
    );
    assert.equal(Array.isArray(steps), true);
    assert.equal(steps[0].type, "user_input");
    assert.equal(steps[0].content.length, 2);
    assert.equal(steps[1].type, "model_output");
    assert.equal(steps[2].type, "user_input");
  });

  it("injects current year in system instruction and detects live-info queries", () => {
    const sys = buildSystemInstruction();
    const currentYear = String(new Date().getFullYear());
    assert.ok(sys.includes(currentYear));
    assert.equal(needsLiveWebInfo("UGC NET 2027 exam latest update"), true);
    assert.equal(needsLiveWebInfo("Write a hello world in Python"), false);
  });

  it("sanitizes Gemini API errors without leaking secrets", () => {
    const quota = sanitizeErrorForClient({
      status: 429,
      message: "RESOURCE_EXHAUSTED for key AIzaSecret123",
    });
    assert.equal(quota.status, 429);
    assert.equal(quota.code, "QUOTA_EXCEEDED");
    assert.ok(!quota.message.includes("AIzaSecret123"));

    const auth = sanitizeErrorForClient({
      status: 401,
      message: "API_KEY_INVALID: AIzaSecret123",
    });
    assert.equal(auth.status, 503);
    assert.ok(!auth.message.includes("AIzaSecret123"));
  });
});

describe("GRAVITY Backend API & Multi-turn Flows", () => {
  let server;
  let baseUrl;
  let origStreamChat;
  let origGenerateTitle;

  before(async () => {
    origStreamChat = geminiService.streamChat.bind(geminiService);
    origGenerateTitle = geminiService.generateChatTitle.bind(geminiService);

    const app = createApp();
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    geminiService.streamChat = origStreamChat;
    geminiService.generateChatTitle = origGenerateTitle;
    await new Promise((resolve) => server.close(resolve));
    closeDb();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("returns health info with GRAVITY identity and issues signed HttpOnly cookie", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const cookie = res.headers.get("set-cookie");
    assert.ok(cookie && cookie.includes("gravity_sid="));
    assert.ok(cookie.includes("HttpOnly"));

    const body = await res.json();
    assert.equal(body.service, "GRAVITY");
    assert.equal(body.limits.maxWords, 350);
  });

  it("enforces conversation ownership isolation between users", async () => {
    // User A creates a conversation
    const createRes = await fetch(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Private Chat" }),
    });
    assert.equal(createRes.status, 201);
    const userACookie = createRes.headers.get("set-cookie").split(";")[0];
    const { conversation } = await createRes.json();

    // User B (different session cookie) attempts to access, rename, or delete User A's chat
    const userBRead = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}`
    );
    assert.equal(userBRead.status, 404);

    const userBRename = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Hacked" }),
      }
    );
    assert.equal(userBRename.status, 404);

    const userBDelete = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}`,
      { method: "DELETE" }
    );
    assert.equal(userBDelete.status, 404);

    // User A can still access and rename their own conversation
    const userARename = await fetch(
      `${baseUrl}/api/conversations/${conversation.id}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: userACookie,
        },
        body: JSON.stringify({ title: "Renamed Chat" }),
      }
    );
    assert.equal(userARename.status, 200);
    const renamed = await userARename.json();
    assert.equal(renamed.conversation.title, "Renamed Chat");
  });

  it("handles text, image upload, follow-up image context, documents, 350-word limit, and quota errors", async () => {
    const calls = [];
    geminiService.streamChat = async ({
      prompt,
      attachments,
      previousInteractionId,
      historyMessages,
      onDelta,
    }) => {
      calls.push({
        prompt,
        attachmentCount: attachments.length,
        previousInteractionId,
        historyLen: historyMessages.length,
      });
      const reply = `GRAVITY reply to: ${prompt} (files=${attachments.length}, prev=${previousInteractionId || "none"})`;
      onDelta?.(reply);
      return {
        text: reply,
        interactionId: `int_${calls.length}`,
        modelUsed: "gemini-4-hydrogen",
      };
    };
    geminiService.generateChatTitle = async () => "Image & Doc Analysis";

    // 1. Send image + prompt
    const form1 = new FormData();
    form1.append("message", "Describe this image please.");
    form1.append(
      "files",
      new Blob([PNG_MAGIC_BYTES], { type: "image/png" }),
      "diagram.png"
    );

    const chatRes1 = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      body: form1,
    });
    assert.equal(chatRes1.status, 200);
    const ownerCookie = chatRes1.headers.get("set-cookie").split(";")[0];
    const sse1 = await chatRes1.text();
    assert.ok(sse1.includes("event: meta"));
    assert.ok(sse1.includes("event: delta"));
    assert.ok(sse1.includes("event: done"));
    assert.ok(sse1.includes("Describe this image please."));

    // Extract conversationId from meta event
    const metaMatch = sse1.match(/event: meta\ndata: (.+)\n/);
    assert.ok(metaMatch);
    const metaPayload = JSON.parse(metaMatch[1]);
    const convId = metaPayload.conversationId;
    const attachmentUrl = metaPayload.userMessage.attachments[0].url;

    // Owner can fetch image preview (with sandbox CSP + nosniff); stranger cannot
    const attOwner = await fetch(`${baseUrl}${attachmentUrl}`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(attOwner.status, 200);
    assert.equal(attOwner.headers.get("x-content-type-options"), "nosniff");
    assert.ok(
      (attOwner.headers.get("content-security-policy") || "").includes(
        "sandbox"
      )
    );
    const attStranger = await fetch(`${baseUrl}${attachmentUrl}`);
    assert.equal(attStranger.status, 404);

    // 2. Follow-up question about the uploaded image
    const form2 = new FormData();
    form2.append("conversationId", convId);
    form2.append("message", "What color is the top corner in that image?");

    const chatRes2 = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { Cookie: ownerCookie },
      body: form2,
    });
    assert.equal(chatRes2.status, 200);
    const sse2 = await chatRes2.text();
    assert.ok(sse2.includes("prev=int_1"));
    assert.equal(calls[1].previousInteractionId, "int_1");
    assert.equal(calls[1].historyLen, 2);

    // HTML upload must be forced to attachment + text/plain (no stored XSS)
    const formHtml = new FormData();
    formHtml.append("conversationId", convId);
    formHtml.append("message", "Check html file");
    formHtml.append(
      "files",
      new Blob(["<script>alert(1)</script>"], { type: "text/html" }),
      "page.html"
    );
    const htmlChatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { Cookie: ownerCookie },
      body: formHtml,
    });
    assert.equal(htmlChatRes.status, 200);
    const htmlSse = await htmlChatRes.text();
    const htmlMeta = JSON.parse(htmlSse.match(/event: meta\ndata: (.+)\n/)[1]);
    const htmlAttUrl = htmlMeta.userMessage.attachments[0].url;
    const htmlDownload = await fetch(`${baseUrl}${htmlAttUrl}`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(htmlDownload.status, 200);
    assert.ok(
      (htmlDownload.headers.get("content-disposition") || "").startsWith(
        "attachment"
      )
    );
    assert.ok(
      (htmlDownload.headers.get("content-type") || "").startsWith("text/plain")
    );

    // Evil Origin rejected with 403
    const evilCors = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example.com" },
    });
    assert.equal(evilCors.status, 403);

    // 3. Document upload (.txt)
    const form3 = new FormData();
    form3.append("conversationId", convId);
    form3.append("message", "Summarize this text note.");
    form3.append(
      "files",
      new Blob(["Line 1: GRAVITY test note."], { type: "text/plain" }),
      "notes.txt"
    );
    const chatRes3 = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { Cookie: ownerCookie },
      body: form3,
    });
    assert.equal(chatRes3.status, 200);

    // 4. Reject >350 words
    const formOver = new FormData();
    formOver.append(
      "message",
      Array.from({ length: 351 }, (_, i) => `word${i}`).join(" ")
    );
    const overRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { Cookie: ownerCookie },
      body: formOver,
    });
    assert.equal(overRes.status, 400);

    // 5. Verify quota error is safely mapped in SSE
    geminiService.streamChat = async () => {
      const err = new Error("429 RESOURCE_EXHAUSTED");
      err.status = 429;
      throw err;
    };
    const formErr = new FormData();
    formErr.append("conversationId", convId);
    formErr.append("message", "Trigger quota error");
    const errRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { Cookie: ownerCookie },
      body: formErr,
    });
    assert.equal(errRes.status, 200);
    const sseErr = await errRes.text();
    assert.ok(sseErr.includes("event: error"));
    assert.ok(sseErr.includes("QUOTA_EXCEEDED"));

    // 6. Verify persisted chat history has all messages + attachments after refresh
    const detailRes = await fetch(`${baseUrl}/api/conversations/${convId}`, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.conversation.title, "Image & Doc Analysis");
    assert.ok(detail.messages.length >= 6);

    // 7. Verify editing an earlier user message updates it, preserves its attachment, truncates later turns, and regenerates
    geminiService.streamChat = async ({
      prompt,
      attachments,
      previousInteractionId,
      onDelta,
    }) => {
      const reply = `Regenerated for "${prompt}" (files=${attachments.length}, prev=${previousInteractionId || "none"})`;
      onDelta?.(reply);
      return {
        text: reply,
        interactionId: "int_edited",
        modelUsed: "gemini-3.5-flash-lite",
      };
    };

    const firstUserMsgId = detail.messages[0].id;
    // Stranger cannot edit owner's message
    const strangerEdit = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      body: (() => {
        const f = new FormData();
        f.append("conversationId", convId);
        f.append("editMessageId", firstUserMsgId);
        f.append("message", "Hijack edit");
        return f;
      })(),
    });
    assert.equal(strangerEdit.status, 404);

    // Owner edits first message (which had the PNG attachment)
    const editForm = new FormData();
    editForm.append("conversationId", convId);
    editForm.append("editMessageId", firstUserMsgId);
    editForm.append("message", "Updated image question");
    const editRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { Cookie: ownerCookie },
      body: editForm,
    });
    assert.equal(editRes.status, 200);
    const editSse = await editRes.text();
    assert.ok(editSse.includes("Updated image question"));
    assert.ok(editSse.includes("files=1, prev=none"));

    const afterEditRes = await fetch(`${baseUrl}/api/conversations/${convId}`, {
      headers: { Cookie: ownerCookie },
    });
    const afterEdit = await afterEditRes.json();
    assert.equal(afterEdit.messages.length, 2);
    assert.equal(afterEdit.messages[0].content, "Updated image question");
    assert.equal(afterEdit.messages[0].attachments.length, 1);

    // 8. Verify chat-triggered PDF generation tag parsing & persistence
    geminiService.streamChat = async ({ onDelta }) => {
      const chunks = [
        "[[GRAVITY_PDF: Physics Formula",
        " Sheet]]\n\n# Class 12 Physics\n\n$$F = ma$$",
      ];
      for (const c of chunks) onDelta?.(c);
      return {
        text: chunks.join(""),
        interactionId: "int_pdf",
        modelUsed: "gemini-3.5-flash-lite",
      };
    };

    const pdfForm = new FormData();
    pdfForm.append("conversationId", convId);
    pdfForm.append("message", "Class 12 Physics Formula Sheet ka PDF bana do");
    const pdfRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { Cookie: ownerCookie },
      body: pdfForm,
    });
    assert.equal(pdfRes.status, 200);
    const pdfSse = await pdfRes.text();
    assert.ok(!pdfSse.includes("[[GRAVITY_PDF:"));
    assert.ok(pdfSse.includes('"pdfTitle":"Physics Formula Sheet"'));
    assert.ok(pdfSse.includes("Class 12 Physics"));

    const afterPdfRes = await fetch(`${baseUrl}/api/conversations/${convId}`, {
      headers: { Cookie: ownerCookie },
    });
    const afterPdf = await afterPdfRes.json();
    const lastMsg = afterPdf.messages[afterPdf.messages.length - 1];
    assert.equal(lastMsg.pdfTitle, "Physics Formula Sheet");
    assert.ok(!lastMsg.content.includes("[[GRAVITY_PDF:"));
  });
});
