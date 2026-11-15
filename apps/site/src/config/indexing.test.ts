import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../../next.config";
import robots from "@/app/robots";
import { buildRootMetadata } from "@/lib/seo/metadata";
import { parsePublicEnv } from "./env";
import { robotsHeaderFor } from "./indexing";

afterEach(() => vi.unstubAllEnvs());

const NOINDEX = { key: "X-Robots-Tag", value: "noindex, nofollow" };

async function emittedHeaders() {
  const rules = (await config.headers?.()) ?? [];
  // La regla general (la primera) es la de siempre; las otras dos son de la vista previa (M9-05) y solo aplican con
  // la cookie del draft mode o en `/api/preview`: no cambian lo que recibe un visitante normal.
  expect(rules).toHaveLength(3);
  expect(rules[0]?.source).toBe("/:path*");
  expect(rules[0]?.has).toBeUndefined();
  expect(rules[1]?.has).toEqual([{ type: "cookie", key: "__prerender_bypass" }]);
  expect(rules[2]?.source).toBe("/api/preview/:path*");
  return rules[0]?.headers ?? [];
}

describe("noindex fuera de produccion", () => {
  it.each([["preview"], ["development"], [undefined]])(
    "VERCEL_ENV=%s: header, metadata y robots.txt bloquean",
    async (vercelEnv) => {
      expect(robotsHeaderFor(vercelEnv)).toEqual(NOINDEX);

      const env = parsePublicEnv(vercelEnv ? { VERCEL_ENV: vercelEnv } : {});
      expect(buildRootMetadata(env, "Marca").robots).toEqual({ index: false, follow: false });

      vi.stubEnv("VERCEL_ENV", vercelEnv);
      expect(robots().rules).toEqual([{ userAgent: "*", disallow: "/" }]);
    },
  );

  it("next.config emite X-Robots-Tag fuera de produccion (ademas de las cabeceras de seguridad)", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(await emittedHeaders()).toContainEqual(NOINDEX);
  });
});

describe("produccion", () => {
  it("no agrega header ni noindex y publica sitemap con la politica de bots", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.inmobiliaria-ejemplo.com.ar");
    expect(robotsHeaderFor("production")).toBeNull();
    const headers = await emittedHeaders();
    expect(headers.map((h) => h.key)).not.toContain("X-Robots-Tag");
    expect(headers.map((h) => h.key)).toContain("Content-Security-Policy");
    expect(buildRootMetadata(parsePublicEnv(process.env), "Marca").robots).toBeUndefined();
    expect(robots().sitemap).toBe("https://www.inmobiliaria-ejemplo.com.ar/sitemap.xml");
    expect(JSON.stringify(robots().rules)).toContain('"GPTBot"');
  });
});
