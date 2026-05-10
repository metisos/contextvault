import Fuse from "@cocalc/fuse-native";
import type { Database } from "better-sqlite3";
import type { BlobStore } from "../blobstore.js";
import type { EventBus } from "../events.js";
import { randomUUID } from "node:crypto";
import { FlushQueue, type PendingFlush } from "../flushqueue.js";
import {
  buildUri,
  contentTypeForExt,
  extForContentType,
  isHiddenPath,
  parseFusePath,
} from "./pathmap.js";

interface FileHandle {
  path: string;
  uri: string;
  // read mode
  readBuf?: Buffer;
  // write mode
  writeChunks?: Buffer[];
  writeDirty?: boolean;
  created?: boolean;
  nameForCreate?: string;
  contentTypeForCreate?: string;
}

export interface MountConfig {
  mountpoint: string;
  org: string;
  actorId: string;
}

export interface MountContext {
  db: Database;
  blobs: BlobStore;
  bus: EventBus;
  cfg: MountConfig;
}

export interface Mount {
  fuse: Fuse;
  flushAll: () => void;
}

const DIR_MODE = 0o040755;
const FILE_MODE = 0o100644;

export function createMount(ctx: MountContext): Mount {
  const { db, blobs, bus, cfg } = ctx;
  const handles = new Map<number, FileHandle>();
  // Track in-flight new files by path so getattr can see them between
  // create() and release() (bash stats a newly-created file before writing).
  const pending = new Map<string, FileHandle>();
  let nextFd = 10;

  // Coalesces bursty writes (echo>> loops, O_TRUNC + write) into one version.
  const debounceMs = Number(process.env.RCOM_FLUSH_MS ?? 150);
  const flushQueue = new FlushQueue((f) => commitFlush(f), debounceMs);

  function loadArtifact(uri: string) {
    return db.prepare("SELECT * FROM artifacts WHERE uri = ? AND deleted_at IS NULL").get(uri) as
      | { uri: string; name: string; content_type: string; head_version: number; created_at: string }
      | undefined;
  }
  function loadHead(uri: string) {
    const art = loadArtifact(uri);
    if (!art) return null;
    const ver = db
      .prepare("SELECT * FROM versions WHERE uri = ? AND version = ?")
      .get(uri, art.head_version) as
      | { content_hash: string; content_bytes: number; created_at: string }
      | undefined;
    if (!ver) return null;
    return { art, ver };
  }

  const trace = process.env.RCOM_FUSE_TRACE === "1";
  const t = (name: string, ...args: any[]) => {
    if (trace) console.error(`[fuse]`, name, ...args);
  };

  const ops = {
    init(cb: (code: number) => void) {
      t("init");
      cb(0);
    },

    readdir(p: string, cb: (code: number, names?: string[]) => void) {
      if (isHiddenPath(p)) return cb(Fuse.ENOENT);
      const parsed = parseFusePath(p);

      if (parsed.kind === "root") {
        const rows = db
          .prepare(
            `SELECT DISTINCT substr(uri, length(?) + 1) AS rest
             FROM artifacts WHERE uri LIKE ? AND deleted_at IS NULL`,
          )
          .all(`ctx://${cfg.org}/`, `ctx://${cfg.org}/%`) as Array<{ rest: string }>;
        const domains = new Set<string>();
        for (const r of rows) {
          const idx = r.rest.indexOf("/");
          if (idx > 0) domains.add(r.rest.slice(0, idx));
        }
        return cb(0, [".", "..", ...Array.from(domains).sort()]);
      }

      if (parsed.kind === "domain") {
        const prefix = `ctx://${cfg.org}/${parsed.domain}/`;
        const rows = db
          .prepare(
            `SELECT uri, content_type FROM artifacts
             WHERE uri LIKE ? AND deleted_at IS NULL`,
          )
          .all(prefix + "%") as Array<{ uri: string; content_type: string }>;
        const names = rows.map((r) => {
          const id = r.uri.slice(prefix.length);
          return id + extForContentType(r.content_type);
        });
        return cb(0, [".", "..", ...names.sort()]);
      }

      return cb(Fuse.ENOTDIR);
    },

    getattr(p: string, cb: (code: number, stat?: any) => void) {
      t("getattr", p);
      if (isHiddenPath(p)) return cb(Fuse.ENOENT);
      const parsed = parseFusePath(p);
      const now = new Date();

      if (parsed.kind === "root") {
        return cb(0, {
          mtime: now,
          atime: now,
          ctime: now,
          size: 4096,
          mode: DIR_MODE,
          uid: process.getuid?.() ?? 0,
          gid: process.getgid?.() ?? 0,
          nlink: 2,
        });
      }

      if (parsed.kind === "domain") {
        // Domains are ambient — any single-segment dir is treated as a valid
        // domain whether or not it has artifacts yet. This lets users create
        // files in any new domain without pre-mkdir.
        return cb(0, {
          mtime: now,
          atime: now,
          ctime: now,
          size: 4096,
          mode: DIR_MODE,
          uid: process.getuid?.() ?? 0,
          gid: process.getgid?.() ?? 0,
          nlink: 2,
        });
      }

      const uri = buildUri(cfg.org, parsed.domain, parsed.id);

      // In-flight created-but-unreleased file
      const inflight = pending.get(p);
      if (inflight) {
        const size = inflight.writeChunks ? concatChunks(inflight.writeChunks).length : 0;
        return cb(0, {
          mtime: now,
          atime: now,
          ctime: now,
          size,
          mode: FILE_MODE,
          uid: process.getuid?.() ?? 0,
          gid: process.getgid?.() ?? 0,
          nlink: 1,
        });
      }

      // Pending flush (released but not yet committed)
      const pendingContent = flushQueue.peek(uri);
      if (pendingContent) {
        return cb(0, {
          mtime: now,
          atime: now,
          ctime: now,
          size: pendingContent.length,
          mode: FILE_MODE,
          uid: process.getuid?.() ?? 0,
          gid: process.getgid?.() ?? 0,
          nlink: 1,
        });
      }

      const head = loadHead(uri);
      if (!head) return cb(Fuse.ENOENT);
      return cb(0, {
        mtime: new Date(head.ver.created_at),
        atime: new Date(head.ver.created_at),
        ctime: new Date(head.art.created_at),
        size: head.ver.content_bytes,
        mode: FILE_MODE,
        uid: process.getuid?.() ?? 0,
        gid: process.getgid?.() ?? 0,
        nlink: 1,
      });
    },

    open(p: string, flags: number, cb: (code: number, fd?: number) => void) {
      t("open", p, "flags=", flags.toString(8));
      if (isHiddenPath(p)) return cb(Fuse.ENOENT);
      const parsed = parseFusePath(p);
      if (parsed.kind !== "file") return cb(Fuse.EISDIR);
      const uri = buildUri(cfg.org, parsed.domain, parsed.id);
      // Prefer in-flight pending content over the committed head
      let content: Buffer;
      const pendingContent = flushQueue.peek(uri);
      if (pendingContent) {
        content = pendingContent;
      } else {
        const head = loadHead(uri);
        if (!head) return cb(Fuse.ENOENT);
        content = blobs.read(head.ver.content_hash);
      }
      const fd = nextFd++;
      handles.set(fd, { path: p, uri, readBuf: content });
      t("open -> fd", fd, "size=", content.length);
      cb(0, fd);
    },

    read(
      _p: string,
      fd: number,
      buffer: Buffer,
      length: number,
      position: number,
      cb: (bytesOrErr: number) => void,
    ) {
      const h = handles.get(fd);
      if (!h) return cb(Fuse.EBADF ?? -9);
      const src = h.writeDirty ? concatChunks(h.writeChunks ?? []) : h.readBuf ?? Buffer.alloc(0);
      if (position >= src.length) return cb(0);
      const end = Math.min(src.length, position + length);
      const slice = src.subarray(position, end);
      slice.copy(buffer, 0);
      cb(slice.length);
    },

    write(
      p: string,
      fd: number,
      buffer: Buffer,
      length: number,
      position: number,
      cb: (bytesOrErr: number) => void,
    ) {
      t("write", p, "fd=", fd, "len=", length, "pos=", position);
      const h = handles.get(fd);
      if (!h) {
        t("write EBADF fd=", fd, "handles=", Array.from(handles.keys()));
        return cb(Fuse.EBADF ?? -9);
      }
      if (!h.writeChunks) {
        // First write: initialize buffer from existing content if any
        h.writeChunks = h.readBuf ? [Buffer.from(h.readBuf)] : [Buffer.alloc(0)];
      }
      const existing = concatChunks(h.writeChunks);
      const incoming = buffer.subarray(0, length);
      const required = position + length;
      const next = Buffer.alloc(Math.max(existing.length, required));
      existing.copy(next, 0);
      incoming.copy(next, position);
      h.writeChunks = [next];
      h.writeDirty = true;
      cb(length);
    },

    truncate(p: string, size: number, cb: (code: number) => void) {
      t("truncate", p, "size=", size);
      if (isHiddenPath(p)) return cb(Fuse.ENOENT);
      const parsed = parseFusePath(p);
      if (parsed.kind !== "file") return cb(Fuse.EISDIR);
      const uri = buildUri(cfg.org, parsed.domain, parsed.id);
      // Start from the current best-known content: pending flush > DB head
      const pendingBuf = flushQueue.peek(uri);
      let existing: Buffer;
      if (pendingBuf) {
        existing = pendingBuf;
      } else {
        const head = loadHead(uri);
        if (!head) return cb(Fuse.ENOENT);
        if (size === head.ver.content_bytes) return cb(0);
        existing = blobs.read(head.ver.content_hash);
      }
      const truncated =
        size <= existing.length
          ? existing.subarray(0, size)
          : Buffer.concat([existing, Buffer.alloc(size - existing.length)]);
      // Route through the flush queue so a follow-up write can overwrite it
      // before it becomes a persisted version.
      flushQueue.enqueue({ uri, content: Buffer.from(truncated), author: cfg.actorId });
      cb(0);
    },

    ftruncate(_p: string, fd: number, size: number, cb: (code: number) => void) {
      const h = handles.get(fd);
      if (!h) return cb(Fuse.EBADF ?? -9);
      const existing = h.writeChunks ? concatChunks(h.writeChunks) : h.readBuf ?? Buffer.alloc(0);
      const truncated = size <= existing.length ? existing.subarray(0, size) : Buffer.concat([existing, Buffer.alloc(size - existing.length)]);
      h.writeChunks = [Buffer.from(truncated)];
      h.writeDirty = true;
      cb(0);
    },

    release(p: string, fd: number, cb: (code: number) => void) {
      t("release", p, "fd=", fd);
      const h = handles.get(fd);
      if (!h) return cb(0);
      handles.delete(fd);
      if (pending.get(p) === h) pending.delete(p);
      try {
        if (h.writeDirty) {
          const content = concatChunks(h.writeChunks ?? []);
          const willCreate = h.created === true && !loadArtifact(h.uri);
          flushQueue.enqueue({
            uri: h.uri,
            content,
            author: cfg.actorId,
            isCreate: willCreate,
            createName: willCreate ? h.nameForCreate : undefined,
            createContentType: willCreate ? h.contentTypeForCreate : undefined,
          });
        }
        cb(0);
      } catch (e) {
        console.error("[fuse] release failed:", e);
        cb(Fuse.EIO);
      }
    },

    create(p: string, mode: number, cb: (code: number, fd?: number) => void) {
      t("create", p, "mode=", mode.toString(8));
      if (isHiddenPath(p)) return cb(Fuse.EACCES);
      const parsed = parseFusePath(p);
      if (parsed.kind !== "file") return cb(Fuse.EISDIR);
      const uri = buildUri(cfg.org, parsed.domain, parsed.id);
      const existing = loadArtifact(uri);
      const ct = existing?.content_type ?? contentTypeForExt(parsed.ext);
      const fd = nextFd++;
      const h: FileHandle = {
        path: p,
        uri,
        writeChunks: [Buffer.alloc(0)],
        writeDirty: true,
        created: !existing,
        nameForCreate: parsed.id.split("/").pop() ?? parsed.id,
        contentTypeForCreate: ct,
      };
      handles.set(fd, h);
      pending.set(p, h);
      t("create -> fd", fd);
      cb(0, fd);
    },

    unlink(p: string, cb: (code: number) => void) {
      if (isHiddenPath(p)) return cb(Fuse.ENOENT);
      const parsed = parseFusePath(p);
      if (parsed.kind !== "file") return cb(Fuse.EISDIR);
      const uri = buildUri(cfg.org, parsed.domain, parsed.id);
      const art = loadArtifact(uri);
      if (!art) return cb(Fuse.ENOENT);
      const nowIso = new Date().toISOString();
      db.prepare("UPDATE artifacts SET deleted_at = ? WHERE uri = ?").run(nowIso, uri);
      db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, created_at)
         VALUES (?, 'write', ?, ?)`,
      ).run(cfg.actorId, uri, nowIso);
      bus.emit({
        event_id: `evt_${randomUUID()}`,
        event_type: "artifact.deleted",
        artifact_uri: uri,
        author_id: cfg.actorId,
        created_at: nowIso,
      });
      cb(0);
    },

    mkdir(_p: string, _mode: number, cb: (code: number) => void) {
      // Domains are ambient; mkdir succeeds for any path but doesn't persist
      // anything — the domain materializes when the first artifact is created.
      cb(0);
    },

    rmdir(_p: string, cb: (code: number) => void) {
      // No-op: empty domains don't exist; non-empty ones shouldn't be rmdir'd.
      cb(0);
    },

    // no-ops so the kernel stops complaining
    chmod(_p: string, _mode: number, cb: (code: number) => void) {
      cb(0);
    },
    chown(_p: string, _uid: number, _gid: number, cb: (code: number) => void) {
      cb(0);
    },
    utimens(_p: string, _a: number, _m: number, cb: (code: number) => void) {
      cb(0);
    },
    flush(_p: string, _fd: number, cb: (code: number) => void) {
      cb(0);
    },
  };

  function commitFlush(f: PendingFlush): void {
    const existing = loadArtifact(f.uri);
    if (!existing) {
      // brand-new artifact
      const name = f.createName ?? f.uri.split("/").pop() ?? f.uri;
      const ct = f.createContentType ?? "application/octet-stream";
      const { hash, bytes } = blobs.write(f.content);
      const nowIso = new Date().toISOString();
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO artifacts (uri, name, content_type, head_version, created_at)
           VALUES (?, ?, ?, 1, ?)`,
        ).run(f.uri, name, ct, nowIso);
        db.prepare(
          `INSERT INTO versions (uri, version, author_id, summary, content_hash, content_bytes, created_at)
           VALUES (?, 1, ?, '', ?, ?, ?)`,
        ).run(f.uri, f.author, hash, bytes, nowIso);
        db.prepare(
          `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
           VALUES (?, 'write', ?, 1, ?)`,
        ).run(f.author, f.uri, nowIso);
      });
      tx();
      bus.emit({
        event_id: `evt_${randomUUID()}`,
        event_type: "artifact.created",
        artifact_uri: f.uri,
        version: 1,
        author_id: f.author,
        summary: "",
        created_at: nowIso,
      });
      return;
    }

    // update path
    const { hash, bytes } = blobs.write(f.content);
    const existingHead = db
      .prepare("SELECT content_hash FROM versions WHERE uri = ? AND version = ?")
      .get(f.uri, existing.head_version) as { content_hash: string } | undefined;
    if (existingHead?.content_hash === hash) return; // content unchanged
    const nowIso = new Date().toISOString();
    const prev = existing.head_version;
    const next = prev + 1;
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO versions (uri, version, author_id, summary, content_hash, content_bytes, created_at)
         VALUES (?, ?, ?, '', ?, ?, ?)`,
      ).run(f.uri, next, f.author, hash, bytes, nowIso);
      db.prepare("UPDATE artifacts SET head_version = ? WHERE uri = ?").run(next, f.uri);
      db.prepare(
        `INSERT INTO provenance (actor_id, operation, artifact_uri, version, created_at)
         VALUES (?, 'write', ?, ?, ?)`,
      ).run(f.author, f.uri, next, nowIso);
    });
    tx();
    bus.emit({
      event_id: `evt_${randomUUID()}`,
      event_type: "artifact.updated",
      artifact_uri: f.uri,
      version: next,
      previous_version: prev,
      author_id: f.author,
      summary: "",
      created_at: nowIso,
    });
  }

  const fuse = new Fuse(cfg.mountpoint, ops, { force: true, mkdir: true, displayFolder: "rcom" });
  return { fuse, flushAll: () => flushQueue.flushAll() };
}

function concatChunks(chunks: Buffer[]): Buffer {
  if (chunks.length === 1) return chunks[0];
  return Buffer.concat(chunks);
}
