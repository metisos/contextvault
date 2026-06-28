import { defineConfig } from "tsup";

// SDK-only build. The `cv` CLI now lives in the separate `contextvault` package.
//   dist/sdk/index.js — the library entrypoint (import { CVClient } from "contextvault-client")
export default defineConfig({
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
});
