// Server-only document parsing for PDF / PPTX / DOCX.
// Runs inside the Worker SSR runtime (no native deps).
// Files are processed in-memory only — never persisted to disk or storage.

import JSZip from "jszip";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";

export interface ParsedDocument {
  text: string;
  pageCount: number;
  pages: { index: number; text: string }[];
}

const MAX_PAGES = 200;

/** Normalize whitespace, drop control chars, strip injection vectors. */
function normalize(text: string): string {
  return text
    // strip control chars except \n/\t
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ")
    // remove embedded <script>...</script> blocks (defense-in-depth, even though
    // we never render this as HTML — keeps the LLM prompt clean too)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    // strip remaining HTML tags
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ")
    // smart quotes / dashes → ascii (helps the LLM)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    // collapse whitespace
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * PDF text extractor using unpdf (pure-JS pdfjs build for Workers).
 * Falls back to a naive regex-based extractor for malformed PDFs.
 */
export async function parsePdf(buffer: ArrayBuffer): Promise<ParsedDocument> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const totalPages = Math.min(pdf.numPages ?? 0, MAX_PAGES);
    const { text } = await extractText(pdf, { mergePages: false });
    const arr = Array.isArray(text) ? text : [String(text ?? "")];
    const pages = arr.slice(0, totalPages).map((t, i) => ({
      index: i + 1,
      text: normalize(String(t ?? "")),
    }));
    const merged = pages
      .filter((p) => p.text.length > 0)
      .map((p) => `[Page ${p.index}] ${p.text}`)
      .join("\n\n");
    if (merged.length > 0) {
      return { text: merged, pageCount: pages.length || 1, pages };
    }
  } catch {
    // fall through to legacy extractor
  }
  return parsePdfLegacy(buffer);
}

/** Last-resort PDF extractor for streams unpdf can't handle. */
async function parsePdfLegacy(buffer: ArrayBuffer): Promise<ParsedDocument> {
  const bytes = new Uint8Array(buffer);
  const pages: { index: number; text: string }[] = [];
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
      pages.push({ index: pageIndex, text: normalize(text) });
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
  const ds = new (globalThis as unknown as {
    DecompressionStream: new (fmt: string) => TransformStream<Uint8Array, Uint8Array>;
  }).DecompressionStream("deflate");
  const ab = data.buffer.slice(
    data.byteOffset,
    data.byteOffset + data.byteLength
  ) as ArrayBuffer;
  const stream = new Response(ab).body!.pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function extractTextFromContentStream(data: Uint8Array): string {
  const s = bytesToLatin1(data);
  const out: string[] = [];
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
      .join(" ");
    pages.push({ index: i + 1, text: normalize(text) });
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

/** Parse a .docx buffer using mammoth, with a JSZip XML fallback. */
export async function parseDocx(buffer: ArrayBuffer): Promise<ParsedDocument> {
  let text = "";
  try {
    const result = await mammoth.extractRawText({
      arrayBuffer: buffer,
    } as { arrayBuffer: ArrayBuffer });
    text = normalize(result?.value ?? "");
  } catch (e) {
    console.warn("[parseDocx] mammoth failed, falling back to XML:", e);
  }
  if (text.length < 50) {
    // Fallback: unzip and read word/document.xml directly.
    try {
      const zip = await JSZip.loadAsync(buffer);
      const docXml = zip.file("word/document.xml");
      if (docXml) {
        const xml = await docXml.async("string");
        const matches = Array.from(xml.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g));
        const raw = matches.map((m) => decodeXmlEntities(m[1])).join(" ");
        const fallback = normalize(raw);
        if (fallback.length > text.length) text = fallback;
      }
    } catch (e) {
      console.warn("[parseDocx] zip fallback failed:", e);
    }
  }
  if (!text) {
    throw new Error(
      "Could not extract text from this DOCX. The file may be corrupted, password-protected, or contain only images.",
    );
  }
  const pageCount = Math.max(1, Math.ceil(text.length / 3000));
  return { text, pageCount, pages: [{ index: 1, text }] };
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

  // Legacy formats — explicit, friendly rejection.
  if (lower.endsWith(".ppt") && !isPptx) {
    throw new Error(
      "Legacy .ppt is not supported. Please re-save as .pptx and upload again."
    );
  }
  if (lower.endsWith(".doc") && !isDocx) {
    throw new Error(
      "Legacy .doc is not supported. Please re-save as .docx and upload again."
    );
  }

  if (isPdf) return parsePdf(buffer);
  if (isPptx) return parsePptx(buffer);
  if (isDocx) return parseDocx(buffer);
  throw new Error("Unsupported file type. Upload PDF, PPTX, or DOCX.");
}
