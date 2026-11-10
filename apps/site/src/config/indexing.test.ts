import { afterEach, describe, expect, it, vi } from "vitest";
import config from "../../next.config";
import robots from "@/app/robots";
import { buildRootMetadata } from "@/lib/seo/metadata";
import { parsePublicEnv } from "./env";
import { robotsHeaderFor } from "./indexing";

afterEach(() => vi.unstubAllEnvs());

describe("noindex fuera de produccion", () => {
  it.each([["preview"], ["development"], [undefined]])(
    "VERCEL_ENV=%s: header, metadata y robots.txt bloquean",
    async (vercelEnv) => {
      expect(robotsHeaderFor(vercelEnv)).toEqual({
        key: "X-Robots-Tag",
        value: "noindex, nofollow",
      });

      const env = parsePublicEnv(vercelEnv ? { VERCEL_ENV: vercelEnv } : {});
      expect(buildRootMetadata(env).robots).toEqual({ index: false, follow: false });

      vi.stubEnv("VERCEL_ENV", vercelEnv);
      expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" });
    },
  );

  it("next.config emite X-Robots-Tag fuera de produccion", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const headers = await config.headers?.();
    expect(headers).toEqual([
      { source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ]);
  });
});

describe("produccion", () => {
  it("no agrega header ni noindex y publica sitemap", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.inmobiliaria-ejemplo.com.ar");
    expect(robotsHeaderFor("production")).toBeNull();
    expect(await config.headers?.()).toEqual([]);
    expect(buildRootMetadata(parsePublicEnv(process.env)).robots).toBeUndefined();
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/" },
      sitemap: "https://www.inmobiliaria-ejemplo.com.ar/sitemap.xml",
    });
  });
});
