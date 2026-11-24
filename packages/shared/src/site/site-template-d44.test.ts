import { describe, expect, it } from "vitest";
import {
  DEFAULT_SITE_TEMPLATE,
  DEMO_SITES_DOMAIN_SUFFIX,
  type FeatureKey,
  PublicSiteDtoSchema,
  SITE_TEMPLATES,
  SaveSiteDraftSchema,
  SiteTemplateSchema,
  TenantDtoSchema,
  TenantSiteSaveSchema,
  TenantSiteSchema,
  isDemoSiteHost,
  resolveSiteTemplate,
  toPublicSiteDto,
} from "../index.js";
import { validSiteInput } from "./site.fixtures.js";

describe("D44: SiteTemplate", () => {
  it("define los tres valores y el default classic", () => {
    expect([...SITE_TEMPLATES]).toEqual(["classic", "editorial", "essential"]);
    expect(DEFAULT_SITE_TEMPLATE).toBe("classic");
  });

  it("acepta los tres valores y rechaza otros con mensaje en español", () => {
    for (const t of SITE_TEMPLATES) expect(SiteTemplateSchema.safeParse(t).success).toBe(true);
    const bad = SiteTemplateSchema.safeParse("modern");
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues[0]?.message).toBe("La plantilla del sitio no es válida");
    }
    expect(SiteTemplateSchema.safeParse("Classic").success).toBe(false);
    expect(SiteTemplateSchema.safeParse(undefined).success).toBe(false);
  });
});

describe("D44: TenantSite.template", () => {
  it("al leer es opcional: una config anterior a D44 sigue siendo válida y resuelve classic", () => {
    const old = TenantSiteSchema.parse(validSiteInput());
    expect(old.template).toBeUndefined();
    expect(resolveSiteTemplate(old)).toBe("classic");
  });

  it("al leer y al guardar acepta cada variante y la conserva", () => {
    for (const template of SITE_TEMPLATES) {
      const input = { ...validSiteInput(), template };
      expect(TenantSiteSchema.parse(input).template).toBe(template);
      expect(TenantSiteSaveSchema.parse(input).template).toBe(template);
      expect(resolveSiteTemplate(TenantSiteSchema.parse(input))).toBe(template);
    }
  });

  it("rechaza una variante desconocida al leer y al guardar", () => {
    const input = { ...validSiteInput(), template: "modern" };
    for (const schema of [TenantSiteSchema, TenantSiteSaveSchema]) {
      const r = schema.safeParse(input);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues.some((i) => i.path[0] === "template")).toBe(true);
    }
  });

  it("el superadmin la fija en el guardado del borrador (SaveSiteDraftSchema)", () => {
    const ok = SaveSiteDraftSchema.safeParse({
      config: { ...validSiteInput(), template: "editorial" },
    });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.config.template).toBe("editorial");
    expect(
      SaveSiteDraftSchema.safeParse({ config: { ...validSiteInput(), template: "x" } }).success,
    ).toBe(false);
  });

  it("el DTO del tenant (panel) no la expone: el tenant no elige la variante", () => {
    expect(Object.keys(TenantDtoSchema.shape)).not.toContain("template");
  });
});

describe("D44: PublicSiteDto.template", () => {
  const ctx = { version: 3, canonicalHost: "mohr.com.ar", features: [] as FeatureKey[] };

  it("la proyección envía la plantilla resuelta (classic si falta)", () => {
    const dto = toPublicSiteDto(TenantSiteSchema.parse(validSiteInput()), ctx);
    expect(dto.template).toBe("classic");
    const essential = toPublicSiteDto(
      TenantSiteSchema.parse({ ...validSiteInput(), template: "essential" }),
      ctx,
    );
    expect(essential.template).toBe("essential");
  });

  it("el schema público tolera que falte (API anterior) y rechaza un valor inválido", () => {
    const dto = toPublicSiteDto(TenantSiteSchema.parse(validSiteInput()), ctx);
    const { template, ...legacy } = dto;
    void template;
    expect(PublicSiteDtoSchema.safeParse(legacy).success).toBe(true);
    expect(PublicSiteDtoSchema.safeParse({ ...dto, template: "x" }).success).toBe(false);
  });
});

describe("D44: sitios de demo", () => {
  it("el sufijo es demo.smartbusiness.ar", () => {
    expect(DEMO_SITES_DOMAIN_SUFFIX).toBe("demo.smartbusiness.ar");
  });

  it("reconoce <slug>.demo.smartbusiness.ar sin importar mayúsculas ni puerto", () => {
    expect(isDemoSiteHost("norte-demo.demo.smartbusiness.ar")).toBe(true);
    expect(isDemoSiteHost("Editorial.DEMO.smartbusiness.ar")).toBe(true);
    expect(isDemoSiteHost("editorial.demo.smartbusiness.ar:3000")).toBe(true);
  });

  it("rechaza lo que no es un subdominio de demo", () => {
    expect(isDemoSiteHost("demo.smartbusiness.ar")).toBe(false);
    expect(isDemoSiteHost("xdemo.smartbusiness.ar")).toBe(false);
    expect(isDemoSiteHost("a.demo.smartbusiness.ar.evil.com")).toBe(false);
    expect(isDemoSiteHost("smartbusiness.ar")).toBe(false);
    expect(isDemoSiteHost("inmobiliariamohr.com.ar")).toBe(false);
    expect(isDemoSiteHost("a.b.demo.smartbusiness.ar")).toBe(false);
    expect(isDemoSiteHost(".demo.smartbusiness.ar")).toBe(false);
    expect(isDemoSiteHost("")).toBe(false);
  });
});
