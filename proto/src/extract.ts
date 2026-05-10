// Text extraction for binary document formats. Populated on artifact upload
// (and lazily on read for pre-V3 artifacts) so the chat agent and the
// DetailPanel see readable text instead of raw bytes.
//
// Supported today:
//   .docx → mammoth.extractRawText → plain text
//   .pdf  → pdf-parse → plain text
//
// Anything else returns null and the caller falls back to the raw blob.

import mammoth from "mammoth";

// pdf-parse is CJS-only and ships a top-level test that reads a sample PDF
// from disk on `require`. We lazy-load it inside extractText so daemon boot
// is unaffected, and cast through `unknown` to sidestep the union type the
// dynamic import resolves to under different module-resolution settings.
type PdfParseFn = (data: Buffer) => Promise<{ text: string }>;

const DOCX_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const PDF_TYPES = new Set(["application/pdf"]);

// Hard cap on extracted text we'll store. Most documents fit comfortably; the
// limit prevents pathological PDFs from blowing up SQLite rows.
const MAX_EXTRACT_CHARS = 200_000;

function isDocx(contentType: string): boolean {
  return DOCX_TYPES.has(contentType);
}

function isPdf(contentType: string): boolean {
  return PDF_TYPES.has(contentType);
}

export function isExtractable(contentType: string): boolean {
  return isDocx(contentType) || isPdf(contentType);
}

export async function extractText(
  contentType: string,
  buf: Buffer,
): Promise<string | null> {
  try {
    if (isDocx(contentType)) {
      const result = await mammoth.extractRawText({ buffer: buf });
      return clip(result.value);
    }
    if (isPdf(contentType)) {
      const mod = (await import("pdf-parse")) as unknown as
        | { default: PdfParseFn }
        | PdfParseFn;
      const pdfParse: PdfParseFn = typeof mod === "function" ? mod : mod.default;
      const result = await pdfParse(buf);
      return clip(result.text);
    }
  } catch (e) {
    console.warn(`[extract] failed for ${contentType}:`, (e as Error).message ?? e);
    return null;
  }
  return null;
}

function clip(s: string): string {
  if (!s) return "";
  if (s.length <= MAX_EXTRACT_CHARS) return s;
  return s.slice(0, MAX_EXTRACT_CHARS) + "\n\n…[truncated]";
}
