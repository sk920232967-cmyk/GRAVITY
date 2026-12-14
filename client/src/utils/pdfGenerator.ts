import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { jsPDF } from "jspdf";
import html2canvas from "html2canvas";
import { MarkdownRenderer } from "../components/MarkdownRenderer";

export function sanitizePdfFilename(name: string): string {
  const cleaned = name
    .replace(/[^\w\s.-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 64);
  const base = cleaned || "GRAVITY-Document";
  return base.toLowerCase().endsWith(".pdf") ? base : `${base}.pdf`;
}

function applySmartPageBreaks(
  sheet: HTMLElement,
  bodyEl: HTMLElement,
  pageContentHeightPx: number
) {
  const blocks = Array.from(
    bodyEl.querySelectorAll<HTMLElement>(
      ".markdown-body > h1, .markdown-body > h2, .markdown-body > h3, .markdown-body > h4, .markdown-body > p, .markdown-body > ul, .markdown-body > ol, .markdown-body > blockquote, .markdown-body > table, .markdown-body > hr, .markdown-body > .code-block-wrapper, .markdown-body .katex-display"
    )
  );

  for (const el of blocks) {
    const sheetRect = sheet.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const relTop = rect.top - sheetRect.top;
    const height = rect.height;

    if (height <= 0 || height > pageContentHeightPx * 0.85) continue;

    const startPage = Math.floor(relTop / pageContentHeightPx);
    const endPage = Math.floor((relTop + height + 8) / pageContentHeightPx);

    if (endPage > startPage) {
      const nextPageTop = (startPage + 1) * pageContentHeightPx + 18;
      const pushDown = Math.max(0, Math.ceil(nextPageTop - relTop));
      const existingMargin = Number.parseFloat(el.style.marginTop || "0") || 0;
      el.style.marginTop = `${existingMargin + pushDown}px`;
    }
  }
}

export async function downloadMarkdownPdf(options: {
  title: string;
  content: string;
  filename?: string;
}): Promise<void> {
  const title = options.title.trim() || "GRAVITY Document";
  const content = options.content.trim();
  const filename = sanitizePdfFilename(options.filename || title);

  if (!content) {
    throw new Error("Cannot generate an empty PDF.");
  }

  const sheetWidthPx = 794; // A4 width at 96 DPI
  const sheet = document.createElement("div");
  sheet.className = "pdf-render-sheet";
  sheet.style.position = "fixed";
  sheet.style.left = "-14000px";
  sheet.style.top = "0";
  sheet.style.width = `${sheetWidthPx}px`;
  sheet.style.padding = "44px 52px 32px";
  sheet.style.background = "#ffffff";
  sheet.style.color = "#141820";
  sheet.style.boxSizing = "border-box";
  sheet.style.zIndex = "-1";

  const header = document.createElement("div");
  header.className = "pdf-sheet-header";

  const titleWrap = document.createElement("div");
  const brand = document.createElement("div");
  brand.className = "pdf-sheet-brand";
  brand.textContent = "GRAVITY";

  const hTitle = document.createElement("div");
  hTitle.className = "pdf-sheet-title";
  hTitle.textContent = title;

  titleWrap.appendChild(brand);
  titleWrap.appendChild(hTitle);

  const dateEl = document.createElement("div");
  dateEl.className = "pdf-sheet-date";
  dateEl.textContent = new Date().toLocaleDateString();

  header.appendChild(titleWrap);
  header.appendChild(dateEl);

  const bodyContainer = document.createElement("div");
  bodyContainer.className = "pdf-render-body";

  sheet.appendChild(header);
  sheet.appendChild(bodyContainer);
  document.body.appendChild(sheet);

  const root = createRoot(bodyContainer);
  try {
    flushSync(() => {
      root.render(React.createElement(MarkdownRenderer, { content }));
    });

    await document.fonts?.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const footerMm = 12;
    const printableMm = pageH - footerMm;
    const pxPerMm = sheetWidthPx / pageW;
    const sliceHeightPx = Math.floor(printableMm * pxPerMm);

    applySmartPageBreaks(sheet, bodyContainer, sliceHeightPx);

    await new Promise((r) => requestAnimationFrame(r));

    const canvas = await html2canvas(sheet, {
      scale: 2,
      backgroundColor: "#ffffff",
      useCORS: true,
      logging: false,
      windowWidth: sheetWidthPx,
    });

    const canvasPxPerMm = canvas.width / pageW;
    const canvasSlicePx = Math.floor(printableMm * canvasPxPerMm);

    let offsetY = 0;
    let pageIndex = 0;

    while (offsetY < canvas.height) {
      if (pageIndex > 0) doc.addPage();
      const currentSlicePx = Math.min(canvasSlicePx, canvas.height - offsetY);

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

      const sliceData = pageCanvas.toDataURL("image/png");
      const sliceMm = currentSlicePx / canvasPxPerMm;
      doc.addImage(sliceData, "PNG", 0, 0, pageW, sliceMm);

      offsetY += currentSlicePx;
      pageIndex += 1;
    }

    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i += 1) {
      doc.setPage(i);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(120, 130, 145);
      doc.text("GRAVITY", 14, pageH - 5.5);
      doc.text(`Page ${i} of ${totalPages}`, pageW - 14, pageH - 5.5, {
        align: "right",
      });
    }

    doc.save(filename);
  } finally {
    root.unmount();
    sheet.remove();
  }
}
