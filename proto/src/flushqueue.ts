// Debounced write coalescer. Multiple rapid writes to the same URI
// (e.g. `echo >>` burst, or truncate-then-write from O_TRUNC) are merged
// into a single persisted version. Reads check here first so they see
// the in-flight content before the timer fires.

import type { Buffer as NodeBuffer } from "node:buffer";

export interface PendingFlush {
  uri: string;
  content: Buffer;
  isCreate: boolean;
  createName?: string;
  createContentType?: string;
  author: string;
  timer: NodeJS.Timeout;
}

export type FlushCommit = (f: PendingFlush) => void;

export class FlushQueue {
  private pending = new Map<string, PendingFlush>();

  constructor(
    private commit: FlushCommit,
    private debounceMs = 300,
  ) {}

  enqueue(args: {
    uri: string;
    content: Buffer;
    author: string;
    isCreate?: boolean;
    createName?: string;
    createContentType?: string;
  }): void {
    const existing = this.pending.get(args.uri);
    if (existing) {
      clearTimeout(existing.timer);
      existing.content = args.content;
      existing.timer = setTimeout(() => this.commitNow(args.uri), this.debounceMs);
      // Preserve isCreate=true if the first enqueue was a create
      return;
    }
    const f: PendingFlush = {
      uri: args.uri,
      content: args.content,
      isCreate: args.isCreate ?? false,
      createName: args.createName,
      createContentType: args.createContentType,
      author: args.author,
      timer: setTimeout(() => this.commitNow(args.uri), this.debounceMs),
    };
    this.pending.set(args.uri, f);
  }

  peek(uri: string): Buffer | undefined {
    return this.pending.get(uri)?.content;
  }

  has(uri: string): boolean {
    return this.pending.has(uri);
  }

  flushAll(): void {
    for (const uri of Array.from(this.pending.keys())) {
      this.commitNow(uri);
    }
  }

  private commitNow(uri: string): void {
    const f = this.pending.get(uri);
    if (!f) return;
    clearTimeout(f.timer);
    this.pending.delete(uri);
    try {
      this.commit(f);
    } catch (e) {
      console.error(`[flushqueue] commit failed for ${uri}:`, e);
    }
  }
}
