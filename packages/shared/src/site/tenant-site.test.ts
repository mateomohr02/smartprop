import { describe, expect, it } from "vitest";
import {
  AboutPropsSchema,
  BlogLatestPropsSchema,
  FeaturedListingsPropsSchema,
  HeroPropsSchema,
  PublicSiteDtoSchema,
  SECTION_REGISTRY,
  SECTION_TYPES,
  SectionSchema,
  ServicesPropsSchema,
  SiteContactSchema,
  SiteHostSchema,
  SiteTrackingSchema,
  TenantSiteSchema,
  checkTenantSiteFeatures,
  isSectionAvailable,
  requiresCookieConsent,
  toPublicSiteDto,
  visibleSections,
  canonicalOrigin,
  type TenantSite,
} from "./index.js";
import { validSiteInput } from "./site.fixtures.js";

const parse = (input: unknown) => TenantSiteSchema.safeParse(input);
const messages = (input: unknown): string[] => {
  const r = parse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};
const site = (): TenantSite => TenantSiteSchema.parse(validSiteInput());

describe("registro de secciones", () => {
  it("cada tipo tiene definición, schema de props y está en la unión discriminada", () => {
    expect(Object.keys(SECTION_REGISTRY).sort()).toEqual([...SECTION_TYPES].sort());
    for (const type of SECTION_TYPES) {
      expect(SECTION_REGISTRY[type].label).not.toBe("");
      const options = (
        SectionSchema as unknown as { options: Array<{ shape: { type: { value: string } } }> }
      ).options;
      expect(options.map((o) => o.shape.type.value)).toContain(type);
    }
  });

  it("el plan habilita por feature: `blog_latest` exige `blog`; el resto va en todos los planes", () => {
    expect(SECTION_REGISTRY.blog_latest.requiredFeature).toBe("blog");
    expect(isSectionAvailable("blog_latest", ["blog"])).toBe(true);
    expect(isSectionAvailable("blog_latest", [])).toBe(false);
    expect(isSectionAvailable("hero", [])).toBe(true);
    expect(isSectionAvailable("blog_latest", new Set(["blog"] as const))).toBe(true);
  });

  it("props por tipo: válido e inválido de cada una", () => {
    expect(HeroPropsSchema.safeParse({ headline: { es: "Tu casa" } }).success).toBe(true);
    expect(HeroPropsSchema.safeParse({ headline: {} }).success).toBe(false);
    expect(HeroPropsSchema.parse({ headline: { es: "x" } }).showSearch).toBe(true);

    expect(
      FeaturedListingsPropsSchema.safeParse({ title: { es: "D" }, maxItems: 12 }).success,
    ).toBe(true);
    expect(
      FeaturedListingsPropsSchema.safeParse({ title: { es: "D" }, maxItems: 13 }).success,
    ).toBe(false);
    expect(FeaturedListingsPropsSchema.safeParse({ title: { es: "D" }, maxItems: 2 }).success).toBe(
      false,
    );
    expect(
      FeaturedListingsPropsSchema.safeParse({ title: { es: "D" }, maxItems: 4.5 }).success,
    ).toBe(false);

    const item = { title: { es: "T" }, description: { es: "D" } };
    expect(ServicesPropsSchema.safeParse({ title: { es: "S" }, items: [item] }).success).toBe(true);
    expect(ServicesPropsSchema.safeParse({ title: { es: "S" }, items: [] }).success).toBe(false);
    expect(
      ServicesPropsSchema.safeParse({ title: { es: "S" }, items: Array(9).fill(item) }).success,
    ).toBe(false);

    expect(AboutPropsSchema.safeParse({ title: { es: "N" }, body: { es: "Texto" } }).success).toBe(
      true,
    );
    expect(
      AboutPropsSchema.safeParse({ title: { es: "N" }, body: { es: "x".repeat(3001) } }).success,
    ).toBe(false);

    expect(BlogLatestPropsSchema.safeParse({ title: { es: "B" } }).success).toBe(true);
    expect(BlogLatestPropsSchema.safeParse({ title: { es: "B" }, maxItems: 7 }).success).toBe(
      false,
    );
  });

  it("una sección valida las props de SU tipo: las de otro tipo no sirven", () => {
    const ok = { type: "hero", enabled: true, props: { headline: { es: "Hola" } } };
    expect(SectionSchema.safeParse(ok).success).toBe(true);
    expect(
      SectionSchema.safeParse({ ...ok, props: { title: { es: "Hola" }, maxItems: 5 } }).success,
    ).toBe(false);
    expect(SectionSchema.safeParse({ ...ok, type: "carousel" }).success).toBe(false);
    expect(SectionSchema.safeParse({ ...ok, enabled: "si" }).success).toBe(false);
  });

  it("las imágenes se referencian por cloudinaryId válido", () => {
    const hero = (cloudinaryId: string) => ({
      headline: { es: "Hola" },
      backgroundImage: { cloudinaryId },
    });
    expect(HeroPropsSchema.safeParse(hero("tenants/mohr/hero")).success).toBe(true);
    expect(HeroPropsSchema.safeParse(hero("https://evil.example/x.png")).success).toBe(false);
    expect(HeroPropsSchema.safeParse(hero("sin-carpeta")).success).toBe(false);
  });
});

