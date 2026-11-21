import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { localeRewrites } from "./src/i18n/locale-rewrites";
import { robotsHeaderFor } from "./src/config/indexing";
import { previewHeadersRule, previewRoutesHeadersRule } from "./src/config/preview-headers";
import { cspOptionsFromEnv, securityHeaders } from "./src/config/security-headers";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const config: NextConfig = {
  // Solo para la corrida E2E (dos instancias del mismo build, cada una con su cache de ISR); en Vercel queda `.next`.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  agentRules: false,
  // `packages/shared` se publica como ESM compilado; Next lo transpila igual que apps/smartprop.
  transpilePackages: ["@smartprop/shared"],
  // Fotos por Cloudinary con su propio loader (src/lib/images): `next/image` no pasa por el optimizador de Next.
  images: { loader: "custom", loaderFile: "./src/lib/images/loader.ts" },
  // Idioma principal sin prefijo: ver src/i18n/locale-rewrites.ts.
  async rewrites() {
    return { beforeFiles: localeRewrites() };
  },
  async headers() {
    const robots = robotsHeaderFor(process.env.VERCEL_ENV);
    const headers = [
      // CSP base, fijada en el build. El origen de las teselas del mapa NO va aca: `next.config` se evalua al compilar
      // y un mismo build sirve a varios tenants y entornos. El proxy (`src/proxy.ts`) la reemplaza por la de runtime.
      ...securityHeaders(cspOptionsFromEnv(process.env)),
      ...(robots ? [robots] : []),
    ];
    return [
      { source: "/:path*", headers },
      // Con el draft mode activo (vista previa del borrador): nunca cacheable ni indexable. Gana por ir despues.
      previewHeadersRule(),
      previewRoutesHeadersRule(),
    ];
  },
};

export default withNextIntl(config);
