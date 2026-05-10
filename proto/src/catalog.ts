// Hierarchical catalog synthesizers. Workspace → dept → folder → doc.
// Each level returns only the next level's index, with light metadata.
//
// Three callable surfaces:
//   buildWorkspaceCatalog(db, orgId, actorId, workspace)     → WorkspaceCatalog
//   buildDeptCatalog(db, orgId, actorId, dept)               → DepartmentCatalog
//   buildFolderCatalog(db, orgId, actorId, folderPath)       → FolderCatalog
//
// The HTTP routes (`routes/catalog.ts`) wrap these. The chat agent calls them
// directly (no HTTP hop) when assembling its system prompt.

import type { Database } from "better-sqlite3";
import { can } from "./permissions.js";
import { parseUri } from "./types.js";
import { extractMetadata } from "./extract_metadata.js";

export interface WorkspaceCatalog {
  org_id: string;
  generated_at: string;
  workspace: {
    name: string;
    description?: string;
    aboutMission?: string;
    voiceConventions?: string;
    glossary?: string;
    extraMarkdown?: string;
  };
  artifact_count: number;
  edge_count: number;
  departments: Array<{
    name: string;
    description?: string;
    artifact_count: number;
    folder_count: number;
  }>;
}

export interface DepartmentCatalog {
  org_id: string;
  dept: string;
  generated_at: string;
  metadata: {
    description?: string;
    owner_actor?: string;
    artifact_count: number;
    folder_count: number;
  };
  folders: Array<{
    path: string;
    name: string;
    description?: string;
    artifact_count: number;
    subfolder_count: number;
  }>;
  artifacts: ArtifactCard[];
}

export interface FolderCatalog {
  org_id: string;
  folder_path: string;
  generated_at: string;
  metadata: {
    description?: string;
    owner_actor?: string;
    artifact_count: number;
    direct_artifact_count: number;
  };
  subfolders: Array<{
    path: string;
    name: string;
    description?: string;
    artifact_count: number;
  }>;
  artifacts: ArtifactCard[];
}

export interface ArtifactCard {
  uri: string;
  name: string;
  headline: string | null;
  first_paragraph: string | null;
  doc_kind: string;
  word_count: number | null;
  content_type: string;
  head_version: number;
  byte_count: number;
  created_at: string;
  updated_at: string;
  edges: {
    outbound: Array<{ type: string; target_uri: string }>;
    inbound: Array<{ type: string; source_uri: string }>;
  };
}

// ---- Internal helpers ---------------------------------------------------

interface ArtifactWithMeta {
  uri: string;
  name: string;
  content_type: string;
  head_version: number;
  created_at: string;
  updated_version_created_at: string;
  byte_count: number;
  headline: string | null;
  first_paragraph: string | null;
  word_count: number | null;
  doc_kind: string | null;
}

function loadArtifactsForOrg(
  db: Database,
  orgId: string,
  actorId: string,
): ArtifactWithMeta[] {
  const prefix = `ctx://${orgId}/`;
  const rows = db
    .prepare(
      `SELECT
         a.uri, a.name, a.content_type, a.head_version, a.created_at,
         v.version,
         v.created_at AS updated_version_created_at,
         v.content_bytes AS byte_count,
         v.text_extract,
         v.headline, v.first_paragraph, v.word_count, v.doc_kind
       FROM artifacts a
       JOIN versions v ON v.uri = a.uri AND v.version = a.head_version
       WHERE a.deleted_at IS NULL AND a.uri LIKE ?
       ORDER BY a.uri ASC`,
    )
    .all(prefix + "%") as Array<ArtifactWithMeta & { version: number; text_extract: string | null }>;

  const visible = rows.filter((row) => can({ db }, actorId, row.uri, "read").allowed);

  // Lazy backfill: pre-V4 artifacts have NULL metadata. Synthesize from
  // text_extract (if present) or text/* blobs and persist for next time.
  // Cheap (<5ms per artifact) so it's safe in the catalog read path.
  const backfillStmt = db.prepare(
    `UPDATE versions SET headline = ?, first_paragraph = ?, word_count = ?, doc_kind = ?
     WHERE uri = ? AND version = ?`,
  );
  for (const row of visible) {
    if (
      row.headline == null &&
      row.first_paragraph == null &&
      row.doc_kind == null &&
      row.text_extract != null
    ) {
      try {
        const meta = extractMetadata(row.text_extract, row.content_type, row.name);
        backfillStmt.run(
          meta.headline,
          meta.first_paragraph,
          meta.word_count,
          meta.doc_kind,
          row.uri,
          row.version,
        );
        row.headline = meta.headline;
        row.first_paragraph = meta.first_paragraph;
        row.word_count = meta.word_count;
        row.doc_kind = meta.doc_kind;
      } catch {
        // best-effort — leave nulls if extraction throws
      }
    } else if (
      row.doc_kind == null
    ) {
      // No text but we can still classify by filename + content_type
      try {
        const meta = extractMetadata(null, row.content_type, row.name);
        backfillStmt.run(
          meta.headline,
          meta.first_paragraph,
          meta.word_count,
          meta.doc_kind,
          row.uri,
          row.version,
        );
        row.doc_kind = meta.doc_kind;
      } catch {
        /* ignore */
      }
    }
  }
  return visible;
}

