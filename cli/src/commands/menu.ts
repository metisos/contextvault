// Interactive menu shown when the user runs `cv` with no arguments.
//
// Arrow-key navigation, no slash-commands needed. Each entry dispatches to
// the existing subcommand functions, prompting for any required arguments
// via inquirer's input/select prompts.

import { input, select } from "@inquirer/prompts";
import chalk from "chalk";
import { printBanner } from "../lib/banner.js";
import { getActiveCredential, isLocalCredential, readCredentials } from "../lib/config.js";
import { initCommand } from "./init.js";
import { loginCommand } from "./login.js";
import { logoutCommand } from "./logout.js";
import { whoamiCommand } from "./whoami.js";
import { useCommand, workspacesListCommand } from "./workspaces.js";
import { lsCommand } from "./ls.js";
import { catCommand } from "./cat.js";
import { pushCommand } from "./push.js";
import { pushFolderCommand } from "./push-folder.js";
import { watchCommand } from "./watch.js";
import { agentListCommand, agentRegisterCommand } from "./agent.js";

interface MenuEntry {
  /** Stable id used by the action dispatcher. */
  value: string;
  name: string;
  description?: string;
  /** Hidden when there's no active workspace (e.g. agent register, push). */
  requiresAuth?: boolean;
}

const ENTRIES: MenuEntry[] = [
  { value: "ls", name: "Browse vault            (cv ls)", description: "List departments, folders, and artifacts.", requiresAuth: true },
  { value: "cat", name: "Read artifact           (cv cat)", description: "Print an artifact's body to stdout.", requiresAuth: true },
  { value: "push", name: "Push a file             (cv push)", description: "Upload a local file as a new artifact.", requiresAuth: true },
  { value: "push-folder", name: "Push a folder           (cv push-folder)", description: "Recursive one-shot upload of a directory.", requiresAuth: true },
  { value: "watch", name: "Watch a folder          (cv watch)", description: "Live-sync a local directory into the vault.", requiresAuth: true },
  { value: "agent-register", name: "Register an agent       (cv agent register)", description: "Mint an API key for an agent/operator.", requiresAuth: true },
  { value: "agent-list", name: "List agents             (cv agent list)", description: "Show API-keyed members of this workspace.", requiresAuth: true },
  { value: "whoami", name: "Who am I?               (cv whoami)", description: "Show the active workspace and verify the token.", requiresAuth: true },
  { value: "workspaces", name: "List workspaces         (cv workspaces)", description: "Show every workspace this CLI has credentials for." },
  { value: "use", name: "Switch workspace        (cv use)", description: "Change the active workspace.", requiresAuth: true },
  { value: "init", name: "Create a local vault    (cv init)", description: "Run a vault entirely on this machine — no cloud, no login." },
  { value: "login", name: "Sign in to a workspace  (cv login)", description: "Authorize this device against a workspace." },
  { value: "logout", name: "Sign out                (cv logout)", description: "Remove credentials for a workspace.", requiresAuth: true },
  { value: "exit", name: "Exit", description: "Leave the menu." },
];

export async function menuCommand(): Promise<void> {
  printBanner();

  // First run — no profiles at all: offer the two onboarding paths.
  if (Object.keys(readCredentials().workspaces).length === 0) {
    await firstRunOnboarding();
    return;
  }

  const active = getActiveCredential();
  if (active) {
    const tag = isLocalCredential(active) ? chalk.gray(" · local") : "";
    console.log(
      chalk.gray("  Active workspace: ") +
        chalk.bold(active.org_name ?? active.org_id) +
        chalk.gray(`  (${active.org_id})`) +
        tag,
    );
  } else {
    console.log(chalk.gray("  No active workspace. Sign in to get started."));
  }
  console.log("");

  const isAuth = !!active;
  const choices = ENTRIES.filter((e) => !e.requiresAuth || isAuth).map((e) => ({
    value: e.value,
    name: e.name,
    description: e.description,
  }));

  let pick: string;
  try {
    pick = await select({
      message: "What would you like to do?",
      choices,
      pageSize: 14,
      loop: false,
    });
  } catch (e: unknown) {
    // Ctrl-C / ESC — exit silently.
    if (isAbortError(e)) return;
    throw e;
  }

  console.log("");

  try {
    await dispatch(pick);
  } catch (e: unknown) {
    if (isAbortError(e)) {
      console.log(chalk.gray("\n(cancelled)"));
    } else {
      throw e;
    }
  }
}

async function firstRunOnboarding(): Promise<void> {
  console.log(chalk.gray("  Welcome! Let's get you set up.\n"));
  let pick: "local" | "cloud" | "exit";
  try {
    pick = await select<"local" | "cloud" | "exit">({
      message: "How do you want to use Context Vault?",
      choices: [
        {
          value: "local",
          name: "Create a local vault       (cv init)",
          description: "Runs entirely on this machine. No cloud, no login. Best for trying it out.",
        },
        {
          value: "cloud",
          name: "Connect to the cloud        (cv login)",
          description: "Sign in with your browser to a hosted workspace and your team.",
        },
        { value: "exit", name: "Not now", description: "Leave the menu." },
      ],
      loop: false,
    });
  } catch (e: unknown) {
    if (isAbortError(e)) return;
    throw e;
  }
  console.log("");
  if (pick === "local") {
    await initCommand(undefined, {});
  } else if (pick === "cloud") {
    await loginCommand();
  }
}

