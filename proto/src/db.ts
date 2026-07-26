import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function openDb(path: string): Database.Database {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  initSchema(db);
  migrateToV2(db);
  migrateToV3(db);
  migrateToV4(db);
  migrateToV5(db);
  migrateToV6(db);
  migrateToV7(db);
  migrateToV8(db);
  return db;
}

// V8: semantic layer for the SQLite path. `embedding` holds a 768-dim
// L2-normalized Float32Array as little-endian bytes (see storage/sqlite/
// embedding_blob.ts); `semantic_text` is the exact string that was embedded,
// used to detect staleness (re-embed when the doc text changes). Both nullable —
// NULL means "not (yet) embedded" and the doc simply doesn't participate in the
// vector lane. No index: retrieval is an in-process linear cosine scan, the
// same deliberate decision as the Mongo path (see ROSETTA Gotchas re: AVS).
function migrateToV8(db: Database.Database): void {
  const v = db.pragma("user_version", { simple: true }) as number;
  if (v >= 8) return;
  const vcols = db.pragma("table_info(versions)") as Array<{ name: string }>;
  const vpresent = new Set(vcols.map((c) => c.name));
  if (!vpresent.has("embedding"))     db.exec(`ALTER TABLE versions ADD COLUMN embedding BLOB`);
  if (!vpresent.has("semantic_text")) db.exec(`ALTER TABLE versions ADD COLUMN semantic_text TEXT`);
  db.pragma("user_version = 8");
}

// V7: USC primitive fields on versions + artifacts.updated_at. Nullable
// additions; legacy rows continue to work. Phase 4 of
// PLAN_usc_as_cv_substrate.md backfills the USC fields from existing metadata.
// updated_at backfills to created_at for legacy artifacts; new writes set it
// to the latest version's created_at via commitWrite.
function migrateToV7(db: Database.Database): void {
  const v = db.pragma("user_version", { simple: true }) as number;
  if (v >= 7) return;
  // versions: USC tuple fields
  const vcols = db.pragma("table_info(versions)") as Array<{ name: string }>;
  const vpresent = new Set(vcols.map((c) => c.name));
  if (!vpresent.has("usc_spatial_s"))      db.exec(`ALTER TABLE versions ADD COLUMN usc_spatial_s TEXT`);
  if (!vpresent.has("usc_spatial_frame"))  db.exec(`ALTER TABLE versions ADD COLUMN usc_spatial_frame TEXT`);
  if (!vpresent.has("usc_spatial_sigma"))  db.exec(`ALTER TABLE versions ADD COLUMN usc_spatial_sigma REAL`);
  if (!vpresent.has("usc_temporal_t"))     db.exec(`ALTER TABLE versions ADD COLUMN usc_temporal_t TEXT`);
  if (!vpresent.has("usc_temporal_sigma")) db.exec(`ALTER TABLE versions ADD COLUMN usc_temporal_sigma REAL`);
  if (!vpresent.has("usc_provenance"))     db.exec(`ALTER TABLE versions ADD COLUMN usc_provenance TEXT`);
  if (!vpresent.has("usc_tier"))           db.exec(`ALTER TABLE versions ADD COLUMN usc_tier TEXT`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_versions_usc_tier ON versions(usc_tier)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_versions_usc_temporal_t ON versions(usc_temporal_t)`);
  // artifacts: updated_at (Phase 1.7 — artifacts carry their own modification time)
  const acols = db.pragma("table_info(artifacts)") as Array<{ name: string }>;
  if (!acols.some((c) => c.name === "updated_at")) {
    db.exec(`ALTER TABLE artifacts ADD COLUMN updated_at TEXT`);
    // Backfill: for legacy rows, updated_at = max(version.created_at) for that uri,
    // falling back to artifacts.created_at if no versions exist.
    db.exec(`
      UPDATE artifacts
         SET updated_at = COALESCE(
           (SELECT MAX(v.created_at) FROM versions v WHERE v.uri = artifacts.uri),
           artifacts.created_at
         )
       WHERE updated_at IS NULL
    `);
  }
  db.pragma("user_version = 7");
}

// V6: idempotency_keys — caches the response of a write request keyed on
// (actor_id, key) for 24h. Lets agents safely retry a POST/PUT/DELETE
// without creating duplicates when their original response was lost in
// transit. See proto/src/middleware/idempotency.ts.
function migrateToV6(db: Database.Database): void {
  const v = db.pragma("user_version", { simple: true }) as number;
  if (v >= 6) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      actor_id        TEXT NOT NULL,
      key             TEXT NOT NULL,
      method          TEXT NOT NULL,
      path            TEXT NOT NULL,
      response_status INTEGER NOT NULL,
      response_body   TEXT NOT NULL,
      created_at      TEXT NOT NULL,
      PRIMARY KEY (actor_id, key)
    );
    CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);
    PRAGMA user_version = 6;
  `);
}

