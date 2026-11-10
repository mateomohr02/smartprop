import type { NextConfig } from "next";
import { robotsHeaderFor } from "./src/config/indexing";

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  async headers() {
    const robots = robotsHeaderFor(process.env.VERCEL_ENV);
    return robots ? [{ source: "/:path*", headers: [robots] }] : [];
  },
};

export default config;
