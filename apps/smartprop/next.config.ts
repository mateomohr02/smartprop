import type { NextConfig } from "next";
import { headerRulesFor } from "./src/config/indexing";
import { securityHeaderRules } from "./src/config/security-headers";

const nextConfig: NextConfig = {
  basePath: "/smartprop",
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@smartprop/shared"],
  async headers() {
    return [
      ...securityHeaderRules(process.env.NODE_ENV !== "production", process.env.MAP_TILES_ORIGIN),
      ...headerRulesFor(process.env.VERCEL_ENV),
    ];
  },
};

export default nextConfig;
