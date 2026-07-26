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
import { agentListCommand, agentPermsCommand, agentRegisterCommand } from "./commands/agent.js";
import { watchCommand, watchListCommand, watchStopCommand } from "./commands/watch.js";
import { pushFolderCommand } from "./commands/push-folder.js";
import { menuCommand } from "./commands/menu.js";
import { daemonStartCommand } from "./commands/daemon.js";
import { initCommand } from "./commands/init.js";
import { localStatusCommand, localStopCommand, localLogsCommand } from "./commands/local.js";
import { mcpCommand } from "./commands/mcp.js";
import { configureOutput } from "./lib/output.js";

const program = new Command();

program
  .name("cv")
  .description("Context Vault CLI — local or cloud, human or agent friendly.")
  .version("0.6.1")
  .option("--json", "machine-readable JSON output (agent mode)")
  .option("--quiet", "suppress banners, colors, and prompts")
  .showSuggestionAfterError(true);

// Resolve global output mode before any command runs so every command can read
// it via lib/output.js. Honors CONTEXTVAULT_JSON / CONTEXTVAULT_QUIET env too.
program.hook("preAction", (thisCommand) => {
  const opts = thisCommand.opts() as { json?: boolean; quiet?: boolean };
  configureOutput({ json: opts.json, quiet: opts.quiet });
});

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

agent
  .command("perms <actor_id>")
  .description("View or edit an agent/operator's capabilities (owner-only to edit).")
  .option("--allow <caps>", "comma-separated caps to grant, e.g. 'create,update_own'")
  .option("--deny <caps>", "comma-separated caps to revoke, e.g. 'delete,move,update_any'")
  .option("--scope <pattern>", "artifact pattern the grant applies to (default ctx://<ws>/**)")
  .option("--json", "emit JSON (agent-friendly)")
  .action(async (actorId: string, opts) => {
    await agentPermsCommand(actorId, opts);
  });

const watch = program
  .command("watch")
  .description("Mirror a local directory into the vault (live sync). Also: watch list | stop.");

watch
  .command("start <dir>", { isDefault: true })
  .description("Watch a directory and push new + changed files. (Default: `cv watch <dir>`.)")
  .requiredOption("--to <vault-path>", "destination path inside the vault, e.g. engineering/local")
  .option("--once", "do one sync and exit (no watching)")
  .option("--dry-run", "log what would be pushed without uploading")
  .option("--force", "ignore the local state file and push every file")
  .option("--background", "run the live watcher detached in the background")
  .action(async (dir: string, opts) => {
    await watchCommand(dir, opts);
  });

watch
  .command("list")
  .description("List background watches started with --background.")
  .action(() => {
    watchListCommand();
  });

watch
  .command("stop [id]")
  .description("Stop a background watch (or all of them if no id given).")
  .action((id?: string) => {
    watchStopCommand(id);
  });

program
  .command("push-folder <dir>")
  .description("Recursive one-shot upload. Skips existing artifacts unless --force.")
  .requiredOption("--to <vault-path>", "destination path inside the vault, e.g. engineering/imports")
  .option("--force", "overwrite (create new version) when destination exists")
  .action(async (dir: string, opts) => {
    await pushFolderCommand(dir, opts);
  });

program
  .command("init [path]")
  .description("Create a local-only vault on this machine (no cloud, no login).")
  .option("--port <n>", "daemon port (default 7777)")
  .option("-w, --workspace <id>", "local workspace id (default 'local')")
  .option("-n, --name <name>", "display name for the vault (default 'Local Vault')")
  .option("--no-start", "scaffold + record the profile but don't launch the daemon")
  .option("--foreground", "run the daemon attached to this terminal")
  .action(async (path: string | undefined, opts) => {
    await initCommand(path, opts);
  });

program
  .command("mcp")
  .description("Serve the active vault over MCP (stdio) so any AI agent can use it.")
  .action(async () => {
    await mcpCommand();
  });

const local = program
  .command("local")
  .description("Manage the background local-vault daemon (see `cv init`).");

local
  .command("status")
  .description("Show whether the local vault daemon is running.")
  .action(async () => {
    await localStatusCommand();
  });

local
  .command("stop")
  .description("Stop the local vault daemon.")
  .action(async () => {
    await localStopCommand();
  });

local
  .command("logs")
  .description("Print the tail of the local vault daemon log.")
  .option("-n, --lines <n>", "number of lines (default 40)")
  .action((opts) => {
    localLogsCommand(opts);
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
