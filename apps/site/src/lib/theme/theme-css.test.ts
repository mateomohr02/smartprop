import { THEME_CSS_VARIABLES, THEME_FONTS, type Theme } from "@smartprop/shared/site";
import { describe, expect, it } from "vitest";
import { makePublicSite } from "@/test-utils/site-dto";
import { buildThemeCss, fontFamilyFor, usedFonts } from "./theme-css";

const theme = makePublicSite().theme;

describe("buildThemeCss", () => {
  const css = buildThemeCss(theme);

  it("define cada variable del contrato de shared en :root", () => {
    expect(css.startsWith(":root{")).toBe(true);
    expect(css.endsWith("}")).toBe(true);
    for (const name of Object.values(THEME_CSS_VARIABLES)) expect(css).toContain(`${name}:`);
    expect(css).toContain("--color-primary:#1D4ED8");
    expect(css).toContain("--color-on-primary:#FFFFFF");
    expect(css).toContain("--radius:0.5rem");
  });

  it("incluye las variables de fuente de titulos y cuerpo", () => {
    expect(css).toContain("--site-font-heading:var(--font-playfair-display),");
    expect(css).toContain("--site-font-body:var(--font-inter),");
  });

  it("es una sola regla sin etiquetas ni llaves extra", () => {
    expect(css).not.toMatch(/[<>]/);
    expect(css.match(/\{/g)).toHaveLength(1);
  });

  it("fuente del sistema no referencia next/font", () => {
    const system = buildThemeCss({ ...theme, fontHeading: "system", fontBody: "system" });
    expect(system).not.toContain("var(--font-");
  });

  it.each([
    ["color con CSS inyectado", { primary: "#1D4ED8;}body{display:none" }],
    ["color con url()", { primary: "url(//evil)" }],
  ])("rechaza %s aunque el DTO fallara", (_name, colors) => {
    const evil = { ...theme, colors: { ...theme.colors, ...colors } } as Theme;
    expect(() => buildThemeCss(evil)).toThrow("seguro");
  });

  it("cada radio produce una longitud valida", () => {
    for (const radius of ["none", "sm", "md", "lg"] as const) {
      expect(() => buildThemeCss({ ...theme, radius })).not.toThrow();
    }
  });
});

describe("fuentes", () => {
  it("toda fuente de la lista cerrada tiene familia con respaldo del sistema", () => {
    for (const font of THEME_FONTS) {
      const family = fontFamilyFor(font);
      expect(family).toMatch(/(sans-serif|serif)$/);
      if (font !== "system") expect(family).toContain(`var(--font-${font})`);
    }
  });

  it("las serif usan respaldo serif", () => {
    expect(fontFamilyFor("lora")).toContain("Georgia");
    expect(fontFamilyFor("inter")).toContain("system-ui");
  });

  it("usedFonts devuelve solo las de next/font, sin repetir", () => {
    expect(usedFonts({ ...theme, fontHeading: "inter", fontBody: "inter" })).toEqual(["inter"]);
    expect(usedFonts({ ...theme, fontHeading: "system", fontBody: "lora" })).toEqual(["lora"]);
    expect(usedFonts({ ...theme, fontHeading: "system", fontBody: "system" })).toEqual([]);
  });
});
