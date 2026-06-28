import chalk from "chalk";
import { call, callDaemon, CvError } from "../lib/client.js";
import { getActiveCredential, getApiBase, getCredentialsPath, isLocalCredential } from "../lib/config.js";
import { emitError, emitJson, info, isJson } from "../lib/output.js";

interface WhoAmIResponse {
  org: { id: string; name: string; myRole?: "owner" | "member" };
}
interface HealthResponse {
  ok: boolean;
  storage?: { kind?: string };
}

export async function whoamiCommand(): Promise<void> {
  const cred = getActiveCredential();
  if (!cred) {
    emitError("not_logged_in", "No active workspace — run `cv login` (cloud) or `cv init` (local).");
    process.exit(1);
  }

  // Local profile: verify by hitting the daemon's /health (no cloud org route).
  if (isLocalCredential(cred)) {
    try {
      const h = await callDaemon<HealthResponse>("/health");
      if (isJson()) {
        emitJson({ ok: h.ok, mode: "local", workspace: cred.org_id, daemon_base: cred.daemon_base, storage: h.storage?.kind });
        return;
      }
      info(chalk.gray(`Mode:          `) + "local");
      info(chalk.gray(`Daemon:        `) + (cred.daemon_base ?? "?"));
      info(chalk.gray(`Workspace:     `) + chalk.bold(cred.org_id));
      info(chalk.gray(`Storage:       `) + (h.storage?.kind ?? "?"));
      info(chalk.gray(`Status:        `) + (h.ok ? chalk.green("healthy") : chalk.red("unhealthy")));
    } catch (e: unknown) {
      emitError("daemon_unreachable", `local daemon unreachable at ${cred.daemon_base} — is it running? (cv local status)`);
      void e;
      process.exit(1);
    }
    return;
  }

  // Cloud profile: confirm the token still works by hitting /api/orgs/{id}.
  try {
    const r = await call<WhoAmIResponse>(`/api/orgs/${encodeURIComponent(cred.org_id)}`);
    if (isJson()) {
      emitJson({ ok: true, mode: "cloud", workspace: cred.org_id, name: r.org.name, role: r.org.myRole, api_base: getApiBase() });
      return;
    }
    info(chalk.gray(`API base:      `) + getApiBase());
    info(chalk.gray(`Credentials:   `) + getCredentialsPath());
    info(chalk.gray(`Workspace:     `) + chalk.bold(cred.org_id));
    info(chalk.gray(`Name:          `) + r.org.name);
    if (r.org.myRole) info(chalk.gray(`Role:          `) + r.org.myRole);
  } catch (e: unknown) {
    if (e instanceof CvError) {
      emitError(e.code, `failed to verify token: ${e.code} (${e.status})`);
      if (e.status === 401 && !isJson()) {
        console.error(chalk.gray(`Your token may have been revoked. Run \`cv login\` again.`));
      }
    } else {
      emitError("transport_error", `failed to verify token: ${(e as Error).message}`);
    }
    process.exit(1);
  }
}
