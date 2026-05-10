// Strict ctx:// URI parser. Convention:
//   ctx://{workspace_id}/{dept}/{folder*}/{slug}
//
// workspace_id: opaque (`ws-...` or any non-empty path-safe string)
// dept:         non-empty path segment (engineering, sales, compliance, ...)
// folders:      zero or more intermediate path segments
// slug:         the final segment — non-empty, identifies the artifact
//
// All segments must be non-empty and may not contain '/'. Trailing slashes
// are rejected. Use this everywhere we split or build a URI — never roll
// your own string surgery.

export interface ParsedCtxUri {
  workspaceId: string;
  dept: string;
  folders: string[];
  slug: string;
}

const PROTOCOL = "ctx://";

export function parseCtxUri(uri: string): ParsedCtxUri {
  if (typeof uri !== "string" || !uri.startsWith(PROTOCOL)) {
    throw new Error(`invalid ctx uri: missing protocol — got ${JSON.stringify(uri)}`);
  }
  if (uri.endsWith("/")) {
    throw new Error(`invalid ctx uri: trailing slash — ${uri}`);
  }
  const rest = uri.slice(PROTOCOL.length);
  const parts = rest.split("/");
  if (parts.some((p) => p.length === 0)) {
    throw new Error(`invalid ctx uri: empty path segment — ${uri}`);
  }
  if (parts.length < 3) {
    // Need at least workspace/dept/slug.
    throw new Error(
      `invalid ctx uri: expected ctx://{workspace}/{dept}/{slug} or deeper — got ${uri}`,
    );
  }
  const [workspaceId, dept, ...tail] = parts;
  const slug = tail.pop()!;
  return { workspaceId, dept, folders: tail, slug };
}

export function buildCtxUri(parts: ParsedCtxUri): string {
  const { workspaceId, dept, folders, slug } = parts;
  for (const seg of [workspaceId, dept, slug, ...folders]) {
    if (!seg || seg.includes("/")) {
      throw new Error(`invalid segment for ctx uri: ${JSON.stringify(seg)}`);
    }
  }
  const middle = folders.length > 0 ? `${dept}/${folders.join("/")}/${slug}` : `${dept}/${slug}`;
  return `${PROTOCOL}${workspaceId}/${middle}`;
}

export function tryParseCtxUri(uri: string): ParsedCtxUri | null {
  try {
    return parseCtxUri(uri);
  } catch {
    return null;
  }
}
