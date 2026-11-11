import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import { ALWAYS_NOINDEX_SOURCES, headerRulesFor, robotsHeaderFor } from "@/config/indexing";
import { metadata as adminMetadata } from "./(admin)/layout";
import { metadata as panelMetadata } from "./(panel)/layout";
import { metadata as publicMetadata } from "./(public)/page";
import { buildRootMetadata } from "./metadata";
import robots, { buildRobots } from "./robots";

const HEADER = { key: "X-Robots-Tag", value: "noindex, nofollow" };

afterEach(() => vi.unstubAllEnvs());

/** next.config tambien lleva las cabeceras de seguridad (M1-08): aca solo importan las reglas de indexacion. */
function noindexRules<T extends { headers: { key: string }[] }>(rules: T[] | undefined): T[] {
  return (rules ?? []).filter((rule) => rule.headers.some((h) => h.key === HEADER.key));
}

describe("noindex fuera de produccion", () => {
  it.each([["preview"], ["development"], [undefined]])(
    "VERCEL_ENV=%s: header, metadata y robots.txt bloquean todo el sitio",
    async (vercelEnv) => {
      expect(robotsHeaderFor(vercelEnv)).toEqual(HEADER);
      expect(headerRulesFor(vercelEnv)).toEqual([{ source: "/:path*", headers: [HEADER] }]);
      expect(buildRootMetadata(vercelEnv).robots).toEqual({ index: false, follow: false });
      expect(buildRobots(vercelEnv).rules).toEqual({ userAgent: "*", disallow: "/" });

      // Cableado real: next.config y robots.ts leen process.env.VERCEL_ENV.
      vi.stubEnv("VERCEL_ENV", vercelEnv);
      expect(noindexRules(await nextConfig.headers?.())).toEqual([
        { source: "/:path*", headers: [HEADER] },
      ]);
      expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" });
    },
  );
});

describe("produccion", () => {
  it("la parte comercial se indexa: sin header global, sin noindex, robots permite", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(robotsHeaderFor("production")).toBeNull();
    expect(buildRootMetadata("production").robots).toBeUndefined();
    expect(publicMetadata.robots).toBeUndefined();
    expect(nextConfig.basePath).toBe("/smartprop");

    const rules = noindexRules(await nextConfig.headers?.());
    const sources = rules.map((r) => r.source);
    expect(sources).toEqual(ALWAYS_NOINDEX_SOURCES);
    expect(sources.some((s) => s === "/" || s === "/:path*")).toBe(false);
    for (const rule of rules) expect(rule.headers).toContainEqual(HEADER);
    // Las pantallas de sesion y de token tampoco se indexan.
    for (const source of [
      "/ingresar",
      "/ingresar/:path*",
      "/recuperar",
      "/restablecer",
      "/invitacion",
      "/sesion/:path*",
    ]) {
      expect(sources).toContain(source);
    }

    expect(robots().rules).toMatchObject({
      allow: "/smartprop",
      disallow: ["/smartprop/panel", "/smartprop/admin"],
    });
  });

  it("panel y admin mantienen noindex en metadata", () => {
    expect(panelMetadata.robots).toMatchObject({ index: false });
    expect(adminMetadata.robots).toMatchObject({ index: false });
  });
});
