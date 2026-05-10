// YAML front-matter + markdown body serialization.
// Ported from the Phase 1 filesystem.py (PyYAML settings:
//   default_flow_style=None, sort_keys=True, allow_unicode=True, width=200).
// js-yaml equivalents chosen to produce byte-compatible-enough output:
//   flowLevel: -1 is block-style; we pick per-field flow style below.

import yaml from "js-yaml";

export interface NodeMeta {
  title: string;
  tags?: string[];
  schema?: string;
  content_type?: string;
  [k: string]: unknown;
}

export interface ParsedNode {
  meta: NodeMeta;
  body: string;
}

const FENCE = "---\n";

export function serializeNode(meta: NodeMeta, body: string): string {
  const head = yaml.dump(meta, {
    sortKeys: true,
    lineWidth: 200,
    flowLevel: -1,
    noRefs: true,
    quotingType: "'",
  });
  const normalizedBody = body.endsWith("\n") ? body : body + "\n";
  return FENCE + head + FENCE + normalizedBody;
}

export function parseNode(raw: string): ParsedNode {
  if (!raw.startsWith(FENCE)) {
    return { meta: { title: "(untitled)" }, body: raw };
  }
  const rest = raw.slice(FENCE.length);
  const close = rest.indexOf("\n" + FENCE.trimEnd() + "\n");
  if (close === -1) {
    return { meta: { title: "(untitled)" }, body: raw };
  }
  const yamlPart = rest.slice(0, close + 1);
  const body = rest.slice(close + 1 + FENCE.length);
  const meta = (yaml.load(yamlPart) as NodeMeta) ?? { title: "(untitled)" };
  return { meta, body };
}
