import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  // Standalone output bundles a minimal server.js + the node_modules subset
  // actually needed under .next/standalone. Lets self-host deploys ship
  // (a) without the full monorepo (b) with a small Docker layer.
  // Used by `cv daemon start` (PR-F.3) and the Dockerfile (PR-F.4).
  output: "standalone",
};

export default nextConfig;
