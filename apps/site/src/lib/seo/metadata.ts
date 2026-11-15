import type { Metadata } from "next";
import type { PublicEnv } from "@/config/env";

/**
 * Metadata raiz del sitio de un tenant. `metadataBase` sale del dominio propio (`NEXT_PUBLIC_SITE_URL`), asi
 * canonicos y `hreflang` relativos se vuelven absolutos. Fuera de produccion agrega `robots: noindex` (el header
 * `X-Robots-Tag` lo pone next.config.ts).
 */
export function buildRootMetadata(
  env: Pick<PublicEnv, "NEXT_PUBLIC_SITE_URL" | "isProduction">,
  brandName: string,
  /** Vista previa del borrador (draft mode): siempre `noindex, nofollow`, tambien en produccion. */
  preview = false,
): Metadata {
  return {
    metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
    title: { default: brandName, template: `%s | ${brandName}` },
    openGraph: { siteName: brandName, type: "website" },
    ...(env.isProduction && !preview ? {} : { robots: { index: false, follow: false } }),
  };
}
