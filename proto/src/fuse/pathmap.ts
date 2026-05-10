// Path <-> ctx:// URI translation for the FUSE mount.
// Mount layout (single-org per mount):
//   /                          -> list of domains
//   /engineering/              -> artifacts under ctx://{org}/engineering/*
//   /engineering/auth.md       -> ctx://{org}/engineering/auth

const EXT_FOR_CT: Record<string, string> = {
  "text/markdown": ".md",
  "text/plain": ".txt",
  "application/json": ".json",
  "text/html": ".html",
  "text/x-python": ".py",
  "text/yaml": ".yaml",
  "application/x-yaml": ".yaml",
};

const CT_FOR_EXT: Record<string, string> = {
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".html": "text/html",
  ".py": "text/x-python",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
};

export function extForContentType(ct: string): string {
  return EXT_FOR_CT[ct] ?? "";
}

export function contentTypeForExt(ext: string): string {
  return CT_FOR_EXT[ext.toLowerCase()] ?? "application/octet-stream";
}

export function parseFusePath(p: string): { kind: "root" } | { kind: "domain"; domain: string } | { kind: "file"; domain: string; id: string; ext: string } {
  if (p === "/" || p === "") return { kind: "root" };
  const parts = p.replace(/^\/+/, "").split("/");
  if (parts.length === 1) return { kind: "domain", domain: parts[0] };
  const domain = parts[0];
  const last = parts[parts.length - 1];
  const dotIdx = last.lastIndexOf(".");
  const ext = dotIdx >= 0 ? last.slice(dotIdx) : "";
  const baseLast = dotIdx >= 0 ? last.slice(0, dotIdx) : last;
  const idParts = [...parts.slice(1, -1), baseLast];
  return { kind: "file", domain, id: idParts.join("/"), ext };
}

export function buildUri(org: string, domain: string, id: string): string {
  return `ctx://${org}/${domain}/${id}`;
}

export function fusePathForArtifact(uri: string, contentType: string, org: string): string | null {
  const m = uri.match(/^ctx:\/\/([^/]+)\/([^/]+)\/(.+)$/);
  if (!m || m[1] !== org) return null;
  return `/${m[2]}/${m[3]}${extForContentType(contentType)}`;
}

export function isHiddenPath(p: string): boolean {
  // macOS/Linux noise we can short-circuit to ENOENT
  const base = p.split("/").pop() ?? "";
  if (base.startsWith("._") || base === ".DS_Store") return true;
  if (base === ".hidden" || base === ".Trash" || base === ".Trashes") return true;
  return false;
}
