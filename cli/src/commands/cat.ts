// `cv cat <uri>` — fetch an artifact's content and print to stdout.

import chalk from "chalk";
import { call, CvError, requireAuth } from "../lib/client.js";

// Daemon GET /artifacts?uri= response: content is TOP-LEVEL (extracted text for
// binaries, raw utf8 otherwise), never nested in version. See routes/artifacts.ts.
interface ArtifactGetResponse {
  artifact: {
    uri: string;
    name: string;
    content_type: string;
    head_version: number;
  };
  version: {
    content_bytes: number;
  };
  content: string;
  extracted: boolean;
}

export async function catCommand(rawUri: string, opts: { meta?: boolean }): Promise<void> {
  requireAuth();
  const uri = rawUri.startsWith("ctx://") ? rawUri : prependCtx(rawUri);

  try {
    // uri goes in the QUERY string — the daemon has no path-param artifact route.
    const r = await call<ArtifactGetResponse>(
      `/api/cv/artifacts?uri=${encodeURIComponent(uri)}`,
    );

    if (opts.meta) {
      console.error(
        chalk.gray(
          `# ${r.artifact.name}  (${r.artifact.content_type}, v${r.artifact.head_version}, ${r.version.content_bytes} bytes)\n`,
        ),
      );
      if (r.extracted) console.error(chalk.gray("# (showing extracted text — binary body)"));
    }

    if (r.content) {
      process.stdout.write(r.content);
      if (!r.content.endsWith("\n")) process.stdout.write("\n");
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
