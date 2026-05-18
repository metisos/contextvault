// Backend-agnostic catalog aggregator.
//
// Takes raw data (artifact cards, edges, folder metadata) and produces the
// hierarchical WorkspaceCatalog / DepartmentCatalog / FolderCatalog shapes.
// Both SqliteStorageProvider and MongoStorageProvider use this — they only
// differ in HOW they fetch the raw data (SQLite JOIN vs Mongo $lookup).
//
// This file is identical in spirit to the build* functions in proto/src/catalog.ts,
// but takes data as arguments instead of querying SQLite directly. The legacy
// build* functions in catalog.ts call into this for the aggregation step.

import { parseUri } from "../types.js";
import type {
  ArtifactCardData,
  WorkspaceCatalog,
  DeptCatalog,
  FolderCatalog,
  WorkspaceCatalogMeta,
} from "./types.js";
import type { Edge } from "../types.js";

interface ArtifactCard {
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

function pathSegments(uri: string): { dept: string; folders: string[]; slug: string } {
  const parsed = parseUri(uri);
  const segments = parsed.id.split("/");
  return { dept: parsed.domain, folders: segments.slice(0, -1), slug: segments[segments.length - 1] ?? "" };
}

function buildEdgeIndex(edges: Edge[]) {
  const idx = new Map<string, ArtifactCard["edges"]>();
  const get = (uri: string) => {
    let e = idx.get(uri);
    if (!e) { e = { outbound: [], inbound: [] }; idx.set(uri, e); }
    return e;
  };
  for (const e of edges) {
    get(e.source_uri).outbound.push({ type: e.edge_type, target_uri: e.target_uri });
    get(e.target_uri).inbound.push({ type: e.edge_type, source_uri: e.source_uri });
  }
  return idx;
}

function makeCard(a: ArtifactCardData, edges: ArtifactCard["edges"]): ArtifactCard {
  return {
    uri: a.uri,
    name: a.name,
    headline: a.headline,
    first_paragraph: a.first_paragraph,
    doc_kind: a.doc_kind ?? "document",
    word_count: a.word_count,
    content_type: a.content_type,
    head_version: a.head_version,
    byte_count: a.byte_count,
    created_at: a.created_at,
    updated_at: a.updated_version_created_at,
    edges,
  };
}

interface FolderMetaSlim {
  description: string | null;
  owner_actor: string | null;
}

export function buildWorkspaceCatalogFromData(
  orgId: string,
  workspace: WorkspaceCatalogMeta,
  artifacts: ArtifactCardData[],
  edges: Edge[],
  folderMeta: Map<string, FolderMetaSlim>,
): WorkspaceCatalog {
  const deptStats = new Map<string, { artifact_count: number; folders: Set<string> }>();
  for (const a of artifacts) {
    const { dept, folders } = pathSegments(a.uri);
    let stat = deptStats.get(dept);
    if (!stat) { stat = { artifact_count: 0, folders: new Set() }; deptStats.set(dept, stat); }
    stat.artifact_count++;
    if (folders.length > 0) stat.folders.add(folders[0]);
  }
  const departments = [...deptStats.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, stat]) => {
      const meta = folderMeta.get(name);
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

export function buildDeptCatalogFromData(
  orgId: string,
  dept: string,
  artifacts: ArtifactCardData[],
  edges: Edge[],
  folderMeta: Map<string, FolderMetaSlim>,
): DeptCatalog {
  const inDept = artifacts.filter((a) => pathSegments(a.uri).dept === dept);
  const visibleUris = new Set(inDept.map((a) => a.uri));
  const scopedEdges = edges.filter((e) => visibleUris.has(e.source_uri) && visibleUris.has(e.target_uri));
  const edgeIndex = buildEdgeIndex(scopedEdges);

  const folderStats = new Map<string, { artifact_count: number; subfolders: Set<string> }>();
  const direct: ArtifactCardData[] = [];
  for (const a of inDept) {
    const { folders } = pathSegments(a.uri);
    if (folders.length === 0) { direct.push(a); continue; }
    const top = folders[0];
    let stat = folderStats.get(top);
    if (!stat) { stat = { artifact_count: 0, subfolders: new Set() }; folderStats.set(top, stat); }
    stat.artifact_count++;
    if (folders.length > 1) stat.subfolders.add(folders[1]);
  }
  const folders = [...folderStats.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, stat]) => {
      const fullPath = `${dept}/${name}`;
      const meta = folderMeta.get(fullPath);
      const out: DeptCatalog["folders"][number] = {
        path: fullPath, name,
        artifact_count: stat.artifact_count,
        subfolder_count: stat.subfolders.size,
      };
      if (meta?.description) out.description = meta.description;
      return out;
    });

  const deptMeta = folderMeta.get(dept);
  const metadata: DeptCatalog["metadata"] = { artifact_count: inDept.length, folder_count: folders.length };
  if (deptMeta?.description) metadata.description = deptMeta.description;
  if (deptMeta?.owner_actor) metadata.owner_actor = deptMeta.owner_actor;

  return {
    org_id: orgId,
    dept,
    generated_at: new Date().toISOString(),
    metadata,
    folders,
    artifacts: direct.map((a) => makeCard(a, edgeIndex.get(a.uri) ?? { outbound: [], inbound: [] })),
  };
}

export function buildFolderCatalogFromData(
  orgId: string,
  folderPath: string,
  artifacts: ArtifactCardData[],
  edges: Edge[],
  folderMeta: Map<string, FolderMetaSlim>,
): FolderCatalog | null {
  const segments = folderPath.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  const dept = segments[0];
  const folderChain = segments.slice(1);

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
  const scopedEdges = edges.filter((e) => visibleUris.has(e.source_uri) && visibleUris.has(e.target_uri));
  const edgeIndex = buildEdgeIndex(scopedEdges);

  const direct: ArtifactCardData[] = [];
  const subfolderStats = new Map<string, number>();
  for (const a of matches) {
    const p = pathSegments(a.uri);
    const rest = p.folders.slice(folderChain.length);
    if (rest.length === 0) direct.push(a);
    else {
      const next = rest[0];
      subfolderStats.set(next, (subfolderStats.get(next) ?? 0) + 1);
    }
  }
  const subfolders = [...subfolderStats.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, count]) => {
      const fullPath = `${folderPath}/${name}`;
      const meta = folderMeta.get(fullPath);
      const out: FolderCatalog["subfolders"][number] = {
        path: fullPath, name, artifact_count: count,
      };
      if (meta?.description) out.description = meta.description;
      return out;
    });

  const folderMetaRow = folderMeta.get(folderPath);
  const metadata: FolderCatalog["metadata"] = {
    artifact_count: matches.length,
    direct_artifact_count: direct.length,
  };
  if (folderMetaRow?.description) metadata.description = folderMetaRow.description;
  if (folderMetaRow?.owner_actor) metadata.owner_actor = folderMetaRow.owner_actor;

  return {
    org_id: orgId,
    folder_path: folderPath,
    generated_at: new Date().toISOString(),
    metadata,
    subfolders,
    artifacts: direct.map((a) => makeCard(a, edgeIndex.get(a.uri) ?? { outbound: [], inbound: [] })),
  };
}