describe("TenantSiteSchema", () => {
  it("válido: la configuración completa del tenant de ejemplo", () => {
    const r = parse(validSiteInput());
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.tracking).toEqual({});
      expect(r.data.theme.radius).toBe("md");
    }
  });

  it("inválido: versión de esquema desconocida", () => {
    expect(parse({ ...validSiteInput(), schemaVersion: 2 }).success).toBe(false);
  });

  it("válido/inválido: el orden de las secciones es el del array y un tipo no se repite", () => {
    const input = validSiteInput();
    const reversed = { ...input, sections: [...input.sections].reverse() };
    const r = TenantSiteSchema.parse(reversed);
    expect(r.sections.map((s) => s.type)).toEqual([...input.sections].reverse().map((s) => s.type));

    const dup = { ...input, sections: [input.sections[0]!, ...input.sections.slice(0, 4)] };
    expect(messages(dup)).toContain("sections.1.type: La sección «Hero» está repetida");
    const tooMany = { ...input, sections: [...input.sections, input.sections[0]!] };
    expect(parse(tooMany).success).toBe(false);
  });

  it("válido/inválido: el idioma principal debe figurar en todo texto cargado", () => {
    const missing = validSiteInput();
    (missing.sections[1]!.props as { title: object }).title = { pt: "Destaques" };
    expect(messages(missing)).toContain(
      "sections.1.props.title: Falta el texto en el idioma principal (es)",
    );

    const legal = validSiteInput();
    (legal.legal.privacy as { title: object }).title = { en: "Privacy" };
    expect(messages(legal).some((m) => m.startsWith("legal.privacy.title:"))).toBe(true);

    const ptDefault = validSiteInput();
    ptDefault.locales = { default: "pt", enabled: ["pt"] };
    expect(messages(ptDefault).length).toBeGreaterThan(0); // los textos solo tienen es
  });

  it("inválido: idioma principal fuera de los habilitados", () => {
    expect(
      parse({ ...validSiteInput(), locales: { default: "es", enabled: ["pt"] } }).success,
    ).toBe(false);
  });

  it("inválido: falta una sección obligatoria del contenido legal", () => {
    const input = validSiteInput();
    expect(parse({ ...input, legal: { terms: input.legal.terms } }).success).toBe(false);
  });

  it("no acepta texto de otro idioma desconocido ni HTML como tipo (los textos son planos)", () => {
    const input = validSiteInput();
    (input.sections[0]!.props as { headline: object }).headline = { es: "Hola", fr: "Salut" };
    expect(parse(input).success).toBe(false);
  });
});

describe("contacto, redes y tracking", () => {
  it("teléfono y WhatsApp en formato internacional", () => {
    expect(
      SiteContactSchema.safeParse({ phone: "+543434123456", whatsapp: "+5493434123456" }).success,
    ).toBe(true);
    for (const bad of ["3434123456", "+54 9 343 4123456", "0054343", "+0123456789"]) {
      expect(SiteContactSchema.safeParse({ whatsapp: bad }).success).toBe(false);
    }
  });

  it("redes: https y dominio de esa red, sin credenciales", () => {
    const ok = (social: object) => SiteContactSchema.safeParse({ social }).success;
    expect(ok({ instagram: "https://www.instagram.com/mohr" })).toBe(true);
    expect(ok({ facebook: "https://facebook.com/mohr" })).toBe(true);
    expect(ok({ instagram: "http://www.instagram.com/mohr" })).toBe(false);
    expect(ok({ instagram: "https://evil.example/instagram.com" })).toBe(false);
    expect(ok({ instagram: "https://instagram.com.evil.example/x" })).toBe(false);
    expect(ok({ instagram: "https://user:pass@instagram.com/x" })).toBe(false);
    expect(ok({ facebook: "https://www.instagram.com/mohr" })).toBe(false);
  });

  it("tracking: formatos de GA4, Meta Pixel y GTM; el banner de cookies depende de ellos (RT-07)", () => {
    expect(
      SiteTrackingSchema.safeParse({
        ga4MeasurementId: "G-ABCD1234EF",
        metaPixelId: "123456789012345",
        gtmContainerId: "GTM-ABC123",
      }).success,
    ).toBe(true);
    expect(SiteTrackingSchema.safeParse({ ga4MeasurementId: "UA-123" }).success).toBe(false);
    expect(SiteTrackingSchema.safeParse({ metaPixelId: "abc" }).success).toBe(false);
    expect(SiteTrackingSchema.safeParse({ gtmContainerId: "GTM-" }).success).toBe(false);

    expect(requiresCookieConsent({})).toBe(false);
    expect(requiresCookieConsent(undefined)).toBe(false);
    expect(requiresCookieConsent({ ga4MeasurementId: "G-ABCD1234EF" })).toBe(true);
    expect(requiresCookieConsent({ metaPixelId: "123456789" })).toBe(true);
    expect(requiresCookieConsent({ gtmContainerId: "GTM-ABC123" })).toBe(true);
  });
});

