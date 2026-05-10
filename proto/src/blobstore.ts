import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export class BlobStore {
  constructor(private root: string) {
    mkdirSync(root, { recursive: true });
  }

  write(content: Buffer | string): { hash: string; bytes: number } {
    const buf = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    const hash = createHash("sha256").update(buf).digest("hex");
    const dir = join(this.root, hash.slice(0, 2));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, hash.slice(2));
    if (!existsSync(path)) writeFileSync(path, buf);
    return { hash, bytes: buf.length };
  }

  read(hash: string): Buffer {
    return readFileSync(this.pathFor(hash));
  }

  has(hash: string): boolean {
    return existsSync(this.pathFor(hash));
  }

  private pathFor(hash: string): string {
    return join(this.root, hash.slice(0, 2), hash.slice(2));
  }
}
