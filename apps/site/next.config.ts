import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { localeRewrites } from "./src/i18n/locale-rewrites";
import { robotsHeaderFor } from "./src/config/indexing";
import { securityHeaders } from "./src/config/security-headers";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  // `packages/shared` se publica como ESM compilado; Next lo transpila igual que apps/smartprop.
  transpilePackages: ["@smartprop/shared"],
  // Idioma principal sin prefijo: ver src/i18n/locale-rewrites.ts.
  async rewrites() {
    return { beforeFiles: localeRewrites() };
  },
  async headers() {
    const robots = robotsHeaderFor(process.env.VERCEL_ENV);
    const headers = [
      ...securityHeaders({
        isDev: process.env.NODE_ENV !== "production",
        isDeployed: Boolean(process.env.VERCEL_ENV),
        // Origen de las teselas del mapa (proveedor comercial, URL configurable).
        extraImgOrigins: [process.env.MAP_TILES_ORIGIN],
      }),
      ...(robots ? [robots] : []),
    ];
    return [{ source: "/:path*", headers }];
  },
};

export default withNextIntl(config);