function loadEdgesForOrg(
  db: Database,
  orgId: string,
  visibleUris: Set<string>,
): Array<{ source_uri: string; target_uri: string; edge_type: string }> {
  const prefix = `ctx://${orgId}/`;
  const rows = db
    .prepare(
      `SELECT source_uri, target_uri, edge_type FROM edges
       WHERE source_uri LIKE ? AND target_uri LIKE ?`,
    )
    .all(prefix + "%", prefix + "%") as Array<{
    source_uri: string;
    target_uri: string;
    edge_type: string;
  }>;
  return rows.filter((e) => visibleUris.has(e.source_uri) && visibleUris.has(e.target_uri));
}

function loadFolderMetadata(
  db: Database,
  orgId: string,
): Map<string, { description: string | null; owner_actor: string | null }> {
  const map = new Map<string, { description: string | null; owner_actor: string | null }>();
  const rows = db
    .prepare(
      `SELECT folder_path, description, owner_actor FROM folder_metadata WHERE org_id = ?`,
    )
    .all(orgId) as Array<{ folder_path: string; description: string | null; owner_actor: string | null }>;
  for (const r of rows) {
    map.set(r.folder_path, { description: r.description, owner_actor: r.owner_actor });
  }
  return map;
}

function pathSegments(uri: string): { dept: string; folders: string[]; slug: string } {
  // Reuses parseUri but normalizes: orgs/foo/bar/baz/file.txt → dept=orgs, folders=[bar,baz], slug=file.txt
  // Wait — parseUri returns {org, domain, id} where id is `bar/baz/file.txt`. Let me redo.
  const parsed = parseUri(uri);
  const segments = parsed.id.split("/");
  return {
    dept: parsed.domain,
    folders: segments.slice(0, -1),
    slug: segments[segments.length - 1] ?? "",
  };
}

function makeCard(
  art: ArtifactWithMeta,
  edgesForUri: { outbound: Array<{ type: string; target_uri: string }>; inbound: Array<{ type: string; source_uri: string }> },
): ArtifactCard {
  return {
    uri: art.uri,
    name: art.name,
    headline: art.headline,
    first_paragraph: art.first_paragraph,
    doc_kind: art.doc_kind ?? "document",
    word_count: art.word_count,
    content_type: art.content_type,
    head_version: art.head_version,
    byte_count: art.byte_count,
    created_at: art.created_at,
    updated_at: art.updated_version_created_at,
    edges: edgesForUri,
  };
}

// Build the per-uri edge index once; reused across all three catalog builders.
function buildEdgeIndex(
  edges: Array<{ source_uri: string; target_uri: string; edge_type: string }>,
): Map<string, { outbound: Array<{ type: string; target_uri: string }>; inbound: Array<{ type: string; source_uri: string }> }> {
  const idx = new Map<
    string,
    { outbound: Array<{ type: string; target_uri: string }>; inbound: Array<{ type: string; source_uri: string }> }
  >();
  function get(uri: string) {
    let entry = idx.get(uri);
    if (!entry) {
      entry = { outbound: [], inbound: [] };
      idx.set(uri, entry);
    }
    return entry;
  }
  for (const e of edges) {
    get(e.source_uri).outbound.push({ type: e.edge_type, target_uri: e.target_uri });
    get(e.target_uri).inbound.push({ type: e.edge_type, source_uri: e.source_uri });
  }
  return idx;
}

