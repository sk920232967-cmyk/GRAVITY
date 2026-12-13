# GRAVITY

A full-stack, Neumorphic AI assistant powered by the Google Gemini Interactions API (`@google/genai`).

## Features

- **Brand & Design**: Strictly uppercase **GRAVITY** identity across logo, navbar, sidebar, welcome screen, browser title, and loading screen. Soft Neumorphism UI with **Black Theme** (Dark Mode) and **White Theme** (Light Mode) only.
- **Neumorphic Input Bar**:
  - **Left**: `+` menu with **Add File** and **Add Image**
  - **Middle**: Auto-resizing input with a strict **350-word limit** and live remaining word counter (`Enter` to send, `Shift + Enter` for new line)
  - **Right**: Working **Microphone** voice input via browser Web Speech API (edit before sending + listening indicator) and **Send** button with loading state & duplicate-submit protection
- **Multimodal & Document Understanding**:
  - Upload PNG, JPG, WEBP, GIF images (up to 10 MB) and PDF, TXT, MD, CSV, JSON, HTML, DOCX, XLSX, PPTX files (up to 20 MB), up to 5 attachments per message
  - Preserves image and document context across multi-turn follow-up questions via `previous_interaction_id` with automatic stateless history-replay fallback
  - Image previews before sending and zoomable lightbox in chat
- **Automatic Language Detection**: Automatically responds in the user's language and script (English, Hindi, Hinglish, Spanish, etc.) unless requested otherwise.
- **Persistent Chat History & New Chat**:
  - SQLite (`node:sqlite`) persistence across page refreshes and server restarts
  - Automatic chat title generation, inline renaming, and deletion
  - `New Chat` starts a fresh conversation without deleting prior history
- **Streaming & Rich Rendering**: Real-time SSE streaming with GitHub-Flavored Markdown, syntax-highlighted code blocks with copy button, and KaTeX mathematical equations.
- **Security**:
  - Server-side Gemini API calls only (`GEMINI_API_KEY` never exposed to frontend)
  - HMAC-signed `HttpOnly` session cookies binding conversations and uploaded attachments to their owner
  - Magic-byte file signature verification, strict MIME/extension checks, and size limits
  - Input validation (350-word cap), Helmet CSP headers, strict CORS allowlist, per-client rate limiting, request timeouts, and sanitized error handling

## Gemini Model Verification Note

Per `.env` configuration (`GEMINI_MODEL=gemini-3.5-flash-lite`):
- On startup, GRAVITY verifies the requested model via the Gemini API (`ai.models.get`).
- `gemini-3.5-flash-lite` is currently classified as an active model in the Gemini API SDK guide (`gemini-4-hydrogen` is the recommended Gemini 4 daily driver).
- If `GEMINI_MODEL` is unavailable on your API key or deprecated, GRAVITY automatically switches to **`gemini-4-hydrogen`**, logs the substitution on the server, and surfaces a non-sensitive notice via `/api/health`.

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   npm --prefix client install
   ```

2. Configure environment variables in `.env`:
   ```env
   PORT=3001
   NODE_ENV=development
   GEMINI_MODEL=gemini-3.8-flash
   GEMINI_API_KEY=YOUR_NEW_API_KEY
   ALLOWED_ORIGINS=http://localhost:5173,http://localhost:3001
   GEMINI_TIMEOUT_MS=90000
   ```

3. Build the frontend and run the server:
   ```bash
   npm run build
   npm start
   ```
   Open `http://localhost:3001`.

4. For local hot-reload development (two terminals):
   ```bash
   npm run dev        # Backend on :3001
   npm run dev:client # Vite frontend on :5173 (proxied to /api)
   ```

5. Run automated tests:
   ```bash
   npm test
   ```

## Deployment Instructions

### Option 1: Single Node.js Service (Render, Railway, Fly.io, VPS)

1. Set environment variables on your host:
   - `NODE_ENV=production`
   - `PORT=3001` (or platform-assigned `PORT`)
   - `GEMINI_API_KEY=<your-real-key>`
   - `GEMINI_MODEL=gemini-3.5-flash-lite` (or `gemini-4-hydrogen`)
   - `ALLOWED_ORIGINS=https://your-domain.com`
   - `SESSION_SECRET=<at-least-32-char-random-hex-secret>`
2. Build command:
   ```bash
   npm install && npm --prefix client install && npm run build
   ```
3. Start command:
   ```bash
   npm start
   ```
4. Mount persistent storage for `data/` (SQLite DB) and `uploads/` (uploaded files) if your host uses ephemeral disks, or set `GRAVITY_DATA_DIR` and `GRAVITY_UPLOAD_DIR` to your persistent volume mount path.
5. Put HTTPS in front of Node (handled automatically by Render/Railway/Fly/Nginx/Caddy) so `Secure` session cookies and browser Web Speech API microphone access work properly.

### API Quota Notice

GRAVITY respects Gemini API rate limits and tier quotas. If your key hits `429 RESOURCE_EXHAUSTED`, GRAVITY displays a clear retry message rather than failing silently.
