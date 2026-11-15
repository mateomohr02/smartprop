import type { MetadataRoute } from "next";
import { isProductionEnv } from "@/config/indexing";
import { publicBaseUrl } from "@/modules/commercial/lib/seo";

export function buildRobots(vercelEnv: string | undefined): MetadataRoute.Robots {
  if (!isProductionEnv(vercelEnv)) return { rules: { userAgent: "*", disallow: "/" } };
  // basePath /smartprop: las rutas se publican con ese prefijo.
  return {
    rules: {
      userAgent: "*",
      allow: "/smartprop",
      disallow: ["/smartprop/panel", "/smartprop/admin"],
    },
    sitemap: `${publicBaseUrl()}/sitemap.xml`,
  };
}

export default function robots(): MetadataRoute.Robots {
  return buildRobots(process.env.VERCEL_ENV);
}
