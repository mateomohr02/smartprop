import { describe, expect, it } from "vitest";
import {
  APPROXIMATE_RADIUS_METERS,
  MAP_POINTS_MAX,
  PublicGoneResponseSchema,
  PublicGeoSchema,
  PublicListingCardDtoSchema,
  PublicListingDetailDtoSchema,
  PublicListingsPageDtoSchema,
  PublicLocationSchema,
  PublicLocationsDtoSchema,
  PublicMapDtoSchema,
  PublicMapPointDtoSchema,
  PublicNotFoundResponseSchema,
  PublicPriceSchema,
  SitemapDtoSchema,
} from "./index.js";
import { LISTING_ID, NOW, validDetailInput } from "./site.fixtures.js";

const card = () => ({
  id: LISTING_ID,
  operation: "sale",
  locale: "es",
  slug: "casa-3-dorm",
  title: "Casa 3 dormitorios con pileta",
  price: { visible: true, amount: 14_500_000, currency: "USD" },
  propertyType: { name: "Casa", slug: "casa" },
  location: {
    locality: { name: "Crespo", slug: "crespo" },
    neighborhood: null,
  },
  coveredM2: 180,
  totalM2: null,
  rooms: 5,
  bedrooms: 3,
  bathrooms: 2,
  cover: {
    type: "image",
    cloudinaryId: "smartprop/t/properties/p/foto-1",
    alt: "Frente",
    position: 0,
  },
  isFeatured: true,
});

