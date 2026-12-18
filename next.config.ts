import type { NextConfig } from "next";
import { contentSecurityPolicy } from "./utils/csp";
import { APP_PATH, hostRedirects } from "./utils/site-url";

const nextConfig: NextConfig = {
  env: {
    BUILD_COMMIT: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        ...(process.env.VERCEL_ENV === "preview" ? [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] : []),
        { key: "Content-Security-Policy", value: contentSecurityPolicy() },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    }];
  },
  async redirects() {
    return [...hostRedirects(), { source: "/workbench", destination: APP_PATH, permanent: true }];
  },
};

export default nextConfig;
