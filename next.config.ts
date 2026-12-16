import type { NextConfig } from "next";
import { hostRedirects } from "./utils/site-url";

const nextConfig: NextConfig = {
  env: {
    BUILD_COMMIT: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
  },
  async redirects() {
    return hostRedirects();
  },
};

export default nextConfig;