// V5: FTS5 virtual table over artifact name + headline + first_paragraph +
// extracted text. Powers /search. Triggers keep it in sync with artifacts +
// versions on insert/update/delete.
function migrateToV5(db: Database.Database): void {
  const v = db.pragma("user_version", { simple: true }) as number;
  if (v >= 5) return;

  // External-content FTS5 — references rows in versions by rowid (the version
  // PK is composite, so we use a synthetic rowid column for each indexed row
  // by pivoting through artifacts.head_version).
  db.exec(`
    DROP TABLE IF EXISTS artifacts_fts;
    CREATE VIRTUAL TABLE artifacts_fts USING fts5(
      uri UNINDEXED,
      name,
      headline,
      first_paragraph,
      content,
      tokenize = 'porter unicode61'
    );
  `);

  // Backfill: index every current head version
  db.exec(`
    INSERT INTO artifacts_fts (uri, name, headline, first_paragraph, content)
    SELECT a.uri, a.name, COALESCE(v.headline, ''), COALESCE(v.first_paragraph, ''),
           COALESCE(v.text_extract, '')
    FROM artifacts a
    JOIN versions v ON v.uri = a.uri AND v.version = a.head_version
    WHERE a.deleted_at IS NULL;
  `);

  // Triggers — keep FTS in sync. Application code calls these implicitly via
  // INSERT/UPDATE/DELETE on artifacts/versions.
  db.exec(`
    -- New artifact: index its head version
    CREATE TRIGGER IF NOT EXISTS artifacts_fts_ai_artifact
      AFTER INSERT ON artifacts
    BEGIN
      INSERT INTO artifacts_fts (uri, name, headline, first_paragraph, content)
      SELECT NEW.uri, NEW.name, COALESCE(v.headline, ''), COALESCE(v.first_paragraph, ''),
             COALESCE(v.text_extract, '')
      FROM versions v
      WHERE v.uri = NEW.uri AND v.version = NEW.head_version;
    END;

    -- Artifact rename / head_version update / soft-delete: refresh the FTS row
    CREATE TRIGGER IF NOT EXISTS artifacts_fts_au_artifact
      AFTER UPDATE ON artifacts
    BEGIN
      DELETE FROM artifacts_fts WHERE uri = OLD.uri OR uri = NEW.uri;
      INSERT INTO artifacts_fts (uri, name, headline, first_paragraph, content)
      SELECT NEW.uri, NEW.name, COALESCE(v.headline, ''), COALESCE(v.first_paragraph, ''),
             COALESCE(v.text_extract, '')
      FROM versions v
      WHERE v.uri = NEW.uri AND v.version = NEW.head_version
        AND NEW.deleted_at IS NULL;
    END;

    -- Hard delete cascade
    CREATE TRIGGER IF NOT EXISTS artifacts_fts_ad_artifact
      AFTER DELETE ON artifacts
    BEGIN
      DELETE FROM artifacts_fts WHERE uri = OLD.uri;
    END;

    -- Version write (new version OR metadata backfill on existing one):
    -- if it's the head version, refresh the FTS row.
    CREATE TRIGGER IF NOT EXISTS artifacts_fts_ai_version
      AFTER INSERT ON versions
    BEGIN
      DELETE FROM artifacts_fts WHERE uri = NEW.uri;
      INSERT INTO artifacts_fts (uri, name, headline, first_paragraph, content)
      SELECT a.uri, a.name, COALESCE(NEW.headline, ''), COALESCE(NEW.first_paragraph, ''),
             COALESCE(NEW.text_extract, '')
      FROM artifacts a
      WHERE a.uri = NEW.uri AND a.head_version = NEW.version
        AND a.deleted_at IS NULL;
    END;

    CREATE TRIGGER IF NOT EXISTS artifacts_fts_au_version
      AFTER UPDATE ON versions
    BEGIN
      DELETE FROM artifacts_fts WHERE uri = NEW.uri;
      INSERT INTO artifacts_fts (uri, name, headline, first_paragraph, content)
      SELECT a.uri, a.name, COALESCE(NEW.headline, ''), COALESCE(NEW.first_paragraph, ''),
             COALESCE(NEW.text_extract, '')
      FROM artifacts a
      WHERE a.uri = NEW.uri AND a.head_version = NEW.version
        AND a.deleted_at IS NULL;
    END;
  `);

  db.pragma("user_version = 5");
}

