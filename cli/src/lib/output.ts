// Global output mode for agent-friendliness. Humans get colored prose; agents
// pass --json (stable JSON on stdout) and/or --quiet (suppress chrome). Env
// CONTEXTVAULT_JSON=1 / CONTEXTVAULT_QUIET=1 are honored too, so a calling
// agent can set them once instead of threading flags through every command.
//
// configureOutput() is called once from the CLI entrypoint's preAction hook
// with the parsed global flags; everything else reads the resolved state.

let jsonMode = false;
let quietMode = false;

export function configureOutput(opts: { json?: boolean; quiet?: boolean }): void {
  jsonMode = Boolean(opts.json) || process.env.CONTEXTVAULT_JSON === "1";
  quietMode = Boolean(opts.quiet) || process.env.CONTEXTVAULT_QUIET === "1";
  if (jsonMode || quietMode) {
    // Suppress chalk colors so JSON/quiet output is clean and parseable.
    process.env.FORCE_COLOR = "0";
  }
}

export function isJson(): boolean {
  return jsonMode || process.env.CONTEXTVAULT_JSON === "1";
}

export function isQuiet(): boolean {
  return quietMode || process.env.CONTEXTVAULT_QUIET === "1";
}

/** Emit one line of stable JSON to stdout (the agent-facing contract). */
export function emitJson(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

/** Human prose to stdout — suppressed in --json and --quiet modes. */
export function info(msg = ""): void {
  if (!isJson() && !isQuiet()) console.log(msg);
}

/** Errors always go to stderr. In --json mode, emit a structured error too. */
export function emitError(code: string, message: string): void {
  if (isJson()) {
    process.stderr.write(JSON.stringify({ ok: false, error: code, message }) + "\n");
  } else {
    process.stderr.write(message + "\n");
  }
}
