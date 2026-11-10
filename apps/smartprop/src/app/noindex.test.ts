import { describe, expect, it } from "vitest";
import nextConfig, { NOINDEX_SOURCES } from "../../next.config";
import { metadata as adminMetadata } from "./(admin)/layout";
import { metadata as panelMetadata } from "./(panel)/layout";
import { metadata as publicMetadata } from "./(public)/page";
import { metadata as rootMetadata } from "./layout";

describe("noindex", () => {
  it("el layout del panel no se indexa", () => {
    expect(panelMetadata.robots).toMatchObject({ index: false });
  });

  it("el layout del backoffice no se indexa", () => {
    expect(adminMetadata.robots).toMatchObject({ index: false });
  });

  it("el sitio comercial no declara noindex", () => {
    expect(publicMetadata.robots).toBeUndefined();
    expect(rootMetadata.robots).toBeUndefined();
  });

  it("la cabecera X-Robots-Tag cubre panel y admin, y no el comercial", async () => {
    expect(nextConfig.basePath).toBe("/smartprop");
    const rules = (await nextConfig.headers?.()) ?? [];
    const sources = rules.map((r) => r.source);

    expect(sources).toEqual(NOINDEX_SOURCES);
    expect(sources).toEqual(
      expect.arrayContaining(["/panel", "/panel/:path*", "/admin", "/admin/:path*"]),
    );
    for (const rule of rules) {
      expect(rule.headers).toContainEqual({ key: "X-Robots-Tag", value: "noindex, nofollow" });
    }
    expect(sources.some((s) => s === "/" || s === "/:path*")).toBe(false);
  });
});
