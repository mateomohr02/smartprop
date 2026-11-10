import type { Metadata } from "next";
import type { PublicEnv } from "@/config/env";

/** Metadata raiz. Fuera de produccion agrega `robots: noindex` (el header X-Robots-Tag lo pone next.config.ts). */
export function buildRootMetadata(
  env: Pick<PublicEnv, "NEXT_PUBLIC_SITE_URL" | "isProduction">,
): Metadata {
  return {
    metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
    title: "SmartProp",
    description: "Sitio de la inmobiliaria",
    ...(env.isProduction ? {} : { robots: { index: false, follow: false } }),
  };
}
