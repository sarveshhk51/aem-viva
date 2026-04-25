// Server-only document parsing for PDF / PPTX / DOCX.
// Runs inside the Worker SSR runtime (no native deps, no pdfjs).

import JSZip from "jszip";
import mammoth from "mammoth";

export interface ParsedDocument {
  text: string;
  pageCount: number;
  pages: { index: number; text: string }[];
}

const MAX_PAGES = 50;

/**
 * Lightweight PDF text extractor that works in Cloudflare Workers.
 * Decompresses FlateDecode streams and extracts text from BT/ET blocks.
 * Handles most digitally-generated PDFs; scanned PDFs (image-only) won't yield text.
 */
export async function parsePdf(buffer: ArrayBuffer): Promise<ParsedDocument> {
  const bytes = new Uint8Array(buffer);
  const pages: { index: number; text: string }[] = [];

  // Find all stream...endstream blocks
  const streams = extractStreams(bytes);
  let pageIndex = 0;

  for (const stream of streams) {
    if (pageIndex >= MAX_PAGES) break;
    let data = stream.data;
    if (stream.flate) {
      try {
        data = await inflate(data);
      } catch {
        continue;
      }
    }
    const text = extractTextFromContentStream(data);
    if (text.trim().length > 0) {
      pageIndex++;
      pages.push({ index: pageIndex, text });
    }
  }

  if (pages.length === 0) {
    pages.push({
      index: 1,
      text: "(No extractable text found. The PDF may be scanned/image-based.)",
    });
  }

  return {
    text: pages.map((p) => `[Page ${p.index}] ${p.text}`).join("\n\n"),
    pageCount: pages.length,
    pages,
  };
}

interface RawStream {
  data: Uint8Array;
  flate: boolean;
}

function extractStreams(bytes: Uint8Array): RawStream[] {
  const out: RawStream[] = [];
  const text = bytesToLatin1(bytes);
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const dict = m[1];
    const startIdx = m.index + m[0].length;
    const endMarker = "\nendstream";
    const endIdx = text.indexOf(endMarker, startIdx);
    if (endIdx === -1) continue;
    const slice = bytes.slice(startIdx, endIdx);
    const flate = /\/FlateDecode/.test(dict);
    out.push({ data: slice, flate });
  }
  return out;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(
      null,
      Array.from(bytes.subarray(i, i + chunk))
    );
  }
  return s;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  // Use the platform DecompressionStream (available in Workers).
  const ds = new (globalThis as any).DecompressionStream("deflate");
  const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const stream = new Response(ab).body!.pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function extractTextFromContentStream(data: Uint8Array): string {
  const s = bytesToLatin1(data);
  const out: string[] = [];
  // Match (text) Tj  and  [(a)(b)] TJ
  const reTj = /\(((?:\\.|[^\\()])*)\)\s*Tj/g;
  const reTJ = /\[((?:\\.|[^\]])*)\]\s*TJ/g;
  let m: RegExpExecArray | null;
  while ((m = reTj.exec(s)) !== null) out.push(decodePdfString(m[1]));
  while ((m = reTJ.exec(s)) !== null) {
    const inner = m[1];
    const parts: string[] = [];
    const re = /\(((?:\\.|[^\\()])*)\)/g;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(inner)) !== null) parts.push(decodePdfString(mm[1]));
    out.push(parts.join(""));
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

function decodePdfString(s: string): string {
  return s
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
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

/** Parse a .docx buffer using mammoth (rawText). */
export async function parseDocx(buffer: ArrayBuffer): Promise<ParsedDocument> {
  const result = await mammoth.extractRawText({
    arrayBuffer: buffer,
  } as { arrayBuffer: ArrayBuffer });
  const text = (result.value ?? "").replace(/\s+\n/g, "\n").trim();
  // Approximate page count: ~3000 chars per page
  const pageCount = Math.max(1, Math.ceil(text.length / 3000));
  return {
    text: text || "(No extractable text in this DOCX.)",
    pageCount,
    pages: [{ index: 1, text }],
  };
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
  const isDocx =
    mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lower.endsWith(".docx");

  if (isPdf) return parsePdf(buffer);
  if (isPptx) return parsePptx(buffer);
  if (isDocx) return parseDocx(buffer);
  throw new Error(
    "Unsupported file type. Upload PDF, PPTX, or DOCX (legacy .ppt and .doc are not supported)."
  );
}
