// `cv ls [path]` — list catalog at workspace/dept/folder level.
//
// No path:                    workspace catalog → list departments
// `cv ls engineering`:        dept catalog → folders + artifacts
// `cv ls engineering/arch`:   folder catalog

import chalk from "chalk";
import { call, CvError } from "../lib/client.js";
import { requireAuth } from "../lib/client.js";

interface DeptSummary {
  name: string;
  description?: string;
  artifact_count: number;
  folder_count: number;
}

interface WorkspaceCatalog {
  org_id: string;
  artifact_count: number;
  edge_count: number;
  departments: DeptSummary[];
}

interface FolderEntry {
  path: string;
  name: string;
  description?: string;
  artifact_count: number;
  subfolder_count?: number;
}

interface CatalogArtifact {
  uri: string;
  name: string;
  headline: string | null;
  doc_kind: string;
  word_count: number | null;
  content_type: string;
  byte_count: number;
  updated_at: string;
}

interface DeptCatalog {
  org_id: string;
  dept: string;
  metadata: { description?: string };
  folders: FolderEntry[];
  artifacts: CatalogArtifact[];
}

interface FolderCatalog {
  org_id: string;
  folder_path: string;
  metadata: { description?: string };
  subfolders: FolderEntry[];
  artifacts: CatalogArtifact[];
}

export async function lsCommand(rawPath: string | undefined): Promise<void> {
  const auth = requireAuth();
  const path = (rawPath ?? "").replace(/^\/+|\/+$/g, "");

  try {
    if (!path) {
      const r = await call<WorkspaceCatalog>("/api/cv/catalog");
      console.log(chalk.gray(`Workspace ${chalk.bold(auth.orgName ?? auth.orgId)} ·`) +
        chalk.gray(` ${r.artifact_count} artifacts, ${r.departments.length} depts`));
      if (r.departments.length === 0) {
        console.log(chalk.gray("\n  (no departments yet — push something with `cv push`)"));
        return;
      }
      console.log("");
      for (const d of r.departments) {
        const counts = chalk.gray(`${d.artifact_count} artifact${d.artifact_count === 1 ? "" : "s"}, ${d.folder_count} folder${d.folder_count === 1 ? "" : "s"}`);
        console.log(`  ${chalk.cyan("📁")} ${chalk.bold(d.name)}/   ${counts}`);
        if (d.description) {
          console.log(chalk.gray(`     ${d.description}`));
        }
      }
      return;
    }

    // 1-segment path = dept. 2+ = folder.
    const segments = path.split("/");
    if (segments.length === 1) {
      const r = await call<DeptCatalog>(`/api/cv/catalog/dept/${encodeURIComponent(segments[0])}`);
      printFolderLike(r.dept, r.metadata?.description, r.folders, r.artifacts);
      return;
    }
    const r = await call<FolderCatalog>(
      `/api/cv/catalog/folder/${segments.map(encodeURIComponent).join("/")}`,
    );
    printFolderLike(r.folder_path, r.metadata?.description, r.subfolders, r.artifacts);
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`ls failed: ${e.code} (${e.status})`));
      if (e.status === 404) {
        console.error(chalk.gray(`No such path. Use \`cv ls\` without arguments to see departments.`));
      }
    } else {
      console.error(chalk.red(`ls failed: ${(e as Error).message}`));
    }
    process.exit(1);
  }
}

function printFolderLike(
  pathLabel: string,
  description: string | undefined,
  folders: FolderEntry[],
  artifacts: CatalogArtifact[],
): void {
  console.log(chalk.gray(`Path: `) + chalk.bold(pathLabel + "/"));
  if (description) {
    console.log(chalk.gray(description));
  }
  console.log("");

  for (const f of folders) {
    const counts = chalk.gray(`${f.artifact_count} artifact${f.artifact_count === 1 ? "" : "s"}`);
    console.log(`  ${chalk.cyan("📁")} ${chalk.bold(f.name)}/   ${counts}`);
    if (f.description) console.log(chalk.gray(`     ${f.description}`));
  }
  if (folders.length === 0 && artifacts.length === 0) {
    console.log(chalk.gray("  (empty)"));
    return;
  }
  if (folders.length > 0 && artifacts.length > 0) console.log("");
  for (const a of artifacts) {
    const kind = chalk.gray(`[${a.doc_kind}]`);
    const size = a.word_count ? chalk.gray(`· ${a.word_count}w`) : "";
    console.log(`  ${chalk.yellow("📄")} ${a.name} ${kind} ${size}`);
    if (a.headline) {
      console.log(chalk.gray(`     ${a.headline.slice(0, 110)}`));
    }
    console.log(chalk.gray(`     ${a.uri}`));
  }
}
