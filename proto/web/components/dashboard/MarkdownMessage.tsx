"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useDashboard } from "@/contexts/DashboardContext";

const URI_RE = /(?<![([])(ctx:\/\/[a-zA-Z0-9_\-./]+[a-zA-Z0-9_\-/])(?!\))/g;

// Pre-process: turn raw ctx:// URIs in the text into markdown links pointing
// to a sentinel href. The custom <a> renderer below detects the sentinel and
// renders a citation button instead of an ordinary link. Anything the model
// already wrote as `[label](ctx://...)` is left alone.
function preprocess(text: string): string {
  return text.replace(URI_RE, (match) => `[${match}](#cite:${match})`);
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
            if (href && href.startsWith("#cite:")) {
              const uri = href.slice(6);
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
                  {String(uri.split("/").slice(-1)[0] || uri)}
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
