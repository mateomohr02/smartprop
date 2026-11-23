import { describe, expect, it } from "vitest";
import { ID, collectKeys, firstIssue } from "../collect-keys.fixtures.js";
import {
  BEACON_EVENT_TYPES,
  BeaconBatchSchema,
  BeaconEventSchema,
  IngestRequestSchema,
  MAX_EVENTS_PER_BATCH,
  METRIC_EVENT_TYPES,
  PublicSearchEventSchema,
} from "./index.js";

const pageView = { type: "page_view", pageType: "home", locale: "es" };

describe("tipos de evento de D3", () => {
  it("son los 12 de D3 más `post_interaction` (M7-01) y `search_impression` (D34); el beacon manda 13 (la búsqueda viaja aparte)", () => {
    expect(METRIC_EVENT_TYPES).toHaveLength(14);
    expect(BEACON_EVENT_TYPES).toHaveLength(13);
    expect(BEACON_EVENT_TYPES).not.toContain("search");
    expect(BeaconEventSchema.safeParse({ ...pageView, type: "search" }).success).toBe(false);
  });
});

describe("BeaconEventSchema", () => {
  it("acepta un page_view con UTM, tipo de click id y host del referrer", () => {
    const r = BeaconEventSchema.safeParse({
      ...pageView,
      signals: {
        utm: { source: "instagram", medium: "social", campaign: "loteo-norte", content: "bio" },
        clickId: "gclid",
        referrerHost: "l.instagram.com",
      },
    });
    expect(r.success).toBe(true);
  });

  it("acepta un evento de cada tipo con sus campos obligatorios", () => {
    const events = [
      { type: "section_view", pageType: "home", section: "hero", locale: "es" },
      { type: "property_view", pageType: "property_detail", listingId: ID.a, locale: "es" },
      { type: "property_share", pageType: "property_detail", listingId: ID.a, locale: "pt" },
      { type: "post_view", pageType: "post_detail", postId: ID.b, locale: "es" },
      { type: "post_share", pageType: "post_detail", postId: ID.b, locale: "en" },
      { type: "post_interaction", pageType: "post_detail", postId: ID.b, locale: "es" },
      { type: "whatsapp_click", pageType: "property_detail", listingId: ID.a, locale: "es" },
      { type: "whatsapp_click", pageType: "home", locale: "es" },
      { type: "phone_click", pageType: "contact", locale: "es" },
      { type: "contact_click", pageType: "property_detail", listingId: ID.a, locale: "es" },
      { type: "instagram_click", pageType: "home", locale: "es" },
      { type: "lead_submit", pageType: "property_detail", listingId: ID.a, locale: "es" },
    ];
    for (const e of events) {
      expect(BeaconEventSchema.safeParse(e).success, JSON.stringify(e)).toBe(true);
    }
  });

  it("rechaza tipo de evento, tipo de página, idioma y sección desconocidos", () => {
    expect(BeaconEventSchema.safeParse({ ...pageView, type: "scroll" }).success).toBe(false);
    expect(BeaconEventSchema.safeParse({ ...pageView, pageType: "checkout" }).success).toBe(false);
    expect(BeaconEventSchema.safeParse({ ...pageView, locale: "fr" }).success).toBe(false);
    expect(
      BeaconEventSchema.safeParse({
        type: "section_view",
        pageType: "home",
        section: "footer",
        locale: "es",
      }).success,
    ).toBe(false);
  });

  it("section_view exige la sección y los demás tipos no la admiten", () => {
    const missing = BeaconEventSchema.safeParse({
      type: "section_view",
      pageType: "home",
      locale: "es",
    });
    expect(missing.success).toBe(false);
    expect(firstIssue(missing)).toEqual({
      message: "El evento de sección necesita indicar el bloque",
      path: "section",
    });
    const extra = BeaconEventSchema.safeParse({ ...pageView, section: "hero" });
    expect(extra.success).toBe(false);
    expect(firstIssue(extra)?.path).toBe("section");
  });

  it("los eventos de propiedad exigen la publicación", () => {
    for (const type of ["property_view", "property_share"]) {
      const r = BeaconEventSchema.safeParse({ type, pageType: "property_detail", locale: "es" });
      expect(r.success, type).toBe(false);
      expect(firstIssue(r)?.path).toBe("listingId");
    }
    expect(
      BeaconEventSchema.safeParse({ ...pageView, type: "property_view", listingId: "casa-3-dorm" })
        .success,
    ).toBe(false);
  });

  it("los eventos de nota exigen la nota, no combinan con publicación y la nota no va en otros eventos", () => {
    for (const type of ["post_view", "post_share", "post_interaction"]) {
      const r = BeaconEventSchema.safeParse({ type, pageType: "post_detail", locale: "es" });
      expect(r.success, type).toBe(false);
      expect(firstIssue(r)?.path).toBe("postId");
    }
    const both = BeaconEventSchema.safeParse({
      type: "post_view",
      pageType: "post_detail",
      postId: ID.b,
      listingId: ID.a,
      locale: "es",
    });
    expect(both.success).toBe(false);
    expect(firstIssue(both)?.path).toBe("listingId");
    const stray = BeaconEventSchema.safeParse({ ...pageView, postId: ID.b });
    expect(stray.success).toBe(false);
    expect(firstIssue(stray)?.path).toBe("postId");
  });

  it("PROHIBIDO: ninguna clave que no esté declarada es válida (IP, cookies, ids del visitante, datos personales)", () => {
    const prohibited: Record<string, unknown> = {
      ip: "190.1.2.3",
      ipAddress: "190.1.2.3",
      cookie: "sid=abc",
      cookies: ["a=1"],
      visitorId: "v-123",
      visitorDayHash: "abc",
      userAgent: "Mozilla/5.0",
      email: "laura@example.com",
      phone: "+5493434123456",
      name: "Laura",
      message: "hola",
      tenantId: ID.c,
      url: "https://sitio.com/venta/casa?x=1",
      referrer: "https://google.com/search?q=casa",
      occurredAt: "2026-11-14T10:00:00Z",
      device: "mobile",
      channel: "organic_search",
      country: "AR",
    };
    for (const [key, value] of Object.entries(prohibited)) {
      const r = BeaconEventSchema.safeParse({ ...pageView, [key]: value });
      expect(r.success, key).toBe(false);
    }
  });

  it("PROHIBIDO: las señales no admiten el valor del click id, la URL completa ni claves extra", () => {
    for (const signals of [
      { clickId: "gclid=Cj0KCQ" },
      { referrerHost: "https://google.com/search?q=casa" },
      { referrerHost: "google.com/search" },
      { cookie: "a=1" },
      { utm: { source: "x", email: "a@b.com" } },
    ]) {
      expect(
        BeaconEventSchema.safeParse({ ...pageView, signals }).success,
        JSON.stringify(signals),
      ).toBe(false);
    }
  });

  it("los schemas del beacon no declaran claves de IP, cookies, identificadores ni datos personales", () => {
    const FORBIDDEN_KEY =
      /mail|phone|name$|cookie|visitor|tenant|message|address|^ip|token|session/i;
    for (const schema of [
      BeaconEventSchema,
      BeaconBatchSchema,
      IngestRequestSchema,
      PublicSearchEventSchema,
    ]) {
      const keys = collectKeys(schema);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) expect(FORBIDDEN_KEY.test(key), key).toBe(false);
    }
  });
});

