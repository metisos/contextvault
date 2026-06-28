import { defineConfig } from "tsup";

// The `cv` CLI — a single ESM bundle with a shebang so npm puts it on PATH.
// contextvault-client (SDK) and contextvault-daemon stay external (resolved
// from node_modules at runtime).
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  target: "node20",
  clean: true,
  shims: true,
  banner: { js: "#!/usr/bin/env node" },
  sourcemap: true,
});
