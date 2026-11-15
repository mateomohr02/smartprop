import type { MetadataRoute } from "next";
import { COMMERCIAL_PATHS } from "@/modules/commercial/content/site";
import { absoluteUrl } from "@/modules/commercial/lib/seo";

/** Solo las rutas comerciales. El panel, el backoffice y las pantallas de sesion nunca aparecen aca. */
export function buildSitemap(
  env: Readonly<Record<string, string | undefined>> = process.env,
): MetadataRoute.Sitemap {
  return Object.values(COMMERCIAL_PATHS).map((path) => ({ url: absoluteUrl(path, env) }));
}

export default function sitemap(): MetadataRoute.Sitemap {
  return buildSitemap();
}
