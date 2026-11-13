import { describe, expect, it } from "vitest";
import { PAGE_PATH_PATTERN, localeRewrites } from "./locale-rewrites";

/** El patron del parametro `:path` es una regex de `path-to-regexp`; aca se evalua como RegExp de JS. */
const rewritten = (pathname: string) => new RegExp(`^/(${PAGE_PATH_PATTERN})$`).test(pathname);

describe("rutas que se reescriben al idioma principal (/_default)", () => {
  it.each([
    "/venta/casa-x",
    "/venta",
    "/propiedades",
    "/terminos",
    "/politica-de-privacidad",
    "/a/b/c/d",
    "/pt-BR/x",
    "/esquina/y",
    "/api-docs",
    "/entrada",
  ])("%s se reescribe", (pathname) => {
    expect(rewritten(pathname)).toBe(true);
  });

  it.each([
    ["idiomas secundarios", "/pt"],
    ["idiomas secundarios con ruta", "/pt/venda/casa-x"],
    ["en", "/en/sale/house"],
    ["es explicito", "/es/venta/casa"],
    ["handlers", "/api/revalidate"],
    ["handlers (raiz de api)", "/api"],
    ["assets de next", "/_next/static/chunks/a.js"],
    ["robots", "/robots.txt"],
    ["sitemap", "/sitemap.xml"],
    ["sitemaps por indice", "/sitemap/1.xml"],
    ["favicon", "/favicon.ico"],
    ["manifest", "/manifest.webmanifest"],
    ["archivo estatico de public/", "/logo.svg"],
    ["archivo estatico anidado", "/img/hero.webp"],
    ["el segmento interno", "/_default/venta/x"],
  ])("%s no se reescribe: %s", (_name, pathname) => {
    expect(rewritten(pathname)).toBe(false);
  });
});

describe("localeRewrites", () => {
  const rules = localeRewrites();

  it("la home sin prefijo va a /_default", () => {
    expect(rules).toContainEqual({ source: "/", destination: "/_default" });
  });

  it("/_default pedido a mano va al 404 y se evalua antes que las demas", () => {
    expect(rules[0]).toEqual({ source: "/_default/:path*", destination: "/_default/404" });
    expect(rules).toContainEqual({ source: "/_default", destination: "/_default/404" });
  });

  it("el resto va a /_default/<ruta>", () => {
    const rule = rules.find((r) => r.destination === "/_default/:path");
    expect(rule?.source.startsWith("/:path(")).toBe(true);
  });
});
