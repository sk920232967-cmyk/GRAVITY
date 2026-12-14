import { jsPDF } from "jspdf";
import html2canvas from "html2canvas";
import type { ChatMessage } from "../types";

function sanitizePdfFilename(name: string): string {
  const cleaned = name
    .replace(/[^\w\s.-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 64);
  const base = cleaned || "GRAVITY-Document";
  return base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
}

function hasNonLatinScript(text: string): boolean {
  // Matches Devanagari, CJK, Arabic, Cyrillic, emojis, or symbols outside WinAnsi/Latin-1
  return /[^\u0000-\u024F\u2000-\u206F\u20A0-\u20CF]/.test(text);
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/__(.*?)__/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function markdownToSimpleHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        inCode = false;
        out.push(
          `<pre style="background:#f3f5f8;border:1px solid #d9dfe8;border-radius:8px;padding:12px 14px;font-family:Consolas,monospace;font-size:12px;line-height:1.5;white-space:pre-wrap;margin:10px 0;">${escapeHtml(
            codeLines.join("\n")
          )}</pre>`
        );
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      out.push('<div style="height:8px"></div>');
    } else if (trimmed.startsWith("### ")) {
      out.push(
        `<h3 style="font-size:15px;font-weight:700;margin:14px 0 6px;color:#111622;">${escapeHtml(
          stripInlineMarkdown(trimmed.slice(4))
        )}</h3>`
      );
    } else if (trimmed.startsWith("## ")) {
      out.push(
        `<h2 style="font-size:18px;font-weight:700;margin:16px 0 8px;color:#111622;">${escapeHtml(
          stripInlineMarkdown(trimmed.slice(3))
        )}</h2>`
      );
    } else if (trimmed.startsWith("# ")) {
      out.push(
        `<h1 style="font-size:21px;font-weight:700;margin:18px 0 10px;color:#111622;">${escapeHtml(
          stripInlineMarkdown(trimmed.slice(2))
        )}</h1>`
      );
    } else if (/^[-*_]{3,}$/.test(trimmed)) {
      out.push('<hr style="border:none;border-top:1px solid #d8dee8;margin:14px 0;" />');
    } else if (/^[-*+]\s+/.test(trimmed)) {
      out.push(
        `<div style="display:flex;gap:8px;margin:4px 0 4px 10px;line-height:1.6;"><span style="font-weight:700;">•</span><span>${escapeHtml(
          stripInlineMarkdown(trimmed.replace(/^[-*+]\s+/, ""))
        )}</span></div>`
      );
    } else if (/^\d+\.\s+/.test(trimmed)) {
      const m = trimmed.match(/^(\d+\.)\s+(.*)$/);
      out.push(
        `<div style="display:flex;gap:8px;margin:4px 0 4px 10px;line-height:1.6;"><span style="font-weight:600;">${escapeHtml(
          m?.[1] || "1."
        )}</span><span>${escapeHtml(stripInlineMarkdown(m?.[2] || ""))}</span></div>`
      );
    } else {
      out.push(
        `<p style="margin:6px 0;line-height:1.65;color:#1d2432;">${escapeHtml(
          stripInlineMarkdown(trimmed)
        )}</p>`
      );
    }
  }

  return out.join("");
}

