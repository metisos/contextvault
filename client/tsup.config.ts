import { defineConfig } from "tsup";

// Two build outputs:
//   dist/sdk/index.js — the library entrypoint (import { CVClient } from "contextvault-client")
//   dist/cli/index.js — the `cv` CLI bin (npm i -g contextvault-client → cv login, cv ls, …)
//
// Both are pure ESM. The CLI gets a shebang banner so npm puts the
// resulting script on PATH as an executable.
export default defineConfig([
  {
    entry: {
      "sdk/index": "src/sdk/index.ts",
      "sdk/schemas": "src/sdk/schemas.ts",
      "sdk/errors": "src/sdk/errors.ts",
      "sdk/openapi": "src/sdk/openapi.ts",
    },
    format: ["esm"],
    target: "node20",
    clean: true,
    dts: true,
    sourcemap: true,
  },
  {
    entry: { "cli/index": "src/cli/index.ts" },
    format: ["esm"],
    target: "node20",
    clean: false,
    shims: true,
    banner: { js: "#!/usr/bin/env node" },
    sourcemap: true,
  },
]);
