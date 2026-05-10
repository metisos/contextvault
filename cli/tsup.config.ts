import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node20",
  clean: true,
  shims: true,
  // Add the shebang so the produced dist/index.js is directly executable
  // as a `bin` script.
  banner: { js: "#!/usr/bin/env node" },
});
