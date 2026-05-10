import chalk from "chalk";
import { readCredentials, setDefaultWorkspace } from "../lib/config.js";

export function workspacesListCommand(): void {
  const c = readCredentials();
  const ids = Object.keys(c.workspaces);
  if (ids.length === 0) {
    console.error(chalk.red("no workspaces — run `cv login`"));
    process.exit(1);
  }
  console.log(chalk.bold(`Workspaces (${ids.length}):\n`));
  for (const id of ids) {
    const w = c.workspaces[id];
    const isDefault = c.default_workspace_id === id;
    const marker = isDefault ? chalk.green("*") : " ";
    const name = w.org_name ? chalk.bold(w.org_name) + chalk.gray(`  ${id}`) : chalk.bold(id);
    console.log(`  ${marker} ${name}`);
    if (w.user_email) {
      console.log(chalk.gray(`      as ${w.user_email}`));
    }
  }
  if (!c.default_workspace_id) {
    console.log(chalk.yellow("\nNo default workspace set — pick one with `cv use <orgId>`"));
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
