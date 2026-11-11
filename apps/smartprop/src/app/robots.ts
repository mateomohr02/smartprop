import type { MetadataRoute } from "next";
import { isProductionEnv } from "@/config/indexing";

export function buildRobots(vercelEnv: string | undefined): MetadataRoute.Robots {
  if (!isProductionEnv(vercelEnv)) return { rules: { userAgent: "*", disallow: "/" } };
  // basePath /smartprop: las rutas se publican con ese prefijo.
  return {
    rules: {
      userAgent: "*",
      allow: "/smartprop",
      disallow: ["/smartprop/panel", "/smartprop/admin"],
    },
  };
}

export default function robots(): MetadataRoute.Robots {
  return buildRobots(process.env.VERCEL_ENV);
}