describe("BeaconBatchSchema", () => {
  it("acepta de 1 a 20 eventos", () => {
    expect(BeaconBatchSchema.safeParse({ events: [pageView] }).success).toBe(true);
    const full = { events: Array.from({ length: MAX_EVENTS_PER_BATCH }, () => pageView) };
    expect(BeaconBatchSchema.safeParse(full).success).toBe(true);
  });

  it("rechaza vacío, más de 20 y un evento inválido dentro del lote", () => {
    expect(BeaconBatchSchema.safeParse({ events: [] }).success).toBe(false);
    const over = { events: Array.from({ length: MAX_EVENTS_PER_BATCH + 1 }, () => pageView) };
    expect(BeaconBatchSchema.safeParse(over).success).toBe(false);
    expect(BeaconBatchSchema.safeParse({ events: [pageView, { type: "x" }] }).success).toBe(false);
  });

  it("PROHIBIDO: el lote no admite `tenantId` ni claves extra", () => {
    expect(BeaconBatchSchema.safeParse({ events: [pageView], tenantId: ID.a }).success).toBe(false);
  });
});

describe("IngestRequestSchema (sitio → API)", () => {
  const ctx = { userAgent: "Mozilla/5.0 (iPhone)", country: "AR", region: "E" };

  it("acepta el lote con el contexto del servidor del sitio", () => {
    expect(IngestRequestSchema.safeParse({ events: [pageView], context: ctx }).success).toBe(true);
    expect(
      IngestRequestSchema.safeParse({ events: [pageView], context: { userAgent: "x" } }).success,
    ).toBe(true);
  });

  it("exige user-agent y rechaza país, región y user-agent mal formados", () => {
    expect(IngestRequestSchema.safeParse({ events: [pageView], context: {} }).success).toBe(false);
    expect(IngestRequestSchema.safeParse({ events: [pageView] }).success).toBe(false);
    for (const bad of [
      { country: "ar" },
      { country: "ARG" },
      { region: "entre-rios" },
      { region: "" },
    ]) {
      expect(
        IngestRequestSchema.safeParse({ events: [pageView], context: { ...ctx, ...bad } }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
    expect(
      IngestRequestSchema.safeParse({ events: [pageView], context: { userAgent: "a".repeat(513) } })
        .success,
    ).toBe(false);
  });

  it("PROHIBIDO: el contexto no admite la IP ni el tenant", () => {
    for (const extra of [{ ip: "190.1.2.3" }, { clientIp: "190.1.2.3" }, { tenantId: ID.a }]) {
      expect(
        IngestRequestSchema.safeParse({ events: [pageView], context: { ...ctx, ...extra } })
          .success,
        JSON.stringify(extra),
      ).toBe(false);
    }
    expect(
      IngestRequestSchema.safeParse({ events: [pageView], context: ctx, tenantId: ID.a }).success,
    ).toBe(false);
  });
});

describe("PublicSearchEventSchema (POST /public/searches)", () => {
  const search = {
    locale: "es",
    operation: "rent",
    propertyType: "departamento",
    locality: "parana",
    neighborhood: "centro",
    currency: "ARS",
    priceMin: 30_000_000,
    priceMax: 60_000_000,
    bedrooms: 2,
    resultCount: 0,
  };

  it("slugs: solo minúsculas, números y guiones, máx. 120", () => {
    const slug = (v: string) => PublicSearchEventSchema.safeParse({ ...search, locality: v });
    expect(slug("parana-entre-rios").success).toBe(true);
    expect(slug("a".repeat(120)).success).toBe(true);
    for (const bad of ["Parana", "pa rana", "paraná", "a_b", "a/b", "a".repeat(121), ""]) {
      expect(slug(bad).success, bad).toBe(false);
    }
  });

  it("acepta los filtros del listado con la cantidad de resultados (incluida 0)", () => {
    expect(PublicSearchEventSchema.safeParse(search).success).toBe(true);
    expect(PublicSearchEventSchema.safeParse({ locale: "es", resultCount: 12 }).success).toBe(true);
  });

  it("exige la cantidad de resultados y rechaza negativa, decimal o desmedida", () => {
    expect(PublicSearchEventSchema.safeParse({ ...search, resultCount: undefined }).success).toBe(
      false,
    );
    for (const resultCount of [-1, 1.5, 100_001, "0"]) {
      expect(
        PublicSearchEventSchema.safeParse({ ...search, resultCount }).success,
        String(resultCount),
      ).toBe(false);
    }
  });

  it("aplica las reglas de los filtros: barrio con localidad, precio con moneda, mínimo ≤ máximo", () => {
    const noLocality = PublicSearchEventSchema.safeParse({ ...search, locality: undefined });
    expect(noLocality.success).toBe(false);
    expect(firstIssue(noLocality)?.path).toBe("neighborhood");
    const noCurrency = PublicSearchEventSchema.safeParse({ ...search, currency: undefined });
    expect(noCurrency.success).toBe(false);
    expect(firstIssue(noCurrency)?.path).toBe("currency");
    const inverted = PublicSearchEventSchema.safeParse({ ...search, priceMin: 70_000_000 });
    expect(inverted.success).toBe(false);
    expect(firstIssue(inverted)?.message).toBe("El precio mínimo no puede superar al máximo");
  });

  it("rechaza operación, moneda, slug y dormitorios inválidos", () => {
    expect(PublicSearchEventSchema.safeParse({ ...search, operation: "lease" }).success).toBe(
      false,
    );
    expect(PublicSearchEventSchema.safeParse({ ...search, currency: "JPY" }).success).toBe(false);
    expect(
      PublicSearchEventSchema.safeParse({ ...search, propertyType: "Depto 2 amb" }).success,
    ).toBe(false);
    expect(PublicSearchEventSchema.safeParse({ ...search, bedrooms: 0 }).success).toBe(false);
    expect(PublicSearchEventSchema.safeParse({ ...search, bedrooms: 11 }).success).toBe(false);
  });

  it("PROHIBIDO: no admite texto libre ni datos del visitante (una búsqueda no puede llevar PII)", () => {
    for (const extra of [
      { q: "casa con pileta" },
      { email: "a@b.com" },
      { ip: "1.2.3.4" },
      { tenantId: ID.a },
    ]) {
      expect(
        PublicSearchEventSchema.safeParse({ ...search, ...extra }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });
});
