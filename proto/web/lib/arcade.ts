// Arcade.dev client wrapper + per-org connector storage.
//
// Connectors are stored as Firestore subdocs under each workspace:
//
//   workspaces/{orgId}/connectors/{type}    e.g. type = "google_drive"
//
// Per-org (not per-user) is intentional: the workspace owner connects the
// company's Drive once, then anyone in the workspace can use it for imports.
// Arcade's OAuth tokens are scoped to a `user_id` — we use the OWNER's email
// (recorded as `arcadeUserId`) for every Arcade call from this org, so all
// org members effectively share the owner's connection.

import "server-only";
import Arcade from "@arcadeai/arcadejs";
import { adminDb } from "./firebase-admin";

const ARCADE_API_KEY = process.env.ARCADE_API_KEY;

let client: Arcade | null = null;

export function arcade(): Arcade {
  if (client) return client;
  if (!ARCADE_API_KEY) {
    throw new Error("ARCADE_API_KEY not configured");
  }
  client = new Arcade({ apiKey: ARCADE_API_KEY });
  return client;
}

export type ConnectorType = "google_drive";

export interface OrgConnector {
  type: ConnectorType;
  /** The Arcade user_id this connector is bound to (owner's email).
   * All Arcade calls from this org pass this as user_id. */
  arcadeUserId: string;
  /** Firebase uid that initiated the connection — typically the org owner. */
  connectedBy: string;
  /** Human display name of the user who connected, for the UI. */
  connectedByName?: string;
  status: "connected" | "expired" | "pending";
  connectedAt: string;
}

// ── Firestore CRUD ─────────────────────────────────────────────────────────

export async function listOrgConnectors(orgId: string): Promise<OrgConnector[]> {
  const snap = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("connectors")
    .get();
  return snap.docs.map((d) => shapeConnector(d.id, d.data()));
}

export async function getOrgConnector(
  orgId: string,
  type: ConnectorType,
): Promise<OrgConnector | null> {
  const doc = await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("connectors")
    .doc(type)
    .get();
  if (!doc.exists) return null;
  return shapeConnector(doc.id, doc.data()!);
}

export async function setOrgConnector(
  orgId: string,
  c: OrgConnector,
): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("connectors")
    .doc(c.type)
    .set(c, { merge: true });
}

export async function deleteOrgConnector(
  orgId: string,
  type: ConnectorType,
): Promise<void> {
  await adminDb()
    .collection("workspaces")
    .doc(orgId)
    .collection("connectors")
    .doc(type)
    .delete();
}

function shapeConnector(id: string, data: FirebaseFirestore.DocumentData): OrgConnector {
  return {
    type: id as ConnectorType,
    arcadeUserId: data.arcadeUserId ?? "",
    connectedBy: data.connectedBy ?? "",
    connectedByName: data.connectedByName ?? undefined,
    status: data.status ?? "connected",
    connectedAt:
      typeof data.connectedAt === "string"
        ? data.connectedAt
        : data.connectedAt?.toDate?.().toISOString() ?? new Date().toISOString(),
  };
}

// ── Arcade tool exec helpers (Drive) ──────────────────────────────────────

export interface ArcadeAuthResult {
  authorized: boolean;
  authUrl?: string;
  authId?: string;
}

export async function checkAuth(
  toolName: string,
  arcadeUserId: string,
): Promise<ArcadeAuthResult> {
  const r = await arcade().tools.authorize({
    tool_name: toolName,
    user_id: arcadeUserId,
  });
  if (r.status === "completed") return { authorized: true };
  return { authorized: false, authUrl: r.url, authId: r.id };
}

export async function authStatus(authId: string): Promise<"completed" | "pending" | "failed"> {
  const r = await arcade().auth.status({ id: authId });
  return r.status as "completed" | "pending" | "failed";
}

interface ArcadeToolResult<T = unknown> {
  ok: boolean;
  output?: T;
  needsAuth?: boolean;
  authUrl?: string;
  error?: string;
}

