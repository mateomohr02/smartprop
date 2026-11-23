import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast.js";
import { validSiteInput } from "./site.fixtures.js";
import {
  AA_NORMAL_TEXT,
  THEME_COLOR_LABELS,
  THEME_CSS_VARIABLES,
  THEME_EXTENDED_COLOR_KEYS,
  TenantSiteSaveSchema,
  TenantSiteSchema,
  ThemeColorsSaveSchema,
  ThemeColorsSchema,
  ThemeSaveSchema,
  ThemeSchema,
  checkThemeContrast,
  resolveThemeColors,
  themeToCssVariables,
} from "./index.js";

const full = () => ({ ...validSiteInput().theme.colors });
const legacy = () => {
  const { tertiary, onTertiary, contrast, onContrast, ...rest } = full();
  void [tertiary, onTertiary, contrast, onContrast];
  return rest;
};

describe("D36: colores terciario y contraste", () => {
  it("etiquetas y variables CSS", () => {
    expect(THEME_COLOR_LABELS.tertiary).toBe("Terciario");
    expect(THEME_COLOR_LABELS.onTertiary).toBe("Texto sobre terciario");
    expect(THEME_COLOR_LABELS.contrast).toBe("Contraste");
    expect(THEME_COLOR_LABELS.onContrast).toBe("Texto sobre contraste");
    expect(THEME_CSS_VARIABLES.tertiary).toBe("--color-tertiary");
    expect(THEME_CSS_VARIABLES.onTertiary).toBe("--color-on-tertiary");
    expect(THEME_CSS_VARIABLES.contrast).toBe("--color-contrast");
    expect(THEME_CSS_VARIABLES.onContrast).toBe("--color-on-contrast");
    const vars = themeToCssVariables(ThemeSchema.parse({ colors: full() }));
    expect(vars["--color-tertiary"]).toBe("#4F6B5E");
    expect(vars["--color-on-contrast"]).toBe("#FFFFFF");
  });

  it("leer un tema sin los cuatro campos los deriva y cumple AA", () => {
    const parsed = ThemeColorsSchema.parse(legacy());
    for (const key of THEME_EXTENDED_COLOR_KEYS) expect(parsed[key]).toMatch(/^#[0-9A-F]{6}$/);
    expect(checkThemeContrast(parsed).every((r) => r.ok)).toBe(true);
    expect(
      TenantSiteSchema.safeParse({ ...validSiteInput(), theme: { colors: legacy() } }).success,
    ).toBe(true);
  });

  it("la derivación es determinista y respeta lo que ya viene", () => {
    expect(resolveThemeColors(legacy())).toEqual(resolveThemeColors(legacy()));
    const mixed = ThemeColorsSchema.parse({ ...legacy(), tertiary: "#336699" });
    expect(mixed.tertiary).toBe("#336699");
    expect(contrastRatio(mixed.onTertiary, mixed.tertiary)).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
  });

  it("la derivación garantiza AA para cualquier primario y secundario", () => {
    const samples = [
      "#0B3D5C",
      "#E8A33D",
      "#FFFFFF",
      "#000000",
      "#FF0000",
      "#777777",
      "#00FF00",
      "#7A9BB0",
    ];
    for (const primary of samples) {
      for (const secondary of samples) {
        const c = resolveThemeColors({ ...legacy(), primary, secondary });
        expect(
          contrastRatio(c.onTertiary, c.tertiary),
          `${primary}/${secondary}`,
        ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
        expect(
          contrastRatio(c.onContrast, c.contrast),
          `${primary}/${secondary}`,
        ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
      }
    }
  });

  it("inválido al leer: un terciario enviado con texto sin contraste suficiente", () => {
    const r = ThemeColorsSchema.safeParse({
      ...legacy(),
      tertiary: "#FFFF00",
      onTertiary: "#FFFFFF",
    });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues.map((i) => i.path[0])).toContain("onTertiary");
    expect(r.error.issues[0]?.message).toMatch(/«Texto sobre terciario» y «Terciario» es/);
  });

  it("inválido al leer: contraste con texto sin contraste y hex mal formado", () => {
    const low = ThemeColorsSchema.safeParse({
      ...full(),
      contrast: "#CCCCCC",
      onContrast: "#FFFFFF",
    });
    expect(low.success).toBe(false);
    if (!low.success) expect(low.error.issues.map((i) => i.path[0])).toContain("onContrast");
    const bad = ThemeColorsSchema.safeParse({ ...legacy(), contrast: "azul" });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues[0]?.message).toBe(
        "Contraste: el color debe tener el formato #RRGGBB",
      );
    }
  });

  it("al guardar son obligatorios, uno por uno", () => {
    expect(ThemeColorsSaveSchema.safeParse(full()).success).toBe(true);
    expect(ThemeColorsSaveSchema.safeParse(legacy()).success).toBe(false);
    for (const key of THEME_EXTENDED_COLOR_KEYS) {
      const { [key]: omitted, ...rest } = full();
      void omitted;
      expect(ThemeColorsSaveSchema.safeParse(rest).success, key).toBe(false);
    }
    expect(ThemeSaveSchema.safeParse({ colors: legacy() }).success).toBe(false);
    expect(ThemeSaveSchema.safeParse({ colors: full() }).success).toBe(true);
  });

  it("al guardar también rige AA en los pares nuevos", () => {
    const r = ThemeColorsSaveSchema.safeParse({ ...full(), onTertiary: "#4F6B5F" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.path[0])).toContain("onTertiary");
  });

  it("TenantSiteSaveSchema exige el tema completo y TenantSiteSchema no", () => {
    const old = { ...validSiteInput(), theme: { colors: legacy() } };
    expect(TenantSiteSchema.safeParse(old).success).toBe(true);
    const save = TenantSiteSaveSchema.safeParse(old);
    expect(save.success).toBe(false);
    if (!save.success) {
      expect(save.error.issues.some((i) => i.path.join(".") === "theme.colors.tertiary")).toBe(
        true,
      );
    }
    expect(TenantSiteSaveSchema.safeParse(validSiteInput()).success).toBe(true);
  });
});
