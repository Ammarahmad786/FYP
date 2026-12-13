import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Only the Docker image sets NEXT_OUTPUT; Vercel builds use their own output format.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  outputFileTracingRoot: path.join(__dirname, "../.."),
  transpilePackages: ["@creatorsync/core"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
