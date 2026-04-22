// Server-only document parsing for PDF and PPTX.
// Runs inside the Worker SSR runtime (no native deps).

import JSZip from "jszip";

export interface ParsedDocument {
  text: string;
  pageCount: number;
  pages: { index: number; text: string }[];
}

const MAX_PAGES = 50;

/**
 * Parse a PDF buffer using pdfjs-dist legacy build (pure JS, Worker-safe).
 */
export async function parsePdf(buffer: ArrayBuffer): Promise<ParsedDocument> {
  // Dynamic import keeps this off the client bundle.
  // The "legacy" build avoids worker requirements.
  const pdfjs: any = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Disable the worker — we run inline.
  if (pdfjs.GlobalWorkerOptions) pdfjs.GlobalWorkerOptions.workerSrc = "";

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    isEvalSupported: false,
    useSystemFonts: false,
  });
  const doc = await loadingTask.promise;
  const total = Math.min(doc.numPages, MAX_PAGES);
  const pages: { index: number; text: string }[] = [];

  for (let i = 1; i <= total; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((it: any) => ("str" in it ? it.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push({ index: i, text });
  }

  return {
    text: pages.map((p) => p.text).join("\n\n"),
    pageCount: doc.numPages,
    pages,
  };
}

/**
 * Parse a .pptx buffer by unzipping and extracting <a:t> text from each slide.
 */
export async function parsePptx(buffer: ArrayBuffer): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)/)?.[1] ?? "0", 10);
      const nb = parseInt(b.match(/slide(\d+)/)?.[1] ?? "0", 10);
      return na - nb;
    });

  const pages: { index: number; text: string }[] = [];
  const slice = slideFiles.slice(0, MAX_PAGES);
  for (let i = 0; i < slice.length; i++) {
    const xml = await zip.files[slice[i]].async("string");
    // Extract every <a:t>...</a:t> body.
    const matches = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g));
    const text = matches
      .map((m) => decodeXmlEntities(m[1]))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push({ index: i + 1, text });
  }

  return {
    text: pages.map((p) => `[Slide ${p.index}] ${p.text}`).join("\n\n"),
    pageCount: slideFiles.length,
    pages,
  };
}

function decodeXmlEntities(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export async function parseDocument(
  buffer: ArrayBuffer,
  mimeType: string,
  fileName: string
): Promise<ParsedDocument> {
  const lower = (fileName || "").toLowerCase();
  const isPdf = mimeType === "application/pdf" || lower.endsWith(".pdf");
  const isPptx =
    mimeType ===
      "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    lower.endsWith(".pptx");

  if (isPdf) return parsePdf(buffer);
  if (isPptx) return parsePptx(buffer);
  throw new Error(
    "Unsupported file type. Upload a PDF or PPTX file (legacy .ppt is not supported)."
  );
}
