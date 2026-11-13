import { describe, expect, it } from "vitest";
import { DEFAULT_SEGMENT, isLocaleSegment, localizedPath, resolveRouteLocale } from "./routing";

const es = { default: "es", enabled: ["es"] } as const;
const esPt = { default: "es", enabled: ["es", "pt"] } as const;
const ptEn = { default: "pt", enabled: ["pt", "en"] } as const;

describe("resolveRouteLocale", () => {
  it("el segmento sin prefijo es el idioma principal del tenant", () => {
    expect(resolveRouteLocale(DEFAULT_SEGMENT, es)).toBe("es");
    expect(resolveRouteLocale(DEFAULT_SEGMENT, ptEn)).toBe("pt");
  });

  it("un idioma habilitado resuelve a si mismo", () => {
    expect(resolveRouteLocale("pt", esPt)).toBe("pt");
    expect(resolveRouteLocale("en", ptEn)).toBe("en");
  });

  it("un idioma no habilitado (sin la feature i18n) es 404", () => {
    expect(resolveRouteLocale("pt", es)).toBeNull();
    expect(resolveRouteLocale("en", esPt)).toBeNull();
  });

  it.each(["xx", "ES", "_default2", "", "pt-BR", "__proto__"])("%j no es un idioma", (segment) => {
    expect(resolveRouteLocale(segment, esPt)).toBeNull();
  });
});

describe("isLocaleSegment", () => {
  it("solo reconoce los idiomas del enum", () => {
    expect(isLocaleSegment("es")).toBe(true);
    expect(isLocaleSegment("pt")).toBe(true);
    expect(isLocaleSegment("fr")).toBe(false);
    expect(isLocaleSegment(undefined)).toBe(false);
  });
});

describe("localizedPath", () => {
  it("el idioma principal va sin prefijo", () => {
    expect(localizedPath("/", "es", "es")).toBe("/");
    expect(localizedPath("/venta/casa-x", "es", "es")).toBe("/venta/casa-x");
  });

  it("los secundarios llevan prefijo", () => {
    expect(localizedPath("/", "pt", "es")).toBe("/pt");
    expect(localizedPath("/venda/casa-x", "pt", "es")).toBe("/pt/venda/casa-x");
  });

  it("si el principal es pt, es pt el que no lleva prefijo", () => {
    expect(localizedPath("/venda/x", "pt", "pt")).toBe("/venda/x");
    expect(localizedPath("/venta/x", "es", "pt")).toBe("/es/venta/x");
  });

  it("rechaza rutas sin barra inicial", () => {
    expect(() => localizedPath("venta", "es", "es")).toThrow();
  });
});
