import type { MetadataRoute } from "next";
import { getPublicEnv } from "@/config/env";
import { buildRobots } from "@/config/robots-policy";

export default function robots(): MetadataRoute.Robots {
  const env = getPublicEnv();
  return buildRobots({
    isProduction: env.isProduction,
    siteUrl: env.NEXT_PUBLIC_SITE_URL,
    isDemoSite: env.isDemoSite,
  });
}
