import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

const currentDir = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  transpilePackages: ["@acg/db"],
  outputFileTracingRoot: join(currentDir, "../.."),
};

export default nextConfig;
