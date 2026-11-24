import type { Metadata } from "next";
import type { PublicEnv } from "@/config/env";

/**
 * Metadata raiz del sitio de un tenant. `metadataBase` sale del dominio propio (`NEXT_PUBLIC_SITE_URL`), asi
 * canonicos y `hreflang` relativos se vuelven absolutos. Fuera de produccion agrega `robots: noindex` (el header
 * `X-Robots-Tag` lo pone next.config.ts; en los hosts de demo, el proxy).
 */
export function buildRootMetadata(
  env: Pick<PublicEnv, "NEXT_PUBLIC_SITE_URL" | "isProduction"> & { isDemoSite?: boolean },
  brandName: string,
  /** Vista previa del borrador (draft mode): siempre `noindex, nofollow`, tambien en produccion. */
  preview = false,
): Metadata {
  return {
    metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
    title: { default: brandName, template: `%s | ${brandName}` },
    openGraph: { siteName: brandName, type: "website" },
    // Fuera de produccion, en la vista previa y en los sitios de demo (D44): `noindex, nofollow`.
    ...(env.isProduction && !preview && !env.isDemoSite
      ? {}
      : { robots: { index: false, follow: false } }),
  };
}
