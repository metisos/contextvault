import chalk from "chalk";
import { getActiveCredential, readCredentials, removeWorkspace, writeCredentials } from "../lib/config.js";

export function logoutCommand(opts: { all?: boolean; workspace?: string }): void {
  if (opts.all) {
    writeCredentials({ workspaces: {} });
    console.log(chalk.green("✓ Removed all stored credentials."));
    return;
  }
  const c = readCredentials();
  const target = opts.workspace || getActiveCredential()?.org_id;
  if (!target) {
    console.error(chalk.red("no active workspace to log out of — pass --workspace=<id> or --all"));
    process.exit(1);
  }
  if (!c.workspaces[target]) {
    console.error(chalk.red(`no credentials for ${target}`));
    process.exit(1);
  }
  removeWorkspace(target);
  console.log(chalk.green(`✓ Removed credentials for ${target}.`));
}