// V4: per-artifact metadata + folder_metadata table. Powers the hierarchical
// agent-protocol catalog (workspace → dept → folder → doc). All metadata is
// auto-extracted on upload — no LLM calls.
function migrateToV4(db: Database.Database): void {
  const v = db.pragma("user_version", { simple: true }) as number;
  if (v >= 4) return;
  const cols = db.pragma(`table_info(versions)`) as Array<{ name: string }>;
  const present = new Set(cols.map((c) => c.name));
  if (!present.has("headline")) db.exec(`ALTER TABLE versions ADD COLUMN headline TEXT`);
  if (!present.has("first_paragraph")) db.exec(`ALTER TABLE versions ADD COLUMN first_paragraph TEXT`);
  if (!present.has("word_count")) db.exec(`ALTER TABLE versions ADD COLUMN word_count INTEGER`);
  if (!present.has("doc_kind")) db.exec(`ALTER TABLE versions ADD COLUMN doc_kind TEXT`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS folder_metadata (
      org_id        TEXT NOT NULL,
      folder_path   TEXT NOT NULL,
      description   TEXT,
      owner_actor   TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      PRIMARY KEY (org_id, folder_path)
    );
    CREATE INDEX IF NOT EXISTS idx_folder_md_org ON folder_metadata(org_id);
  `);
  db.pragma("user_version = 4");
}

// V3: adds versions.text_extract for binary-format text extraction (docx, pdf,
// etc.). Populated on POST /artifacts when content_type is supported, or
// lazily on first GET /artifacts read for backfill of pre-V3 artifacts.
function migrateToV3(db: Database.Database): void {
  const v = db.pragma("user_version", { simple: true }) as number;
  if (v >= 3) return;
  const cols = db.pragma(`table_info(versions)`) as Array<{ name: string }>;
  if (!cols.some((c) => c.name === "text_extract")) {
    db.exec(`ALTER TABLE versions ADD COLUMN text_extract TEXT`);
  }
  db.pragma("user_version = 3");
}

function migrateToV2(db: Database.Database): void {
  const v = db.pragma("user_version", { simple: true }) as number;
  if (v >= 2) return;

  // Existing DBs: actors table may have the old V1 shape (CHECK + missing columns).
  // Detect via column inspection. If V1: rebuild without CHECK and with new cols.
  const cols = db.pragma(`table_info(actors)`) as Array<{ name: string }>;
  const hasV2Cols = cols.some((c) => c.name === "description");

  if (!hasV2Cols) {
    db.pragma("foreign_keys = OFF");
    db.exec(`
      BEGIN;
      CREATE TABLE actors_v2 (
        actor_id      TEXT PRIMARY KEY,
        actor_type    TEXT NOT NULL,
        name          TEXT NOT NULL,
        agent_class   TEXT,
        description   TEXT,
        watch_pattern TEXT,
        last_seen_at  TEXT,
        created_at    TEXT NOT NULL
      );
      INSERT INTO actors_v2 (actor_id, actor_type, name, agent_class, created_at)
        SELECT actor_id, actor_type, name, agent_class, created_at FROM actors;
      DROP TABLE actors;
      ALTER TABLE actors_v2 RENAME TO actors;
      COMMIT;
    `);
    db.pragma("foreign_keys = ON");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_invocations (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id     TEXT NOT NULL,
      started_at   TEXT NOT NULL,
      finished_at  TEXT,
      latency_ms   INTEGER,
      ok           INTEGER,
      error        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_invocations_actor ON agent_invocations(actor_id, started_at);
  `);

  db.pragma("user_version = 2");
}

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS artifacts (
      uri            TEXT PRIMARY KEY,
      name           TEXT NOT NULL,
      content_type   TEXT NOT NULL,
      head_version   INTEGER NOT NULL DEFAULT 0,
      created_at     TEXT NOT NULL,
      deleted_at     TEXT
    );

    CREATE TABLE IF NOT EXISTS versions (
      uri              TEXT NOT NULL,
      version          INTEGER NOT NULL,
      author_id        TEXT NOT NULL,
      summary          TEXT NOT NULL DEFAULT '',
      content_hash     TEXT NOT NULL,
      content_bytes    INTEGER NOT NULL,
      created_at       TEXT NOT NULL,
      text_extract     TEXT, -- V3: extracted text for binary content_types
      headline         TEXT, -- V4: first non-trivial line of extracted text (≤100 chars)
      first_paragraph  TEXT, -- V4: first ~300 chars
      word_count       INTEGER, -- V4
      doc_kind         TEXT, -- V4: design-doc | postmortem | adr | contract | brief | report | notes | document
      PRIMARY KEY (uri, version),
      FOREIGN KEY (uri) REFERENCES artifacts(uri) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS folder_metadata (
      org_id        TEXT NOT NULL,
      folder_path   TEXT NOT NULL,
      description   TEXT,
      owner_actor   TEXT,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      PRIMARY KEY (org_id, folder_path)
    );
    CREATE INDEX IF NOT EXISTS idx_folder_md_org ON folder_metadata(org_id);
    CREATE INDEX IF NOT EXISTS idx_versions_hash ON versions(content_hash);

    -- actor_type values are validated in the route layer; the CHECK was
    -- dropped in the V2 migration to allow 'operator' without a table rebuild
    -- on every deploy. Valid: 'human' | 'agent' | 'operator'.
    CREATE TABLE IF NOT EXISTS actors (
      actor_id      TEXT PRIMARY KEY,
      actor_type    TEXT NOT NULL,
      name          TEXT NOT NULL,
      agent_class   TEXT,
      description   TEXT,
      watch_pattern TEXT,
      last_seen_at  TEXT,
      created_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_invocations (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id     TEXT NOT NULL,
      started_at   TEXT NOT NULL,
      finished_at  TEXT,
      latency_ms   INTEGER,
      ok           INTEGER,
      error        TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_invocations_actor ON agent_invocations(actor_id, started_at);

    CREATE TABLE IF NOT EXISTS grants (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id          TEXT,
      agent_class       TEXT,
      artifact_pattern  TEXT NOT NULL,
      operations        TEXT NOT NULL,
      created_at        TEXT NOT NULL,
      CHECK ((actor_id IS NOT NULL) OR (agent_class IS NOT NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_grants_actor ON grants(actor_id);
    CREATE INDEX IF NOT EXISTS idx_grants_class ON grants(agent_class);

    -- §6 proposed: typed edges as first-class records
    CREATE TABLE IF NOT EXISTS edges (
      source_uri   TEXT NOT NULL,
      edge_type    TEXT NOT NULL,
      target_uri   TEXT NOT NULL,
      author_id    TEXT NOT NULL,
      summary      TEXT,
      created_at   TEXT NOT NULL,
      PRIMARY KEY (source_uri, edge_type, target_uri)
    );
    CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target_uri);
    CREATE INDEX IF NOT EXISTS idx_edges_type ON edges(edge_type);

    CREATE TABLE IF NOT EXISTS provenance (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id       TEXT NOT NULL,
      operation      TEXT NOT NULL,
      artifact_uri   TEXT NOT NULL,
      version        INTEGER,
      downstream_uri TEXT,
      created_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prov_artifact ON provenance(artifact_uri, created_at);
    CREATE INDEX IF NOT EXISTS idx_prov_actor ON provenance(actor_id, created_at);

    CREATE TABLE IF NOT EXISTS subscriptions (
      sub_id       TEXT PRIMARY KEY,
      actor_id     TEXT NOT NULL,
      pattern      TEXT NOT NULL,
      created_at   TEXT NOT NULL
    );
  `);
}
