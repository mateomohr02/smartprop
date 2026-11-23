import { describe, expect, it } from "vitest";
import {
  AA_NORMAL_TEXT,
  THEME_CONTRAST_PAIRS,
  THEME_FONTS,
  ThemeColorsSchema,
  ThemeSchema,
  checkThemeContrast,
  contrastRatio,
  meetsContrast,
  parseHexColor,
  relativeLuminance,
  suggestTextColor,
  themeToCssVariables,
} from "./index.js";
import { validSiteInput } from "./site.fixtures.js";

const colors = () => validSiteInput().theme.colors;

describe("contraste WCAG (función pura)", () => {
  it("negro sobre blanco es 21:1 y un color consigo mismo es 1:1", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#336699", "#336699")).toBeCloseTo(1, 5);
  });

  it("es simétrico (el orden de los colores no cambia la relación)", () => {
    expect(contrastRatio("#0B3D5C", "#FFFFFF")).toBeCloseTo(
      contrastRatio("#FFFFFF", "#0B3D5C"),
      10,
    );
  });

  it("válido: #767676 sobre blanco cumple AA (4,54:1)", () => {
    expect(contrastRatio("#767676", "#FFFFFF")).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    expect(meetsContrast("#767676", "#FFFFFF")).toBe(true);
  });

  it("inválido: #777777 sobre blanco no cumple AA (4,48:1): el límite es exacto, no se redondea", () => {
    expect(contrastRatio("#777777", "#FFFFFF")).toBeLessThan(AA_NORMAL_TEXT);
    expect(meetsContrast("#777777", "#FFFFFF")).toBe(false);
  });

  it("parseHexColor acepta #RRGGBB y rechaza el resto", () => {
    expect(parseHexColor("#0B3D5C")).toEqual([11, 61, 92]);
    for (const bad of ["0B3D5C", "#FFF", "#GGGGGG", "rgb(0,0,0)", "#0B3D5C00", ""]) {
      expect(parseHexColor(bad)).toBeNull();
    }
    expect(() => relativeLuminance("azul")).toThrow(RangeError);
  });

  it("suggestTextColor propone blanco sobre oscuro y negro sobre claro", () => {
    expect(suggestTextColor("#0B3D5C")).toBe("#FFFFFF");
    expect(suggestTextColor("#E8A33D")).toBe("#000000");
  });
});

describe("ThemeColorsSchema: contraste AA al guardar (D18.9, NF-05)", () => {
  it("válido: el tema del prototipo (#0B3D5C / #E8A33D) cumple todos los pares", () => {
    const parsed = ThemeColorsSchema.safeParse(colors());
    expect(parsed.success).toBe(true);
    expect(checkThemeContrast(colors()).every((r) => r.ok)).toBe(true);
    expect(checkThemeContrast(colors())).toHaveLength(THEME_CONTRAST_PAIRS.length);
  });

  it("inválido: texto gris claro sobre fondo blanco falla, con el campo y la relación en el mensaje", () => {
    const result = ThemeColorsSchema.safeParse({ ...colors(), foreground: "#999999" });
    expect(result.success).toBe(false);
    if (result.success) return;
    const issue = result.error.issues.find((i) => i.path[0] === "foreground");
    expect(issue?.message).toMatch(/«Texto» y «Fondo» es 2,8:1; el mínimo AA es 4,5:1/);
  });

  it("inválido: el color secundario claro con texto blanco falla en `onSecondary`", () => {
    const result = ThemeColorsSchema.safeParse({ ...colors(), onSecondary: "#FFFFFF" });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.map((i) => i.path[0])).toContain("onSecondary");
  });

  it("inválido: el primario como enlace sobre el fondo de secciones también se evalúa", () => {
    const result = ThemeColorsSchema.safeParse({
      ...colors(),
      primary: "#7A9BB0",
      onPrimary: "#000000",
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.some((i) => i.path[0] === "primary")).toBe(true);
  });

  it("válido/inválido: el formato es #RRGGBB (nada de rgb(), nombres ni #RGB)", () => {
    expect(ThemeColorsSchema.safeParse({ ...colors(), primary: "#0b3d5c" }).success).toBe(true);
    for (const bad of ["navy", "#FFF", "rgb(11,61,92)", "#0B3D5C; background:url(x)"]) {
      const r = ThemeColorsSchema.safeParse({ ...colors(), primary: bad });
      expect(r.success).toBe(false);
      if (!r.success)
        expect(r.error.issues[0]?.message).toBe("Primario: el color debe tener el formato #RRGGBB");
    }
  });

  it("inválido: falta un color", () => {
    const { surface: _surface, ...rest } = colors();
    expect(ThemeColorsSchema.safeParse(rest).success).toBe(false);
  });
});

describe("ThemeSchema: fuentes y radio", () => {
  it("válido: fuente de la lista y valores por defecto (system, md)", () => {
    const parsed = ThemeSchema.parse({ colors: colors() });
    expect(parsed.fontHeading).toBe("system");
    expect(parsed.fontBody).toBe("system");
    expect(parsed.radius).toBe("md");
    expect(
      ThemeSchema.safeParse({ colors: colors(), fontBody: "inter", radius: "lg" }).success,
    ).toBe(true);
  });

  it("D36: Plus Jakarta Sans y Manrope son fuentes válidas del tema (títulos y texto)", () => {
    for (const font of ["plus-jakarta-sans", "manrope"]) {
      const parsed = ThemeSchema.parse({ colors: colors(), fontHeading: font, fontBody: font });
      expect(parsed.fontHeading).toBe(font);
      expect(parsed.fontBody).toBe(font);
    }
    expect(THEME_FONTS).toEqual(expect.arrayContaining(["plus-jakarta-sans", "manrope"]));
    // La lista sigue cerrada: el nombre de visualización no es un valor válido.
    expect(
      ThemeSchema.safeParse({ colors: colors(), fontHeading: "Plus Jakarta Sans" }).success,
    ).toBe(false);
  });

  it("inválido: fuente fuera de la lista o radio desconocido", () => {
    expect(ThemeSchema.safeParse({ colors: colors(), fontBody: "Comic Sans" }).success).toBe(false);
    expect(ThemeSchema.safeParse({ colors: colors(), radius: "pill" }).success).toBe(false);
  });
});

describe("themeToCssVariables", () => {
  it("genera las variables de :root con colores en mayúsculas y el radio", () => {
    const vars = themeToCssVariables(ThemeSchema.parse({ colors: colors(), radius: "lg" }));
    expect(vars["--color-primary"]).toBe("#0B3D5C");
    expect(vars["--color-on-secondary"]).toBe("#1A1A1A");
    expect(vars["--radius"]).toBe("1rem");
    expect(Object.keys(vars)).toHaveLength(12);
  });

  it("todo valor generado es de un conjunto cerrado (no puede inyectar CSS)", () => {
    const vars = themeToCssVariables(ThemeSchema.parse({ colors: colors() }));
    for (const value of Object.values(vars)) expect(value).toMatch(/^(#[0-9A-F]{6}|0|[0-9.]+rem)$/);
  });
});
