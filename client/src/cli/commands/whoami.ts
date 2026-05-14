import chalk from "chalk";
import { call, CvError } from "../lib/client.js";
import { getActiveCredential, getApiBase, getCredentialsPath } from "../lib/config.js";

interface WhoAmIResponse {
  org: { id: string; name: string; myRole?: "owner" | "member" };
}

export async function whoamiCommand(): Promise<void> {
  const cred = getActiveCredential();
  if (!cred) {
    console.error(chalk.red("not logged in — run `cv login`"));
    process.exit(1);
  }
  console.log(chalk.gray(`API base:      `) + getApiBase());
  console.log(chalk.gray(`Credentials:   `) + getCredentialsPath());
  console.log(chalk.gray(`Workspace:     `) + chalk.bold(cred.org_id));

  // Confirm the token still works by hitting /api/orgs/{id}. Lets the user
  // distinguish "logged out" from "token revoked" from "daemon unreachable".
  try {
    const r = await call<WhoAmIResponse>(`/api/orgs/${encodeURIComponent(cred.org_id)}`);
    console.log(chalk.gray(`Name:          `) + r.org.name);
    if (r.org.myRole) {
      console.log(chalk.gray(`Role:          `) + r.org.myRole);
    }
  } catch (e: unknown) {
    if (e instanceof CvError) {
      console.error(chalk.red(`failed to verify token: ${e.code} (${e.status})`));
      if (e.status === 401) {
        console.error(chalk.gray(`Your token may have been revoked. Run \`cv login\` again.`));
      }
    } else {
      console.error(chalk.red(`failed to verify token: ${(e as Error).message}`));
    }
    process.exit(1);
  }
}
