"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useDashboard } from "@/contexts/DashboardContext";

const CTX_URI_RE = /ctx:\/\/[a-zA-Z0-9_.~%/-]+/g;
const MARKDOWN_LINK_OR_CODE_RE = /(```[\s\S]*?```|`[^`\n]*`|!?\[[^\]\n]*\]\([^)\n]*\))/g;

function citationUriFromHref(href?: string): string | null {
  if (!href) return null;
  if (href.startsWith("#cite:ctx://")) return href.slice("#cite:".length);
  if (href.startsWith("ctx://")) return href;
  return null;
}

function shortCitationLabel(uri: string): string {
  const parts = uri.split("/").filter(Boolean);
  const label = parts.slice(-2).join("/") || uri;
  try {
    return decodeURIComponent(label);
  } catch {
    return label;
  }
}

function linkifyRawCtx(text: string): string {
  return text.replace(CTX_URI_RE, (uri, offset, source) => {
    if (source.slice(Math.max(0, offset - "#cite:".length), offset) === "#cite:") {
      return uri;
    }
    const suffix = uri.match(/[.,;!?]+$/)?.[0] ?? "";
    const cleanUri = suffix ? uri.slice(0, -suffix.length) : uri;
    return `[${cleanUri}](#cite:${cleanUri})${suffix}`;
  });
}

// Pre-process: turn raw ctx:// URIs in the text into markdown links pointing
// to a sentinel href. The custom <a> renderer below detects the sentinel and
// renders a citation button instead of an ordinary link. Anything the model
// already wrote as `[label](ctx://...)` or code is left alone.
function preprocess(text: string): string {
  let out = "";
  let last = 0;

  for (const match of text.matchAll(MARKDOWN_LINK_OR_CODE_RE)) {
    const index = match.index ?? 0;
    out += linkifyRawCtx(text.slice(last, index));
    out += match[0];
    last = index + match[0].length;
  }

  out += linkifyRawCtx(text.slice(last));
  return out;
}

export function MarkdownMessage({ text }: { text: string }) {
  const { artifacts, setSelectedUri, setViewerUri } = useDashboard();
  const knownUris = new Set(artifacts.map((a) => a.uri));
  const processed = preprocess(text);

  return (
    <div className="cv-chat-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            const uri = citationUriFromHref(href);
            if (uri) {
              const known = knownUris.has(uri);
              return (
                <button
                  className="cv-chat-cite"
                  onClick={() => {
                    if (!known) return;
                    setSelectedUri(uri);
                    setViewerUri(uri);
                  }}
                  disabled={!known}
                  title={known ? "Open document" : "Artifact not visible to you"}
                  type="button"
                >
                  {shortCitationLabel(uri)}
                </button>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
          code({ className, children, ...props }) {
            const isBlock = className?.startsWith("language-");
            if (isBlock) {
              return (
                <code className={className} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code className="cv-chat-md-inline-code" {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