async function renderHtmlContainerToPdf(
  title: string,
  bodyHtml: string,
  filename: string
): Promise<void> {
  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.left = "-12000px";
  container.style.top = "0";
  container.style.width = "794px";
  container.style.padding = "48px 52px";
  container.style.background = "#ffffff";
  container.style.color = "#141820";
  container.style.fontFamily =
    '"Inter", "Segoe UI", "Nirmala UI", system-ui, sans-serif';
  container.style.fontSize = "14px";
  container.style.boxSizing = "border-box";

  const dateLabel = new Date().toLocaleString();
  container.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #181c24;padding-bottom:14px;margin-bottom:20px;">
      <div>
        <div style="font-size:11px;font-weight:700;letter-spacing:0.22em;color:#5a6578;">GRAVITY</div>
        <div style="font-size:22px;font-weight:700;color:#111622;margin-top:4px;">${escapeHtml(
          title || "GRAVITY Document"
        )}</div>
      </div>
      <div style="font-size:11px;color:#687387;text-align:right;">${escapeHtml(
        dateLabel
      )}</div>
    </div>
    <div>${bodyHtml}</div>
  `;

  document.body.appendChild(container);
  try {
    const canvas = await html2canvas(container, {
      scale: 2,
      backgroundColor: "#ffffff",
      useCORS: true,
      logging: false,
    });

    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const footerH = 10;
    const printableH = pageH - footerH;

    const imgWidthMm = pageW;
    const pxPerMm = canvas.width / imgWidthMm;
    const sliceHeightPx = Math.floor(printableH * pxPerMm);

    let offsetY = 0;
    let pageIdx = 0;

    while (offsetY < canvas.height) {
      if (pageIdx > 0) doc.addPage();
      const currentSlicePx = Math.min(sliceHeightPx, canvas.height - offsetY);

      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = canvas.width;
      pageCanvas.height = currentSlicePx;
      const ctx = pageCanvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(
          canvas,
          0,
          offsetY,
          canvas.width,
          currentSlicePx,
          0,
          0,
          canvas.width,
          currentSlicePx
        );
      }

      const sliceImg = pageCanvas.toDataURL("image/png");
      const sliceHeightMm = currentSlicePx / pxPerMm;
      doc.addImage(sliceImg, "PNG", 0, 0, imgWidthMm, sliceHeightMm);

      offsetY += currentSlicePx;
      pageIdx += 1;
    }

    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i += 1) {
      doc.setPage(i);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(120, 130, 145);
      doc.text("GRAVITY", 16, pageH - 5);
      doc.text(`Page ${i} of ${totalPages}`, pageW - 16, pageH - 5, {
        align: "right",
      });
    }

    doc.save(sanitizePdfFilename(filename));
  } finally {
    container.remove();
  }
}

export async function downloadMarkdownPdf(options: {
  title: string;
  content: string;
  filename?: string;
}): Promise<void> {
  const title = options.title.trim() || "GRAVITY Document";
  const content = options.content.trim();
  const filename = options.filename || title;

  if (!content) {
    throw new Error("Cannot generate an empty PDF.");
  }

  // Use rich Unicode DOM capture for non-Latin scripts (Hindi, Devanagari, CJK, etc.)
  if (hasNonLatinScript(title) || hasNonLatinScript(content)) {
    await renderHtmlContainerToPdf(
      title,
      markdownToSimpleHtml(content),
      filename
    );
    return;
  }

  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 18;
  const maxWidth = pageW - marginX * 2;
  const bottomLimit = pageH - 18;

  let y = 20;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 20;
    }
  };

  // Document Header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(95, 105, 120);
  doc.text("GRAVITY", marginX, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(new Date().toLocaleString(), pageW - marginX, y, { align: "right" });
  y += 7;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(20, 24, 34);
  const titleLines = doc.splitTextToSize(title, maxWidth) as string[];
  for (const tLine of titleLines) {
    ensureSpace(8);
    doc.text(tLine, marginX, y);
    y += 7.5;
  }

  doc.setDrawColor(210, 216, 226);
  doc.setLineWidth(0.5);
  doc.line(marginX, y + 1, pageW - marginX, y + 1);
  y += 9;

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  let codeBuffer: string[] = [];

  const flushCodeBlock = () => {
    if (codeBuffer.length === 0) return;
    doc.setFont("courier", "normal");
    doc.setFontSize(9.2);
    const wrapped: string[] = [];
    for (const rawLine of codeBuffer) {
      const split = doc.splitTextToSize(rawLine || " ", maxWidth - 8) as string[];
      wrapped.push(...split);
    }
    const lineH = 4.6;
    const blockH = wrapped.length * lineH + 6;
    if (y + blockH > bottomLimit && blockH <= bottomLimit - 24) {
      doc.addPage();
      y = 20;
    }

    let idx = 0;
    while (idx < wrapped.length) {
      const availLines = Math.max(
        1,
        Math.floor((bottomLimit - y - 6) / lineH)
      );
      const chunk = wrapped.slice(idx, idx + availLines);
      const chunkH = chunk.length * lineH + 5;
      doc.setFillColor(242, 245, 249);
      doc.setDrawColor(220, 226, 235);
      doc.roundedRect(marginX, y, maxWidth, chunkH, 2, 2, "FD");
      doc.setTextColor(30, 36, 48);
      let cy = y + 4.8;
      for (const cLine of chunk) {
        doc.text(cLine, marginX + 4, cy);
        cy += lineH;
      }
      y += chunkH + 3;
      idx += chunk.length;
      if (idx < wrapped.length) {
        doc.addPage();
        y = 20;
      }
    }
    codeBuffer = [];
  };

  for (const rawLine of lines) {
    if (rawLine.trim().startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeBuffer = [];
      } else {
        inCode = false;
        flushCodeBlock();
      }
      continue;
    }

    if (inCode) {
      codeBuffer.push(rawLine);
      continue;
    }

    const trimmed = rawLine.trim();
    if (!trimmed) {
      y += 3.2;
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed)) {
      ensureSpace(6);
      doc.setDrawColor(218, 224, 232);
      doc.line(marginX, y + 2, pageW - marginX, y + 2);
      y += 6;
      continue;
    }

    if (trimmed.startsWith("# ") || trimmed.startsWith("## ") || trimmed.startsWith("### ")) {
      const level = trimmed.startsWith("### ") ? 3 : trimmed.startsWith("## ") ? 2 : 1;
      const text = stripInlineMarkdown(trimmed.replace(/^#{1,3}\s+/, ""));
      const fontSize = level === 1 ? 14.5 : level === 2 ? 12.5 : 11.2;
      const step = level === 1 ? 6.4 : 5.6;
      y += 2;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(fontSize);
      doc.setTextColor(20, 24, 34);
      const wrapped = doc.splitTextToSize(text, maxWidth) as string[];
      for (const wLine of wrapped) {
        ensureSpace(step);
        doc.text(wLine, marginX, y);
        y += step;
      }
      y += 1.5;
      continue;
    }

    const bulletMatch = trimmed.match(/^([-*+]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      const prefix = /^\d+\./.test(bulletMatch[1]) ? bulletMatch[1] : "•";
      const body = stripInlineMarkdown(bulletMatch[2]);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10.5);
      doc.setTextColor(32, 38, 48);
      const wrapped = doc.splitTextToSize(body, maxWidth - 7) as string[];
      for (let i = 0; i < wrapped.length; i += 1) {
        ensureSpace(5.4);
        if (i === 0) doc.text(prefix, marginX + 2, y);
        doc.text(wrapped[i], marginX + 7, y);
        y += 5.4;
      }
      continue;
    }

    // Standard paragraph
    const clean = stripInlineMarkdown(trimmed);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    doc.setTextColor(32, 38, 48);
    const wrapped = doc.splitTextToSize(clean, maxWidth) as string[];
    for (const wLine of wrapped) {
      ensureSpace(5.4);
      doc.text(wLine, marginX, y);
      y += 5.4;
    }
    y += 1.5;
  }

  if (inCode) flushCodeBlock();

  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(125, 134, 148);
    doc.text("GRAVITY", marginX, pageH - 9);
    doc.text(`Page ${i} of ${totalPages}`, pageW - marginX, pageH - 9, {
      align: "right",
    });
  }

  doc.save(sanitizePdfFilename(filename));
}

export async function exportConversationPdf(
  title: string,
  messages: ChatMessage[]
): Promise<void> {
  const sections = messages
    .filter((m) => !m.isStreaming)
    .map((m) => {
      const speaker = m.role === "user" ? "## You" : "## GRAVITY";
      const filesNote =
        m.attachments.length > 0
          ? `*Attachments: ${m.attachments.map((a) => a.name).join(", ")}*\n\n`
          : "";
      return `${speaker}\n\n${filesNote}${m.content || ""}`;
    })
    .join("\n\n---\n\n");

  await downloadMarkdownPdf({
    title: title || "GRAVITY Conversation",
    content: sections || "Empty conversation",
    filename: `${title || "GRAVITY-Chat"}`,
  });
}
