import path from "node:path";
import type { NextConfig } from "next";

// Pin the workspace root to this folder. Without it, Next.js walks up looking for lockfiles and, if
// a parent folder has a package-lock.json (e.g. C:\Users\<you>\), nests the standalone build one
// folder deeper (.next/standalone/AgenticRoom/), which breaks packaging.
const root = path.resolve(import.meta.dirname);

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: root,
  turbopack: { root },
};

export default nextConfig;