describe("dominio canónico", () => {
  it("válido: nombre DNS en minúsculas, con o sin www", () => {
    expect(SiteHostSchema.safeParse("inmobiliariamohr.com.ar").success).toBe(true);
    expect(SiteHostSchema.safeParse("www.inmobiliariamohr.com.ar").success).toBe(true);
    expect(canonicalOrigin("inmobiliariamohr.com.ar")).toBe("https://inmobiliariamohr.com.ar");
  });
  it("inválido: IP, localhost, puerto, ruta, esquema, usuario o mayúsculas", () => {
    for (const bad of [
      "127.0.0.1",
      "localhost",
      "mohr.com:8080",
      "mohr.com/ruta",
      "https://mohr.com",
      "u@mohr.com",
      "Mohr.com",
      "",
    ]) {
      expect(SiteHostSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("secciones y plan (L07, D1.1)", () => {
  it("visible = el plan la habilita Y el tenant la tiene activa; el orden se conserva", () => {
    const s = site();
    expect(visibleSections(s.sections, ["blog"]).map((x) => x.type)).toEqual([
      "hero",
      "featured_listings",
      "services",
      "blog_latest",
    ]);
    // `about` está desactivada por el tenant; `blog_latest` sin la feature queda oculta (no borrada)
    expect(visibleSections(s.sections, []).map((x) => x.type)).toEqual([
      "hero",
      "featured_listings",
      "services",
    ]);
    expect(s.sections.some((x) => x.type === "blog_latest")).toBe(true);
  });

  it("válido: una config que respeta el plan no tiene observaciones", () => {
    expect(checkTenantSiteFeatures(site(), ["blog", "i18n"])).toEqual([]);
  });

  it("inválido: dejar activa una sección o un idioma que el plan no incluye", () => {
    const issues = checkTenantSiteFeatures(site(), []);
    expect(issues.map((i) => i.field)).toEqual(["sections.4.enabled", "locales.enabled"]);
    expect(issues[0]).toMatchObject({
      code: "FEATURE_NOT_AVAILABLE",
      message: "La sección «Del blog» no está incluida en el plan del cliente",
    });
  });

  it("una sección sin la feature pero desactivada por el tenant es válida", () => {
    const s = site();
    const blog = s.sections.find((x) => x.type === "blog_latest")!;
    blog.enabled = false;
    s.locales = { default: "es", enabled: ["es"] };
    expect(checkTenantSiteFeatures(s, [])).toEqual([]);
  });
});

describe("PublicSiteDto (`/public/site`)", () => {
  const ctx = {
    version: 7,
    canonicalHost: "inmobiliariamohr.com.ar",
    features: ["blog", "i18n"] as const,
    legalName: "Mohr Inmobiliaria S.R.L.",
    brokerLicense: "CCPIER N° 0000",
  };

  it("válido: proyección con secciones visibles, idiomas efectivos y datos legales", () => {
    const dto = toPublicSiteDto(site(), ctx);
    expect(PublicSiteDtoSchema.safeParse(dto).success).toBe(true);
    expect(dto.version).toBe(7);
    expect(dto.sections.map((s) => s.type)).toEqual([
      "hero",
      "featured_listings",
      "services",
      "blog_latest",
    ]);
    expect(dto.sections[0]).not.toHaveProperty("enabled");
    expect(dto.locales).toEqual({ default: "es", enabled: ["es", "pt"] });
    expect(dto.capabilities).toEqual({ blog: true });
    expect(dto.broker).toEqual({
      legalName: "Mohr Inmobiliaria S.R.L.",
      licenseNumber: "CCPIER N° 0000",
    });
  });

  it("downgrade: sin blog ni i18n se oculta la sección y el idioma secundario (sin borrar nada)", () => {
    const s = site();
    const dto = toPublicSiteDto(s, { ...ctx, features: [] });
    expect(dto.sections.map((x) => x.type)).toEqual(["hero", "featured_listings", "services"]);
    expect(dto.locales).toEqual({ default: "es", enabled: ["es"] });
    expect(dto.capabilities.blog).toBe(false);
    expect(s.sections).toHaveLength(5);
  });

  it("lista blanca: no filtra campos ajenos aunque se los pasen", () => {
    const polluted = { ...site(), draftConfig: { x: 1 }, tenantId: "t", revalidateSecretEnc: "s" };
    const dto = toPublicSiteDto(polluted as TenantSite, ctx);
    expect(JSON.stringify(dto)).not.toMatch(/draftConfig|tenantId|revalidateSecretEnc/);
  });

  it("inválido: un dominio que no es un nombre DNS rompe la proyección", () => {
    expect(() => toPublicSiteDto(site(), { ...ctx, canonicalHost: "http://mohr.com" })).toThrow();
  });
});