async function dispatch(action: string): Promise<void> {
  switch (action) {
    case "exit":
      return;

    case "init":
      await initCommand(undefined, {});
      return;

    case "login":
      await loginCommand();
      return;

    case "whoami":
      await whoamiCommand();
      return;

    case "workspaces":
      workspacesListCommand();
      return;

    case "use": {
      const c = readCredentials();
      const known = Object.values(c.workspaces);
      if (known.length === 0) {
        console.error(chalk.red("no workspaces — run sign-in first"));
        return;
      }
      const choice = await select({
        message: "Switch to which workspace?",
        choices: known.map((w) => ({
          value: w.org_id,
          name: `${w.org_name ?? w.org_id}  ${chalk.gray(w.org_id)}`,
        })),
      });
      useCommand(choice);
      return;
    }

    case "logout": {
      const c = readCredentials();
      const known = Object.values(c.workspaces);
      if (known.length === 0) {
        console.error(chalk.red("nothing to log out of"));
        return;
      }
      const choice = await select({
        message: "Sign out of which workspace?",
        choices: [
          ...known.map((w) => ({
            value: w.org_id,
            name: `${w.org_name ?? w.org_id}  ${chalk.gray(w.org_id)}`,
          })),
          { value: "__ALL__", name: chalk.red("All workspaces") },
        ],
      });
      if (choice === "__ALL__") {
        logoutCommand({ all: true });
      } else {
        logoutCommand({ workspace: choice });
      }
      return;
    }

    case "ls": {
      const path = await input({
        message: "Path to list (leave empty for top level):",
        default: "",
      });
      await lsCommand(path.trim() || undefined);
      return;
    }

    case "cat": {
      const uri = await input({
        message: "Artifact URI or shorthand (e.g. engineering/auth-design-doc):",
      });
      await catCommand(uri.trim(), { meta: true });
      return;
    }

    case "push": {
      const file = await input({
        message: "Local file to upload:",
      });
      const dest = await input({
        message: "Destination (e.g. engineering/docs/) — leave empty for default:",
        default: "",
      });
      const summary = await input({
        message: "Summary (optional):",
        default: "",
      });
      await pushCommand(file.trim(), dest.trim() || undefined, {
        summary: summary.trim() || undefined,
      });
      return;
    }

    case "push-folder": {
      const dir = await input({
        message: "Local directory to upload:",
      });
      const to = await input({
        message: "Vault destination (dept/folder, e.g. engineering/imports):",
      });
      const force = await select({
        message: "Overwrite existing artifacts?",
        choices: [
          { value: false, name: "No — skip files that already exist" },
          { value: true, name: "Yes — push as new versions" },
        ],
      });
      await pushFolderCommand(dir.trim(), { to: to.trim(), force });
      return;
    }

    case "watch": {
      const dir = await input({
        message: "Local directory to watch:",
      });
      const to = await input({
        message: "Vault destination (dept/folder, e.g. engineering/local):",
      });
      const mode = await select({
        message: "Mode?",
        choices: [
          { value: "live", name: "Live watch — push every change until I stop it" },
          { value: "once", name: "One-shot sync — push current contents and exit" },
          { value: "dry", name: "Dry-run — show what would be pushed, don't upload" },
        ],
      });
      await watchCommand(dir.trim(), {
        to: to.trim(),
        once: mode === "once",
        dryRun: mode === "dry",
      });
      return;
    }

    case "agent-register": {
      const name = await input({ message: "Agent display name:" });
      const actorId = await input({
        message: "actor_id (leave empty to derive from name):",
        default: "",
      });
      const type = await select({
        message: "Type?",
        choices: [
          { value: "agent", name: "agent — stateless, per-request" },
          { value: "operator", name: "operator — stateful, heartbeats" },
        ],
      });
      const grants = await input({
        message:
          "Grants (comma-separated, e.g. 'r:**,w:engineering/**'). Empty = read on **:",
        default: "",
      });
      await agentRegisterCommand(name.trim(), actorId.trim() || undefined, {
        type: type as "agent" | "operator",
        grants: grants.trim() || undefined,
      });
      return;
    }

    case "agent-list":
      await agentListCommand();
      return;

    default:
      console.error(chalk.red(`Unknown action: ${action}`));
  }
}

function isAbortError(e: unknown): boolean {
  // inquirer throws an ExitPromptError on Ctrl-C / ESC. We detect by name
  // since the class isn't re-exported from the public API.
  if (!e || typeof e !== "object") return false;
  const name = (e as { name?: string }).name ?? "";
  return name === "ExitPromptError" || name === "AbortError";
}
