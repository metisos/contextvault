// `cv login` — device-flow auth against the Context Vault API.
//
// 1. POST /api/cli/device-code → get a user-facing code + URL
// 2. Print: "Open URL, enter code"
// 3. Poll /api/cli/token until approved or timed out
// 4. Persist the returned cv_ token at ~/.contextvault/credentials.json

import { hostname, platform } from "node:os";
import chalk from "chalk";
import open from "open";
import { call, CvError } from "../lib/client.js";
import { addWorkspaceCredential, getApiBase } from "../lib/config.js";

interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

interface TokenResponse {
  token?: string;
  org_id?: string;
  error?: string;
}

export async function loginCommand(): Promise<void> {
  console.log(chalk.gray(`API base: ${getApiBase()}\n`));

  const label = `${hostname()} · ${platform()}`;
  let init: DeviceCodeResponse;
  try {
    init = await call<DeviceCodeResponse>("/api/cli/device-code", {
      method: "POST",
      body: { device_label: label },
      orgId: false,
    });
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`failed to start login: ${e.code} (${e.status})`));
    } else {
      console.error(chalk.red(`failed to start login: ${(e as Error).message}`));
    }
    process.exit(1);
  }

  // Magic-link style: open the browser automatically. The URL has the
  // user_code embedded so the user just signs in and clicks "Authorize CLI" —
  // no copy/paste, no typing a code. If the browser can't be launched (e.g.
  // headless machine), we fall back to printing the URL + code for manual use.
  console.log(chalk.bold("Opening your browser to authorize this device…"));
  console.log("");
  console.log(chalk.gray(`  ${init.verification_uri_complete}`));
  console.log("");

  try {
    await open(init.verification_uri_complete);
  } catch {
    console.log(
      chalk.yellow(
        "Couldn't open the browser automatically. Open the URL above manually.",
      ),
    );
  }

  console.log(chalk.gray(`If you need to type the code yourself: ${chalk.bold.yellow(init.user_code)}`));
  console.log("");
  console.log(chalk.gray("Waiting for authorization…"));

  const deadline = Date.now() + init.expires_in * 1000;
  let backoff = init.interval * 1000;

  while (Date.now() < deadline) {
    await sleep(backoff);
    try {
      const r = await call<TokenResponse>("/api/cli/token", {
        method: "POST",
        body: { device_code: init.device_code },
        orgId: false,
        allowError: true,
      });
      if (r.token && r.org_id) {
        addWorkspaceCredential({
          orgId: r.org_id,
          token: r.token,
        });
        console.log(chalk.green(`\n✓ Authorized for workspace ${r.org_id}.`));
        console.log(chalk.gray(`Token saved to ~/.contextvault/credentials.json.`));
        console.log(chalk.gray(`Try \`cv whoami\` or \`cv ls\` next.`));
        return;
      }
      if (r.error === "authorization_pending") {
        // Expected — keep polling at the same interval.
        continue;
      }
      if (r.error === "expired_token") {
        console.error(
          chalk.red("\nThe device code expired before authorization. Run `cv login` again."),
        );
        process.exit(1);
      }
      if (r.error === "access_denied") {
        console.error(chalk.red("\nAuthorization was rejected from the browser."));
        process.exit(1);
      }
      // Unknown error — slow polling so we don't hammer.
      backoff = Math.min(backoff * 2, 30_000);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(chalk.yellow(`(transient error: ${msg} — retrying)`));
      backoff = Math.min(backoff * 2, 30_000);
    }
  }

  console.error(chalk.red("\nTimed out waiting for authorization. Run `cv login` again."));
  process.exit(1);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