describe("PublicPrice: el precio oculto no viaja (RN-06)", () => {
  it("válido: visible con monto entero y moneda", () => {
    expect(
      PublicPriceSchema.safeParse({ visible: true, amount: 14_500_000, currency: "USD" }).success,
    ).toBe(true);
  });

  it("válido: oculto => solo `visible: false`; monto y moneda se descartan aunque la API los pase", () => {
    const parsed = PublicPriceSchema.parse({ visible: false, amount: 14_500_000, currency: "USD" });
    expect(parsed).toEqual({ visible: false });
  });

  it("inválido: visible sin monto, monto decimal, cero, negativo o moneda desconocida", () => {
    for (const bad of [
      { visible: true, currency: "USD" },
      { visible: true, amount: 10.5, currency: "USD" },
      { visible: true, amount: 0, currency: "USD" },
      { visible: true, amount: -1, currency: "USD" },
      { visible: true, amount: 1, currency: "JPY" },
      { visible: true, amount: 1e13, currency: "ARS" },
    ]) {
      expect(PublicPriceSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("ubicación aproximada (D9, showExactLocation)", () => {
  const refs = { locality: { name: "Crespo", slug: "crespo" }, neighborhood: null };
  const geo = { lat: -32.03, lng: -60.31 };

  it("válido: exacta lleva dirección; aproximada lleva el radio de 300 m", () => {
    expect(
      PublicLocationSchema.safeParse({
        precision: "exact",
        ...refs,
        address: "San Martín 123",
        geo,
      }).success,
    ).toBe(true);
    const approx = PublicLocationSchema.parse({
      precision: "approximate",
      ...refs,
      geo,
      radiusMeters: APPROXIMATE_RADIUS_METERS,
    });
    expect(approx.precision).toBe("approximate");
  });

  it("la aproximada NO conserva la dirección aunque la API se la pase", () => {
    const parsed = PublicLocationSchema.parse({
      precision: "approximate",
      ...refs,
      geo,
      radiusMeters: 300,
      address: "San Martín 123",
    });
    expect(parsed).not.toHaveProperty("address");
    expect(JSON.stringify(parsed)).not.toContain("San Martín");
  });

  it("inválido: exacta sin dirección; aproximada con otro radio; precisión desconocida; fuera de Argentina", () => {
    expect(PublicLocationSchema.safeParse({ precision: "exact", ...refs, geo }).success).toBe(
      false,
    );
    expect(
      PublicLocationSchema.safeParse({ precision: "approximate", ...refs, geo, radiusMeters: 50 })
        .success,
    ).toBe(false);
    expect(PublicLocationSchema.safeParse({ precision: "approximate", ...refs, geo }).success).toBe(
      false,
    );
    expect(
      PublicLocationSchema.safeParse({ precision: "hidden", ...refs, geo: null }).success,
    ).toBe(false);
    expect(
      PublicLocationSchema.safeParse({
        precision: "exact",
        ...refs,
        address: "x",
        geo: { lat: 40, lng: -3 },
      }).success,
    ).toBe(false);
  });

  it("punto de mapa: exacto o aproximado con radio", () => {
    expect(PublicGeoSchema.safeParse({ precision: "exact", ...geo }).success).toBe(true);
    expect(
      PublicGeoSchema.safeParse({ precision: "approximate", ...geo, radiusMeters: 300 }).success,
    ).toBe(true);
    expect(PublicGeoSchema.safeParse({ precision: "approximate", ...geo }).success).toBe(false);
  });
});

describe("tarjeta del listado", () => {
  it("válido: la tarjeta con portada y ubicación solo por nombres", () => {
    expect(PublicListingCardDtoSchema.safeParse(card()).success).toBe(true);
  });

  it("lista blanca: descarta tenantId, propertyId, agente, dirección y coordenadas", () => {
    const polluted = {
      ...card(),
      tenantId: "t",
      propertyId: "p",
      agentId: "a",
      agent: { name: "Ana", email: "ana@x.com" },
      address: "San Martín 123",
      geo: { lat: -32, lng: -60 },
      location: { ...card().location, address: "San Martín 123", geo: { lat: -32, lng: -60 } },
    };
    const parsed = PublicListingCardDtoSchema.parse(polluted);
    expect(JSON.stringify(parsed)).not.toMatch(
      /tenantId|propertyId|agent|San Martín|"geo"|"lat"|ana@x/,
    );
  });

  it("inválido: slug con mayúsculas, idioma desconocido, operación desconocida, id no UUID", () => {
    for (const patch of [
      { slug: "Casa 3" },
      { locale: "fr" },
      { operation: "venta" },
      { id: "123" },
    ]) {
      expect(PublicListingCardDtoSchema.safeParse({ ...card(), ...patch }).success).toBe(false);
    }
  });

  it("página de resultados: paginada como el resto de la API", () => {
    const page = { items: [card()], page: 1, pageSize: 12, total: 1, totalPages: 1 };
    expect(PublicListingsPageDtoSchema.safeParse(page).success).toBe(true);
    expect(PublicListingsPageDtoSchema.safeParse({ ...page, page: 0 }).success).toBe(false);
  });
});

describe("detalle público", () => {
  it("válido: detalle completo con ubicación exacta", () => {
    expect(PublicListingDetailDtoSchema.safeParse(validDetailInput()).success).toBe(true);
  });

  it("válido: con ubicación aproximada y precio oculto no sale ni la dirección ni el monto", () => {
    const input = {
      ...validDetailInput(),
      price: { visible: false, amount: 14_500_000, currency: "USD" },
      location: {
        precision: "approximate",
        locality: { name: "Crespo", slug: "crespo" },
        neighborhood: null,
        geo: { lat: -32.031, lng: -60.311 },
        radiusMeters: 300,
        address: "San Martín 123",
      },
    };
    const parsed = PublicListingDetailDtoSchema.parse(input);
    const json = JSON.stringify(parsed);
    expect(json).not.toContain("San Martín");
    expect(json).not.toContain("14500000");
    expect(parsed.price).toEqual({ visible: false });
  });

  it("lista blanca: descarta agente, tenantId, propertyId e ids de medios", () => {
    const input = {
      ...validDetailInput(),
      tenantId: "t",
      propertyId: "p",
      agent: { id: "u", name: "Ana" },
      media: [
        {
          id: "m",
          type: "image",
          cloudinaryId: "smartprop/t/p/x",
          alt: null,
          position: 0,
          thumbnailUrl: "https://x",
        },
      ],
    };
    const json = JSON.stringify(PublicListingDetailDtoSchema.parse(input));
    expect(json).not.toMatch(/tenantId|propertyId|agent|"id":"m"|thumbnailUrl/);
  });

  it("inválido: tipo de medio `tour`, sin alternates, texto alternativo demasiado largo, fecha mal formada", () => {
    const base = validDetailInput();
    const media = (m: object) => ({
      ...base,
      media: [{ type: "image", cloudinaryId: "a/b", alt: null, position: 0, ...m }],
    });
    expect(PublicListingDetailDtoSchema.safeParse(media({ type: "tour" })).success).toBe(false);
    expect(PublicListingDetailDtoSchema.safeParse(media({ alt: "x".repeat(201) })).success).toBe(
      false,
    );
    expect(PublicListingDetailDtoSchema.safeParse({ ...base, alternates: [] }).success).toBe(false);
    expect(PublicListingDetailDtoSchema.safeParse({ ...base, updatedAt: "ayer" }).success).toBe(
      false,
    );
    expect(
      PublicListingDetailDtoSchema.safeParse({ ...base, description: "x".repeat(5001) }).success,
    ).toBe(false);
  });
});

describe("puntos del mapa", () => {
  const point = (geo: object) => ({
    id: LISTING_ID,
    operation: "rent",
    locale: "es",
    slug: "depto-centro",
    title: "Depto en el centro",
    price: { visible: false },
    thumbnail: null,
    geo,
  });

  it("válido: exacto y aproximado", () => {
    expect(
      PublicMapPointDtoSchema.safeParse(point({ precision: "exact", lat: -32.03, lng: -60.31 }))
        .success,
    ).toBe(true);
    expect(
      PublicMapPointDtoSchema.safeParse(
        point({ precision: "approximate", lat: -32.03, lng: -60.31, radiusMeters: 300 }),
      ).success,
    ).toBe(true);
  });

  it("inválido: punto sin coordenadas o aproximado sin radio", () => {
    expect(PublicMapPointDtoSchema.safeParse(point({ precision: "exact" })).success).toBe(false);
    expect(
      PublicMapPointDtoSchema.safeParse(point({ precision: "approximate", lat: -32, lng: -60 }))
        .success,
    ).toBe(false);
  });

  it("el mapa acota los puntos y avisa si truncó", () => {
    const p = point({ precision: "exact", lat: -32.03, lng: -60.31 });
    expect(PublicMapDtoSchema.safeParse({ points: [p], truncated: false }).success).toBe(true);
    expect(
      PublicMapDtoSchema.safeParse({ points: Array(MAP_POINTS_MAX + 1).fill(p), truncated: true })
        .success,
    ).toBe(false);
    expect(PublicMapDtoSchema.safeParse({ points: [p] }).success).toBe(false);
  });
});

describe("ubicaciones con publicaciones activas (D9)", () => {
  const locality = {
    name: "Crespo",
    slug: "crespo",
    provinceName: "Entre Ríos",
    count: 12,
    neighborhoods: [{ name: "Centro", slug: "centro", count: 5 }],
  };

  it("válido: localidades con barrios y conteos", () => {
    expect(PublicLocationsDtoSchema.safeParse({ localities: [locality] }).success).toBe(true);
    expect(PublicLocationsDtoSchema.safeParse({ localities: [] }).success).toBe(true);
  });

  it("inválido: una ubicación sin publicaciones (count 0) no debe figurar; slug inválido", () => {
    expect(
      PublicLocationsDtoSchema.safeParse({ localities: [{ ...locality, count: 0 }] }).success,
    ).toBe(false);
    expect(
      PublicLocationsDtoSchema.safeParse({ localities: [{ ...locality, slug: "Crespo!" }] })
        .success,
    ).toBe(false);
  });

  it("lista blanca: sin ids ni estado de revisión del barrio", () => {
    const parsed = PublicLocationsDtoSchema.parse({
      localities: [
        {
          ...locality,
          id: "x",
          createdByTenantId: "t",
          neighborhoods: [
            { ...locality.neighborhoods[0], reviewStatus: "pending_review", aliasOfId: "z" },
          ],
        },
      ],
    });
    expect(JSON.stringify(parsed)).not.toMatch(/createdByTenantId|reviewStatus|aliasOfId|"id"/);
  });
});

describe("datos del sitemap con alternates (D1.2, D1.4)", () => {
  const entry = {
    operation: "sale",
    updatedAt: NOW,
    alternates: [
      { locale: "es", slug: "casa-3-dorm" },
      { locale: "en", slug: "house-3-bed" },
    ],
  };
  const base = {
    locales: { default: "es", enabled: ["es", "en"] },
    siteUpdatedAt: NOW,
    listings: [entry],
  };

  it("válido: publicaciones con una alternate por idioma público", () => {
    expect(SitemapDtoSchema.safeParse(base).success).toBe(true);
    expect(SitemapDtoSchema.safeParse({ ...base, listings: [] }).success).toBe(true);
  });

  it("inválido: sin alternates, idioma repetido, fecha mal formada o idiomas incoherentes", () => {
    expect(
      SitemapDtoSchema.safeParse({ ...base, listings: [{ ...entry, alternates: [] }] }).success,
    ).toBe(false);
    expect(
      SitemapDtoSchema.safeParse({
        ...base,
        listings: [{ ...entry, alternates: [entry.alternates[0], entry.alternates[0]] }],
      }).success,
    ).toBe(false);
    expect(SitemapDtoSchema.safeParse({ ...base, siteUpdatedAt: "hoy" }).success).toBe(false);
    expect(
      SitemapDtoSchema.safeParse({ ...base, locales: { default: "es", enabled: ["pt"] } }).success,
    ).toBe(false);
  });

  it("lista blanca: sin ids de la publicación ni estado", () => {
    const parsed = SitemapDtoSchema.parse({
      ...base,
      listings: [{ ...entry, id: LISTING_ID, status: "published" }],
    });
    expect(JSON.stringify(parsed)).not.toMatch(/"id"|status/);
  });
});

describe("errores públicos 404 y 410 (D1.3, FUN-05)", () => {
  it("válido: 404 NOT_FOUND y 410 LISTING_GONE con el sobre de la API", () => {
    expect(
      PublicNotFoundResponseSchema.safeParse({
        status: "fail",
        message: "No encontrado",
        code: "NOT_FOUND",
      }).success,
    ).toBe(true);
    expect(
      PublicGoneResponseSchema.safeParse({
        status: "fail",
        message: "Esta propiedad ya no está disponible",
        code: "LISTING_GONE",
      }).success,
    ).toBe(true);
  });

  it("inválido: los códigos no se intercambian ni faltan; el 410 no lleva errores por campo", () => {
    expect(
      PublicGoneResponseSchema.safeParse({ status: "fail", message: "x", code: "NOT_FOUND" })
        .success,
    ).toBe(false);
    expect(
      PublicNotFoundResponseSchema.safeParse({ status: "fail", message: "x", code: "LISTING_GONE" })
        .success,
    ).toBe(false);
    expect(PublicNotFoundResponseSchema.safeParse({ status: "fail", message: "x" }).success).toBe(
      false,
    );
    const parsed = PublicGoneResponseSchema.parse({
      status: "fail",
      message: "x",
      code: "LISTING_GONE",
      errors: [{ field: "a", message: "b" }],
    });
    expect(parsed).not.toHaveProperty("errors");
  });
});
