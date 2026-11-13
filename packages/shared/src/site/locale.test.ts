import { describe, expect, it } from "vitest";
import {
  HREFLANG_X_DEFAULT,
  LOCALES,
  LocaleSchema,
  SiteLocalesSchema,
  buildHreflangAlternates,
  effectiveLocales,
  isTranslationPublic,
  localizedTextSchema,
  pickPublicTranslation,
  publicTranslations,
  resolveLocale,
  resolveLocalizedText,
  resolvePublicListingAccess,
} from "./index.js";
import { translations } from "./site.fixtures.js";

const both = { default: "es", enabled: ["es", "en", "pt"] } as const;

describe("SiteLocalesSchema", () => {
  it("válido: principal incluido en los habilitados", () => {
    expect(SiteLocalesSchema.safeParse({ default: "es", enabled: ["es", "pt"] }).success).toBe(
      true,
    );
    expect(SiteLocalesSchema.safeParse({ default: "pt", enabled: ["pt"] }).success).toBe(true);
  });

  it("inválido: principal fuera de los habilitados, repetidos, vacío o idioma desconocido", () => {
    const outside = SiteLocalesSchema.safeParse({ default: "es", enabled: ["pt"] });
    expect(outside.success).toBe(false);
    if (!outside.success) {
      expect(outside.error.issues[0]?.message).toBe(
        "El idioma principal tiene que estar entre los idiomas habilitados",
      );
    }
    expect(SiteLocalesSchema.safeParse({ default: "es", enabled: ["es", "es"] }).success).toBe(
      false,
    );
    expect(SiteLocalesSchema.safeParse({ default: "es", enabled: [] }).success).toBe(false);
    expect(SiteLocalesSchema.safeParse({ default: "fr", enabled: ["fr"] }).success).toBe(false);
  });

  it("los idiomas son los mismos que los de las traducciones (una sola definición)", () => {
    expect([...LOCALES]).toEqual(["es", "en", "pt"]);
    expect(LocaleSchema.safeParse("pt").success).toBe(true);
  });
});

describe("effectiveLocales: sin la feature i18n solo rige el principal", () => {
  it("con i18n conserva los idiomas; sin i18n (downgrade) queda solo el principal", () => {
    expect(effectiveLocales(both, ["i18n"])).toEqual(both);
    expect(effectiveLocales(both, ["blog"])).toEqual({ default: "es", enabled: ["es"] });
    expect(effectiveLocales(both, new Set())).toEqual({ default: "es", enabled: ["es"] });
  });
});

describe("resolveLocale: locale de respaldo", () => {
  it("válido: un idioma habilitado se respeta", () => {
    expect(resolveLocale("pt", { default: "es", enabled: ["es", "pt"] })).toBe("pt");
  });
  it("inválido: desconocido, no habilitado o no-texto cae al principal (nunca lanza)", () => {
    const locales = { default: "es", enabled: ["es", "pt"] } as const;
    for (const bad of ["fr", "en", "", null, undefined, 42, { x: 1 }]) {
      expect(resolveLocale(bad, locales)).toBe("es");
    }
  });
});

describe("resolveLocalizedText: respaldo al idioma principal", () => {
  it("válido: devuelve el idioma pedido; si falta, el principal", () => {
    expect(resolveLocalizedText({ es: "Hola", pt: "Olá" }, "pt", "es")).toBe("Olá");
    expect(resolveLocalizedText({ es: "Hola" }, "pt", "es")).toBe("Hola");
  });
  it("inválido: sin texto, en blanco o sin principal devuelve null", () => {
    expect(resolveLocalizedText(undefined, "pt", "es")).toBeNull();
    expect(resolveLocalizedText({ es: "  " }, "es", "es")).toBeNull();
    expect(resolveLocalizedText({ en: "Hi" }, "pt", "es")).toBeNull();
  });
});