// ---- Workspace-level catalog --------------------------------------------

export function buildWorkspaceCatalog(
  db: Database,
  orgId: string,
  actorId: string,
  workspace: WorkspaceCatalog["workspace"],
): WorkspaceCatalog {
  const artifacts = loadArtifactsForOrg(db, orgId, actorId);
  const visibleUris = new Set(artifacts.map((a) => a.uri));
  const edges = loadEdgesForOrg(db, orgId, visibleUris);
  const fmd = loadFolderMetadata(db, orgId);

  // Aggregate by dept
  const deptStats = new Map<string, { artifact_count: number; folders: Set<string> }>();
  for (const art of artifacts) {
    const { dept, folders } = pathSegments(art.uri);
    let stat = deptStats.get(dept);
    if (!stat) {
      stat = { artifact_count: 0, folders: new Set() };
      deptStats.set(dept, stat);
    }
    stat.artifact_count++;
    if (folders.length > 0) stat.folders.add(folders[0]);
  }

  const departments = Array.from(deptStats.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, stat]) => {
      const meta = fmd.get(name);
      const out: WorkspaceCatalog["departments"][number] = {
        name,
        artifact_count: stat.artifact_count,
        folder_count: stat.folders.size,
      };
      if (meta?.description) out.description = meta.description;
      return out;
    });

  return {
    org_id: orgId,
    generated_at: new Date().toISOString(),
    workspace,
    artifact_count: artifacts.length,
    edge_count: edges.length,
    departments,
  };
}

// ---- Department-level catalog -------------------------------------------

export function buildDeptCatalog(
  db: Database,
  orgId: string,
  actorId: string,
  dept: string,
): DepartmentCatalog {
  const artifacts = loadArtifactsForOrg(db, orgId, actorId);
  const inDept = artifacts.filter((a) => pathSegments(a.uri).dept === dept);
  const visibleUris = new Set(inDept.map((a) => a.uri));
  const edges = loadEdgesForOrg(db, orgId, visibleUris);
  const edgeIndex = buildEdgeIndex(edges);
  const fmd = loadFolderMetadata(db, orgId);

  // Folders directly under this dept (one segment after dept)
  const folderStats = new Map<string, { artifact_count: number; subfolders: Set<string> }>();
  const directArtifacts: ArtifactWithMeta[] = [];

  for (const art of inDept) {
    const { folders } = pathSegments(art.uri);
    if (folders.length === 0) {
      directArtifacts.push(art);
      continue;
    }
    const topFolder = folders[0];
    let stat = folderStats.get(topFolder);
    if (!stat) {
      stat = { artifact_count: 0, subfolders: new Set() };
      folderStats.set(topFolder, stat);
    }
    stat.artifact_count++;
    if (folders.length > 1) stat.subfolders.add(folders[1]);
  }

  const folders = Array.from(folderStats.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, stat]) => {
      const fullPath = `${dept}/${name}`;
      const meta = fmd.get(fullPath);
      const out: DepartmentCatalog["folders"][number] = {
        path: fullPath,
        name,
        artifact_count: stat.artifact_count,
        subfolder_count: stat.subfolders.size,
      };
      if (meta?.description) out.description = meta.description;
      return out;
    });

  const deptMeta = fmd.get(dept);
  const metadata: DepartmentCatalog["metadata"] = {
    artifact_count: inDept.length,
    folder_count: folders.length,
  };
  if (deptMeta?.description) metadata.description = deptMeta.description;
  if (deptMeta?.owner_actor) metadata.owner_actor = deptMeta.owner_actor;

  return {
    org_id: orgId,
    dept,
    generated_at: new Date().toISOString(),
    metadata,
    folders,
    artifacts: directArtifacts.map((a) =>
      makeCard(a, edgeIndex.get(a.uri) ?? { outbound: [], inbound: [] }),
    ),
  };
}

// ---- Folder-level catalog -----------------------------------------------

