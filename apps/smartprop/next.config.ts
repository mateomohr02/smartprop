import type { NextConfig } from "next";

/** Cabecera X-Robots-Tag para las superficies que nunca se indexan (panel y backoffice). */
export const NOINDEX_HEADERS = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];

/** Rutas (relativas al basePath) que llevan noindex. */
export const NOINDEX_SOURCES = ["/panel", "/panel/:path*", "/admin", "/admin/:path*"];

const nextConfig: NextConfig = {
  basePath: "/smartprop",
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@smartprop/shared"],
  async headers() {
    return NOINDEX_SOURCES.map((source) => ({ source, headers: NOINDEX_HEADERS }));
  },
};

export default nextConfig;
