import type { NextConfig } from "next";
import { headerRulesFor } from "./src/config/indexing";

const nextConfig: NextConfig = {
  basePath: "/smartprop",
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@smartprop/shared"],
  async headers() {
    return headerRulesFor(process.env.VERCEL_ENV);
  },
};

export default nextConfig;