export function buildFolderCatalog(
  db: Database,
  orgId: string,
  actorId: string,
  folderPath: string,
): FolderCatalog | null {
  // folderPath is "dept" or "dept/folder/sub..."
  const segments = folderPath.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  const dept = segments[0];
  const folderChain = segments.slice(1);

  const artifacts = loadArtifactsForOrg(db, orgId, actorId);
  // Match any artifact whose URI prefix matches dept/folderChain
  const matches = artifacts.filter((a) => {
    const p = pathSegments(a.uri);
    if (p.dept !== dept) return false;
    if (folderChain.length > p.folders.length) return false;
    for (let i = 0; i < folderChain.length; i++) {
      if (p.folders[i] !== folderChain[i]) return false;
    }
    return true;
  });

  const visibleUris = new Set(matches.map((a) => a.uri));
  const edges = loadEdgesForOrg(db, orgId, visibleUris);
  const edgeIndex = buildEdgeIndex(edges);
  const fmd = loadFolderMetadata(db, orgId);

  // Direct children of this folder
  const directArtifacts: ArtifactWithMeta[] = [];
  const subfolderStats = new Map<string, number>();

  for (const art of matches) {
    const p = pathSegments(art.uri);
    // Strip the folder prefix; what's left is the artifact's path under this folder
    const rest = p.folders.slice(folderChain.length); // remaining folders past the prefix
    if (rest.length === 0) {
      directArtifacts.push(art);
    } else {
      const next = rest[0];
      subfolderStats.set(next, (subfolderStats.get(next) ?? 0) + 1);
    }
  }

  const subfolders = Array.from(subfolderStats.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, count]) => {
      const fullPath = `${folderPath}/${name}`;
      const meta = fmd.get(fullPath);
      const out: FolderCatalog["subfolders"][number] = {
        path: fullPath,
        name,
        artifact_count: count,
      };
      if (meta?.description) out.description = meta.description;
      return out;
    });

  const folderMeta = fmd.get(folderPath);
  const metadata: FolderCatalog["metadata"] = {
    artifact_count: matches.length,
    direct_artifact_count: directArtifacts.length,
  };
  if (folderMeta?.description) metadata.description = folderMeta.description;
  if (folderMeta?.owner_actor) metadata.owner_actor = folderMeta.owner_actor;

  return {
    org_id: orgId,
    folder_path: folderPath,
    generated_at: new Date().toISOString(),
    metadata,
    subfolders,
    artifacts: directArtifacts.map((a) =>
      makeCard(a, edgeIndex.get(a.uri) ?? { outbound: [], inbound: [] }),
    ),
  };
}

// ---- Workspace-shaped server-side cache ---------------------------------
//
// Keyed on (org_id, actor_id, level, path). Invalidated by the daemon's
// EventBus when relevant change events fire. TTL ceiling at 5 min as a
// defense-in-depth against missed invalidations.

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 2000;

type CacheLevel = "workspace" | "dept" | "folder";

export class CatalogCache {
  private cache = new Map<string, CacheEntry<unknown>>();

  private key(orgId: string, actorId: string, level: CacheLevel, path: string): string {
    return `${orgId}|${actorId}|${level}|${path}`;
  }

  get<T>(orgId: string, actorId: string, level: CacheLevel, path: string): T | undefined {
    const k = this.key(orgId, actorId, level, path);
    const entry = this.cache.get(k);
    if (!entry) return undefined;
    if (entry.expiresAt < Date.now()) {
      this.cache.delete(k);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(orgId: string, actorId: string, level: CacheLevel, path: string, value: T): void {
    if (this.cache.size >= MAX_ENTRIES) {
      // simple LRU-ish: drop the oldest 10% of entries by insertion order
      const drop = Math.floor(MAX_ENTRIES * 0.1);
      const keys = Array.from(this.cache.keys()).slice(0, drop);
      for (const k of keys) this.cache.delete(k);
    }
    this.cache.set(this.key(orgId, actorId, level, path), {
      value,
      expiresAt: Date.now() + TTL_MS,
    });
  }

  // Bulk invalidation. Called by the SSE bus listener on relevant events.
  invalidateOrg(orgId: string): void {
    const prefix = `${orgId}|`;
    for (const k of this.cache.keys()) {
      if (k.startsWith(prefix)) this.cache.delete(k);
    }
  }

  size(): number {
    return this.cache.size;
  }
}
