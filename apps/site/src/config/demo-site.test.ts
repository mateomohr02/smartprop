import { describe, expect, it } from "vitest";
import { buildRootMetadata } from "@/lib/seo/metadata";
import { parsePublicEnv } from "./env";
import { buildRobots } from "./robots-policy";

const prod = (siteUrl: string) =>
  parsePublicEnv({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: siteUrl });

/** D44: los sitios de demo (`<slug>.demo.smartbusiness.ar`) llevan noindex tambien en produccion. */
describe("sitio de demo (D44): noindex", () => {
  it("detecta el host de demo por la variable de entorno del despliegue", () => {
    expect(prod("https://editorial.demo.smartbusiness.ar").isDemoSite).toBe(true);
    expect(prod("https://www.inmobiliaria-ejemplo.com.ar").isDemoSite).toBe(false);
    // Parecidos que NO son demo.
    expect(prod("https://demo.smartbusiness.ar").isDemoSite).toBe(false);
    expect(prod("https://x.demo.smartbusiness.ar.evil.com").isDemoSite).toBe(false);
    expect(parsePublicEnv({}).isDemoSite).toBe(false);
  });

  it("en produccion, un sitio de demo lleva robots noindex, nofollow en la metadata raiz", () => {
    const env = prod("https://editorial.demo.smartbusiness.ar");
    expect(buildRootMetadata(env, "Demo").robots).toEqual({ index: false, follow: false });
  });

  it("un sitio real en produccion sigue siendo indexable", () => {
    const env = prod("https://www.inmobiliaria-ejemplo.com.ar");
    expect(buildRootMetadata(env, "Marca").robots).toBeUndefined();
  });

  it("robots.txt de una demo en produccion: Disallow total y sin sitemap", () => {
    const env = prod("https://essential.demo.smartbusiness.ar");
    const robots = buildRobots({
      isProduction: env.isProduction,
      siteUrl: env.NEXT_PUBLIC_SITE_URL,
      isDemoSite: env.isDemoSite,
    });
    expect(robots).toEqual({ rules: [{ userAgent: "*", disallow: "/" }] });
  });

  it("robots.txt de un sitio real en produccion no cambia (con sitemap)", () => {
    const robots = buildRobots({
      isProduction: true,
      siteUrl: "https://www.inmobiliaria-ejemplo.com.ar",
      isDemoSite: false,
    });
    expect(robots.sitemap).toBe("https://www.inmobiliaria-ejemplo.com.ar/sitemap.xml");
  });
});
