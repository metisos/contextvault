// `cv cat <uri>` — fetch an artifact's content and print to stdout.

import chalk from "chalk";
import { call, CvError, requireAuth } from "../lib/client.js";

interface ArtifactGetResponse {
  artifact: {
    uri: string;
    name: string;
    content_type: string;
    head_version: number;
  };
  version: {
    content: string | null;
    content_b64: string | null;
    content_bytes: number;
    text_extract: string | null;
  };
}

export async function catCommand(rawUri: string, opts: { meta?: boolean }): Promise<void> {
  requireAuth();
  const uri = rawUri.startsWith("ctx://") ? rawUri : prependCtx(rawUri);

  try {
    const r = await call<ArtifactGetResponse>(
      `/api/cv/artifacts/${encodeURIComponent(uri)}`,
    );

    if (opts.meta) {
      console.error(
        chalk.gray(
          `# ${r.artifact.name}  (${r.artifact.content_type}, v${r.artifact.head_version}, ${r.version.content_bytes} bytes)\n`,
        ),
      );
    }

    if (r.version.content !== null && r.version.content !== undefined) {
      process.stdout.write(r.version.content);
      if (!r.version.content.endsWith("\n")) process.stdout.write("\n");
      return;
    }
    if (r.version.text_extract) {
      // Binary file but we have an extract — print the text view.
      if (opts.meta) console.error(chalk.gray("# (showing extracted text — binary body)"));
      process.stdout.write(r.version.text_extract);
      if (!r.version.text_extract.endsWith("\n")) process.stdout.write("\n");
      return;
    }
    if (r.version.content_b64) {
      // Pure binary — emit the base64 so output is pipe-safe.
      process.stdout.write(r.version.content_b64);
      return;
    }
    console.error(chalk.yellow("(no content)"));
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`cat failed: ${e.code} (${e.status})`));
    } else {
      console.error(chalk.red(`cat failed: ${(e as Error).message}`));
    }
    process.exit(1);
  }
}

function prependCtx(s: string): string {
  // Allow shorthand: "engineering/architecture/auth-design-doc" → expand to a
  // full URI for the active workspace.
  const auth = requireAuth();
  const rel = s.replace(/^\/+/, "");
  return `ctx://${auth.orgId}/${rel}`;
}
