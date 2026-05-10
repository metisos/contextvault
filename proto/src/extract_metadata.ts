// Per-artifact metadata extraction. Pure function. No LLM calls.
//
// The extracted fields populate every artifact's catalog card so agents can
// understand what the artifact is without reading the full body. Run after
// text extraction (extract.ts) on POST/PUT, lazy-backfilled on first catalog
// read for pre-V4 artifacts.

export interface ArtifactMetadata {
  headline: string | null;
  first_paragraph: string | null;
  word_count: number | null;
  doc_kind: string;
}

const HEADLINE_MAX = 100;
const FIRST_PARAGRAPH_MAX = 300;

const DOC_KIND_VOCAB = [
  "design-doc",
  "postmortem",
  "adr",
  "contract",
  "brief",
  "report",
  "notes",
  "spec",
  "policy",
  "meeting-notes",
  "document",
] as const;
export type DocKind = (typeof DOC_KIND_VOCAB)[number];

// Heuristic line-skipping: skip blanks, all-caps short headers ("OVERVIEW",
// "ABSTRACT"), single-word headings, markdown horizontal rules, page-number
// boilerplate. Returns the first line that looks like a real sentence.
function findHeadline(text: string): string | null {
  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (line.length < 8) continue;
    if (line.length > HEADLINE_MAX) {
      // truncate to nearest word break
      const cut = line.slice(0, HEADLINE_MAX);
      const space = cut.lastIndexOf(" ");
      return (space > 60 ? cut.slice(0, space) : cut).trim() + "…";
    }
    // Pure markdown header like "# Title" or "## Section" — strip the # and use
    if (/^#{1,6}\s+/.test(line)) {
      const stripped = line.replace(/^#{1,6}\s+/, "").trim();
      if (stripped.length >= 8 && stripped.length <= HEADLINE_MAX) return stripped;
      continue;
    }
    // Skip ALL-CAPS short headers (OVERVIEW, INTRODUCTION, ABSTRACT)
    if (/^[A-Z\s]{2,30}$/.test(line)) continue;
    // Skip single-word lines
    if (!/\s/.test(line)) continue;
    // Skip horizontal rules
    if (/^[-=_*]{3,}$/.test(line)) continue;
    // Skip page-number / footer boilerplate
    if (/^(page\s+\d+|^\d+\s*\/\s*\d+)$/i.test(line)) continue;
    return line;
  }
  return null;
}

function extractFirstParagraph(text: string): string | null {
  const trimmed = text.replace(/^\s+/, "");
  if (trimmed.length === 0) return null;
  // Find the first paragraph break (two consecutive newlines) within the limit
  const idx = trimmed.indexOf("\n\n");
  let para: string;
  if (idx > 0 && idx <= FIRST_PARAGRAPH_MAX) {
    para = trimmed.slice(0, idx);
  } else {
    const cut = trimmed.slice(0, FIRST_PARAGRAPH_MAX);
    const space = cut.lastIndexOf(" ");
    para = space > 200 ? cut.slice(0, space) + "…" : cut + "…";
  }
  return para.trim() || null;
}

function countWords(text: string): number {
  if (!text) return 0;
  return text
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .length;
}

// doc_kind classification. Filename + content heuristics, ordered most-specific
// first. Falls back to broad type-by-extension, then "document".
export function classifyDocKind(name: string, contentType: string, text: string): DocKind {
  const lower = name.toLowerCase();
  const head = text.slice(0, 2000);

  // Filename-driven
  if (/post-?mortem/.test(lower)) return "postmortem";
  if (/^adr-\d|adr[\W_]\d/.test(lower)) return "adr";
  if (/\b(msa|nda|sla)\b/.test(lower)) return "contract";
  if (/\b(contract|agreement)\b/.test(lower)) return "contract";
  if (/\b(meeting|standup|sync)[-_ ]?notes?\b/.test(lower)) return "meeting-notes";
  if (/\b(spec|specification|rfc)\b/.test(lower)) return "spec";
  if (/\bpolicy\b/.test(lower)) return "policy";
  if (/\bbrief\b/.test(lower)) return "brief";
  if (/\bnotes?\b/.test(lower)) return "notes";

  // Content-driven (markdown structure cues)
  if (/^##\s*Decision\b/m.test(head)) return "design-doc";
  if (/^##\s*Status\s*(\n|: )(Accepted|Proposed|Deprecated|Rejected)/m.test(head)) return "adr";
  if (/^##\s*Timeline\b/m.test(head) && /(incident|outage|down|broken)/i.test(head)) {
    return "postmortem";
  }
  if (/^##?\s*(Background|Problem|Solution|Implementation)\b/m.test(head)) return "design-doc";

  // Type-driven fallbacks
  if (contentType === "application/pdf") return "report";
  if (
    contentType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return "document";
  }
  if (contentType.startsWith("text/")) return "notes";

  return "document";
}

export function extractMetadata(
  text: string | null,
  contentType: string,
  name: string,
): ArtifactMetadata {
  if (!text || text.length === 0) {
    // No text to draw from. doc_kind still classifiable from filename + content_type.
    return {
      headline: null,
      first_paragraph: null,
      word_count: null,
      doc_kind: classifyDocKind(name, contentType, ""),
    };
  }
  return {
    headline: findHeadline(text),
    first_paragraph: extractFirstParagraph(text),
    word_count: countWords(text),
    doc_kind: classifyDocKind(name, contentType, text),
  };
}
