// Context Vault CLI entry point.
//
// Build: `npm run build` → dist/index.js (single ESM bundle, prefixed with
// the env shebang so it works as a bin script).
// Dev: `tsx src/index.ts <subcommand>` from the cli/ directory.

import { Command } from "commander";
import chalk from "chalk";
import { loginCommand } from "./commands/login.js";
import { whoamiCommand } from "./commands/whoami.js";
import { useCommand, workspacesListCommand } from "./commands/workspaces.js";
import { logoutCommand } from "./commands/logout.js";
import { lsCommand } from "./commands/ls.js";
import { catCommand } from "./commands/cat.js";
import { pushCommand } from "./commands/push.js";
import { agentListCommand, agentRegisterCommand } from "./commands/agent.js";
import { watchCommand } from "./commands/watch.js";
import { pushFolderCommand } from "./commands/push-folder.js";
import { menuCommand } from "./commands/menu.js";
import { daemonStartCommand } from "./commands/daemon.js";

const program = new Command();

program
  .name("cv")
  .description("Context Vault CLI — login, file ops, agent registration, local file tracking.")
  .version("0.1.0")
  .showSuggestionAfterError(true);

// `cv` with no arguments → interactive menu (welcome banner + arrow-key
// scroll list). Subcommands remain available for power-users + scripting.
program.action(async () => {
  await menuCommand();
});

program
  .command("menu")
  .description("Open the interactive menu (default when run with no arguments).")
  .action(async () => {
    await menuCommand();
  });

program
  .command("login")
  .description("Authorize this device against a Context Vault workspace.")
  .action(async () => {
    await loginCommand();
  });

program
  .command("logout")
  .description("Remove stored credentials.")
  .option("-w, --workspace <orgId>", "log out of a specific workspace (default: active)")
  .option("--all", "remove every workspace credential")
  .action((opts) => {
    logoutCommand(opts);
  });

program
  .command("whoami")
  .description("Print the active workspace + verify the token.")
  .action(async () => {
    await whoamiCommand();
  });

program
  .command("workspaces")
  .description("List the workspaces this CLI has credentials for.")
  .action(() => {
    workspacesListCommand();
  });

program
  .command("use <orgId>")
  .description("Switch the active workspace.")
  .action((orgId: string) => {
    useCommand(orgId);
  });

program
  .command("ls [path]")
  .description("List a workspace, department, or folder.")
  .action(async (path?: string) => {
    await lsCommand(path);
  });

program
  .command("cat <uri>")
  .description("Print an artifact's contents to stdout.")
  .option("--meta", "include metadata header on stderr")
  .action(async (uri: string, opts: { meta?: boolean }) => {
    await catCommand(uri, opts);
  });

program
  .command("push <file> [dest]")
  .description("Upload a local file as an artifact. dest can be dept/folder/slug.")
  .option("-s, --summary <text>", "summary line stored with the version")
  .option("-f, --force", "create a new version if the destination already exists")
  .option("--usc-source <type>", "USC provenance source_type (e.g. slack_decision, email_contract). Overrides the default manual_upload.")
  .option("--usc-source-uri <url>", "USC provenance source_uri — the canonical URL pointing back to the original source")
  .action(async (file: string, dest: string | undefined, opts) => {
    await pushCommand(file, dest, opts);
  });

const agent = program
  .command("agent")
  .description("Register and inspect API-key-backed agents/operators.");

agent
  .command("register <name> [actor_id]")
  .description("Mint a new API key for an agent/operator in the current workspace.")
  .option("--type <kind>", "agent (default) or operator", "agent")
  .option(
    "-g, --grants <list>",
    "comma-separated grants, e.g. 'r:**,w:engineering/**'. Default = read on **",
  )
  .option("-o, --out <path>", "write token to a custom path")
  .action(async (name: string, actorId: string | undefined, opts) => {
    await agentRegisterCommand(name, actorId, opts);
  });

agent
  .command("list")
  .description("List API-keyed agents/operators in the current workspace.")
  .action(async () => {
    await agentListCommand();
  });

program
  .command("watch <dir>")
  .description("Mirror a local directory into the vault. Pushes new + changed files.")
  .requiredOption("--to <vault-path>", "destination path inside the vault, e.g. engineering/local")
  .option("--once", "do one sync and exit (no watching)")
  .option("--dry-run", "log what would be pushed without uploading")
  .option("--force", "ignore the local state file and push every file")
  .action(async (dir: string, opts) => {
    await watchCommand(dir, opts);
  });

program
  .command("push-folder <dir>")
  .description("Recursive one-shot upload. Skips existing artifacts unless --force.")
  .requiredOption("--to <vault-path>", "destination path inside the vault, e.g. engineering/imports")
  .option("--force", "overwrite (create new version) when destination exists")
  .action(async (dir: string, opts) => {
    await pushFolderCommand(dir, opts);
  });

const daemon = program
  .command("daemon")
  .description("Run the Context Vault stack locally (self-host).");

daemon
  .command("start")
  .description("Start the daemon and Next.js web UI as a local process pair.")
  .option("--port <n>", "daemon port (default 7777)")
  .option("--web-port <n>", "web UI port (default 3010)")
  .option("--data-dir <path>", "where to store SQLite + blobs (default ./.rcom)")
  .option("--daemon-bin <path>", "explicit path to the daemon dist/index.js")
  .option("--web-bundle <path>", "explicit path to the Next .next/standalone directory")
  .action(async (opts) => {
    await daemonStartCommand(opts);
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(chalk.red(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});
