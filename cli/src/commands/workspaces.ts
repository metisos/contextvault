import chalk from "chalk";
import { readCredentials, setDefaultWorkspace } from "../lib/config.js";
import { emitError, emitJson, info, isJson } from "../lib/output.js";

export function workspacesListCommand(): void {
  const c = readCredentials();
  const ids = Object.keys(c.workspaces);

  if (isJson()) {
    emitJson({
      ok: true,
      active: c.default_workspace_id ?? null,
      workspaces: ids.map((id) => {
        const w = c.workspaces[id];
        return {
          org_id: id,
          name: w.org_name ?? id,
          kind: w.kind === "local" ? "local" : "cloud",
          active: c.default_workspace_id === id,
          daemon_base: w.daemon_base,
        };
      }),
    });
    return;
  }

  if (ids.length === 0) {
    emitError("no_workspaces", "No workspaces — run `cv login` (cloud) or `cv init` (local).");
    process.exit(1);
  }
  info(chalk.bold(`Workspaces (${ids.length}):\n`));
  for (const id of ids) {
    const w = c.workspaces[id];
    const isDefault = c.default_workspace_id === id;
    const marker = isDefault ? chalk.green("*") : " ";
    const kindTag = w.kind === "local" ? chalk.gray(" · local") : "";
    const name = w.org_name ? chalk.bold(w.org_name) + chalk.gray(`  ${id}`) : chalk.bold(id);
    info(`  ${marker} ${name}${kindTag}`);
    if (w.user_email) {
      info(chalk.gray(`      as ${w.user_email}`));
    }
  }
  if (!c.default_workspace_id) {
    info(chalk.yellow("\nNo default workspace set — pick one with `cv use <orgId>`"));
  }
}

export function useCommand(orgId: string): void {
  try {
    setDefaultWorkspace(orgId);
    console.log(chalk.green(`✓ Now using workspace ${orgId}`));
  } catch (e: unknown) {
    console.error(chalk.red((e as Error).message));
    process.exit(1);
  }
}