describe("localizedTextSchema", () => {
  const schema = localizedTextSchema(20);
  it("válido: al menos un idioma, con salto de línea", () => {
    expect(schema.safeParse({ es: "Hola\nmundo" }).success).toBe(true);
  });
  it("inválido: vacío, demasiado largo, idioma desconocido, control o bidi", () => {
    expect(schema.safeParse({}).success).toBe(false);
    expect(schema.safeParse({ es: "x".repeat(21) }).success).toBe(false);
    expect(schema.safeParse({ fr: "Salut" }).success).toBe(false);
    expect(schema.safeParse({ es: "a\u0000b" }).success).toBe(false);
    expect(schema.safeParse({ es: "a‮b" }).success).toBe(false);
    expect(schema.safeParse({ es: "   " }).success).toBe(false);
  });
});

describe("sin traducción aprobada no se publica (D1.4, FUN-07)", () => {
  it("el principal es público aunque esté en borrador; un secundario solo si está aprobado", () => {
    expect(isTranslationPublic({ locale: "es", status: "draft" }, "es")).toBe(true);
    expect(isTranslationPublic({ locale: "en", status: "approved" }, "es")).toBe(true);
    expect(isTranslationPublic({ locale: "pt", status: "draft" }, "es")).toBe(false);
  });

  it("una traducción con título o slug en blanco no es pública", () => {
    expect(isTranslationPublic({ locale: "es", status: "approved", title: "  " }, "es")).toBe(
      false,
    );
    expect(isTranslationPublic({ locale: "en", status: "approved", slug: "" }, "es")).toBe(false);
    expect(
      isTranslationPublic({ locale: "en", status: "approved", title: "Ok", slug: "ok" }, "es"),
    ).toBe(true);
  });

  it("publicTranslations exige además que el idioma esté habilitado", () => {
    expect(publicTranslations(translations, both).map((t) => t.locale)).toEqual(["es", "en"]);
    // en no habilitado (downgrade sin i18n): solo queda el principal
    expect(
      publicTranslations(translations, { default: "es", enabled: ["es"] }).map((t) => t.locale),
    ).toEqual(["es"]);
  });

  it("pickPublicTranslation no hace respaldo: pt en borrador => null", () => {
    expect(pickPublicTranslation(translations, "en", both)?.slug).toBe("house-3-bed");
    expect(pickPublicTranslation(translations, "pt", both)).toBeNull();
  });
});

describe("resolvePublicListingAccess: 404 / 410 (D1.3, FUN-05)", () => {
  it("published con traducción pública => ok (200) con la traducción", () => {
    const r = resolvePublicListingAccess("published", translations, "en", both);
    expect(r.access).toBe("ok");
    expect(r.translation?.slug).toBe("house-3-bed");
  });
  it("paused y draft => not_found (404); closed => gone (410)", () => {
    expect(resolvePublicListingAccess("paused", translations, "es", both).access).toBe("not_found");
    expect(resolvePublicListingAccess("draft", translations, "es", both).access).toBe("not_found");
    const closed = resolvePublicListingAccess("closed", translations, "es", both);
    expect(closed.access).toBe("gone");
    expect(closed.translation).toBeNull();
  });
  it("sin traducción pública en ese idioma => 404 aunque la publicación esté publicada o cerrada", () => {
    expect(resolvePublicListingAccess("published", translations, "pt", both).access).toBe(
      "not_found",
    );
    expect(resolvePublicListingAccess("closed", translations, "pt", both).access).toBe("not_found");
  });
  it("idioma no habilitado => 404", () => {
    expect(
      resolvePublicListingAccess("published", translations, "en", {
        default: "es",
        enabled: ["es"],
      }).access,
    ).toBe("not_found");
  });
});

describe("buildHreflangAlternates", () => {
  it("válido: principal primero, hreflang por idioma y x-default apuntando al principal", () => {
    const result = buildHreflangAlternates(
      [
        { locale: "pt", slug: "casa" },
        { locale: "es", slug: "casa-es" },
      ],
      "es",
    );
    expect(result).toEqual([
      { locale: "es", slug: "casa-es", hreflang: "es-AR" },
      { locale: "pt", slug: "casa", hreflang: "pt-BR" },
      { locale: "es", slug: "casa-es", hreflang: HREFLANG_X_DEFAULT },
    ]);
  });
  it("inválido: sin versión en el idioma principal no hay x-default", () => {
    const result = buildHreflangAlternates([{ locale: "pt", slug: "casa" }], "es");
    expect(result.some((a) => a.hreflang === HREFLANG_X_DEFAULT)).toBe(false);
  });
});