export async function execTool<T = unknown>(
  toolName: string,
  input: Record<string, unknown>,
  arcadeUserId: string,
): Promise<ArcadeToolResult<T>> {
  // Auth-check first; surface the authUrl so callers can prompt the owner to reconnect.
  const auth = await checkAuth(toolName, arcadeUserId);
  if (!auth.authorized) {
    return { ok: false, needsAuth: true, authUrl: auth.authUrl, error: "needs_authorization" };
  }
  try {
    const r = await arcade().tools.execute({
      tool_name: toolName,
      input,
      user_id: arcadeUserId,
    });
    // Arcade SDK wraps actual data in output.value; unwrap for callers.
    const raw = r.output as { value?: unknown } | undefined;
    const output = (raw && "value" in raw ? raw.value : raw) as T;
    return { ok: true, output };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

// Drive-specific shapes (subset of what Arcade's GoogleDrive tools return).
// Field names match the Drive API: id, name, mimeType, parents, etc.
export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  size?: number | string;
  modifiedTime?: string;
  webViewLink?: string;
  isFolder?: boolean;
}

// Browse a folder. Arcade's `GoogleDrive.ListFiles` (used by older agentpattern
// code) was retired — we use `SearchFiles` with a wildcard query + the optional
// `folder_path_or_id` to scope to a specific folder. When folderId is undefined
// we list "My Drive" root.
export async function listDrive(
  arcadeUserId: string,
  folderId?: string,
): Promise<ArcadeToolResult<{ files: DriveFile[] }>> {
  // SearchFiles requires `query` — empty-string is rejected by some Drive
  // backends, so we send a wildcard MIME-type filter that effectively
  // lists everything (Arcade's tool builds a Drive query string for us).
  const input: Record<string, unknown> = { query: "*", limit: 200 };
  if (folderId) input.folder_path_or_id = folderId;
  return execTool<{ files: DriveFile[] }>(
    "GoogleDrive.SearchFiles",
    input,
    arcadeUserId,
  );
}

export async function searchDrive(
  arcadeUserId: string,
  query: string,
  maxResults = 50,
): Promise<ArcadeToolResult<{ files: DriveFile[] }>> {
  return execTool<{ files: DriveFile[] }>(
    "GoogleDrive.SearchFiles",
    { query, limit: maxResults },
    arcadeUserId,
  );
}

export async function downloadDriveFile(
  arcadeUserId: string,
  fileId: string,
): Promise<ArcadeToolResult<unknown>> {
  // Arcade renamed `file_id` → `file_path_or_id`. Passing the bare file id
  // works (it accepts either a path or an id).
  return execTool(
    "GoogleDrive.DownloadFile",
    { file_path_or_id: fileId },
    arcadeUserId,
  );
}

/** Export a Google Doc as DocMD (markdown). Arcade's DownloadFile refuses
 * Google-native files; this tool fetches the doc body through Google's
 * Docs API and serializes it. Output: a markdown string. */
export async function exportGoogleDoc(
  arcadeUserId: string,
  documentId: string,
): Promise<ArcadeToolResult<string>> {
  return execTool<string>(
    "GoogleDocs.GetDocumentAsDocmd",
    { document_id: documentId },
    arcadeUserId,
  );
}

/** Export a Google Sheet (first sheet, up to ~10k cells) as JSON. Returns
 * the cell-grid object from Google's Sheets API. We render to CSV
 * downstream so the daemon stores it as text/csv. */
export async function exportGoogleSheet(
  arcadeUserId: string,
  spreadsheetId: string,
): Promise<ArcadeToolResult<unknown>> {
  return execTool(
    "GoogleSheets.GetSpreadsheet",
    {
      spreadsheet_id: spreadsheetId,
      // Pull a reasonably-sized window. For most knowledge-work sheets
      // this captures everything; for huge data sheets the user
      // probably wants to keep them in Sheets anyway.
      max_rows: 5000,
      max_cols: 100,
    },
    arcadeUserId,
  );
}

// Arcade's OAuth grants `drive.file` scope — narrow per-file access. The app
// can only see files the user explicitly grants through Google's Picker UI.
// This returns the Picker URL the user opens to grant access; once they close
// the picker, the picked files become visible to subsequent SearchFiles calls.
export async function getDrivePickerUrl(
  arcadeUserId: string,
): Promise<ArcadeToolResult<{ url: string; llm_instructions?: string }>> {
  return execTool<{ url: string; llm_instructions?: string }>(
    "GoogleDrive.GenerateGoogleFilePickerUrl",
    {},
    arcadeUserId,
  );
}
