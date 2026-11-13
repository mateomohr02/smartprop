import { describe, expect, it } from "vitest";
import { buildPageAlternates } from "./hreflang";

const es = { default: "es", enabled: ["es"] } as const;
const esPt = { default: "es", enabled: ["es", "pt"] } as const;

describe("buildPageAlternates", () => {
  it("home en dos idiomas: canonico, hreflang y x-default al principal", () => {
    const paths = { es: "/", pt: "/" } as const;
    expect(buildPageAlternates(paths, "es", esPt)).toEqual({
      canonical: "/",
      languages: { "es-AR": "/", "pt-BR": "/pt", "x-default": "/" },
    });
    expect(buildPageAlternates(paths, "pt", esPt)).toEqual({
      canonical: "/pt",
      languages: { "es-AR": "/", "pt-BR": "/pt", "x-default": "/" },
    });
  });

  it("con slugs traducidos cada idioma apunta a su propia ruta", () => {
    const paths = { es: "/venta/casa-x", pt: "/venda/casa-x-pt" } as const;
    expect(buildPageAlternates(paths, "pt", esPt).languages).toEqual({
      "es-AR": "/venta/casa-x",
      "pt-BR": "/pt/venda/casa-x-pt",
      "x-default": "/venta/casa-x",
    });
  });

  it("una pagina sin traduccion publica no declara alternates de ese idioma", () => {
    // La publicacion solo existe en es: no hay hreflang ni x-default (un solo idioma).
    expect(buildPageAlternates({ es: "/venta/casa-x" }, "es", esPt)).toEqual({
      canonical: "/venta/casa-x",
      languages: {},
    });
  });

  it("sin la feature i18n (un idioma habilitado) no hay hreflang", () => {
    expect(buildPageAlternates({ es: "/", pt: "/" }, "es", es)).toEqual({
      canonical: "/",
      languages: {},
    });
  });

  it("no incluye idiomas no habilitados aunque haya ruta", () => {
    expect(buildPageAlternates({ es: "/", pt: "/", en: "/" }, "es", esPt).languages).toEqual({
      "es-AR": "/",
      "pt-BR": "/pt",
      "x-default": "/",
    });
  });

  it("falla si la pagina no existe en el idioma actual", () => {
    expect(() => buildPageAlternates({ es: "/" }, "pt", esPt)).toThrow();
  });
});
