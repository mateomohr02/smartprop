import { describe, expect, it } from "vitest";
import { ID } from "../collect-keys.fixtures.js";
import {
  PublicListingCardDtoSchema,
  PublicListingDetailDtoSchema,
} from "../site/public/listing.dto.js";
import { FINANCING_DETAIL_MAX } from "./limits.js";
import { CreateListingSchema, UpdateListingSchema } from "./listing.schema.js";
import { ListingDtoSchema } from "./listing.dto.js";

const create = {
  propertyId: ID.a,
  operation: "sale",
  priceAmount: 14_500_000,
  priceCurrency: "USD",
  translations: [
    { locale: "es", title: "Casa 3 dormitorios con pileta", description: "Hermosa casa." },
  ],
};

describe("D32: financiación en la publicación (panel)", () => {
  it("alta: financingAvailable por defecto false y detalle ausente", () => {
    const r = CreateListingSchema.parse(create);
    expect(r.financingAvailable).toBe(false);
    expect(r.financingDetail).toBeUndefined();
  });

  it("alta válida: con financiación y detalle recortado", () => {
    const r = CreateListingSchema.parse({
      ...create,
      financingAvailable: true,
      financingDetail: "  Anticipo del 30% y 24 cuotas.\nConsultar.  ",
    });
    expect(r.financingAvailable).toBe(true);
    expect(r.financingDetail).toBe("Anticipo del 30% y 24 cuotas.\nConsultar.");
  });

  it("detalle vacío o solo espacios equivale a null", () => {
    expect(
      CreateListingSchema.parse({ ...create, financingDetail: "   " }).financingDetail,
    ).toBeNull();
  });

  it("inválido: detalle de más de 500 caracteres, con caracteres de control o que no es texto", () => {
    const tooLong = CreateListingSchema.safeParse({
      ...create,
      financingDetail: "a".repeat(FINANCING_DETAIL_MAX + 1),
    });
    expect(tooLong.success).toBe(false);
    if (!tooLong.success) {
      expect(tooLong.error.issues[0]?.message).toBe(
        "El detalle de la financiación no puede superar los 500 caracteres",
      );
    }
    expect(
      CreateListingSchema.safeParse({
        ...create,
        financingDetail: "a".repeat(FINANCING_DETAIL_MAX),
      }).success,
    ).toBe(true);
    expect(
      CreateListingSchema.safeParse({ ...create, financingDetail: "uno\u0000dos" }).success,
    ).toBe(false);
    expect(CreateListingSchema.safeParse({ ...create, financingAvailable: "si" }).success).toBe(
      false,
    );
    expect(CreateListingSchema.safeParse({ ...create, financingDetail: 5 }).success).toBe(false);
  });

  it("edición (expand): ausente = sin cambios; no apaga la financiación de un panel anterior", () => {
    const r = UpdateListingSchema.parse({ priceCurrency: "USD" });
    expect(r.financingAvailable).toBeUndefined();
    expect(r.financingDetail).toBeUndefined();
    expect(
      UpdateListingSchema.parse({ priceCurrency: "USD", financingDetail: null }).financingDetail,
    ).toBeNull();
  });

  it("DTO del panel: lee el campo y, si una API anterior no lo manda, asume false/null", () => {
    const base = {
      id: ID.a,
      propertyId: ID.b,
      operation: "sale",
      status: "draft",
      closedReason: null,
      priceAmount: 1000,
      priceCurrency: "USD",
      priceVisible: true,
      expensesAmountArs: null,
      isFeatured: false,
      agent: null,
      translations: [],
      publishedAt: null,
      daysOnMarket: null,
      createdAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-01T10:00:00.000Z",
    };
    const old = ListingDtoSchema.parse(base);
    expect(old.financingAvailable).toBe(false);
    expect(old.financingDetail).toBeNull();
    const next = ListingDtoSchema.parse({
      ...base,
      financingAvailable: true,
      financingDetail: "30%",
    });
    expect(next.financingDetail).toBe("30%");
    expect(ListingDtoSchema.safeParse({ ...base, financingDetail: "a".repeat(501) }).success).toBe(
      false,
    );
  });
});

describe("D32: DTOs públicos", () => {
  const ref = { name: "Casa", slug: "casa" };
  const card = {
    id: ID.a,
    operation: "sale",
    locale: "es",
    slug: "casa-1",
    title: "Casa con pileta",
    price: { visible: false },
    propertyType: ref,
    location: { locality: null, neighborhood: null },
    coveredM2: null,
    totalM2: null,
    rooms: null,
    bedrooms: null,
    bathrooms: null,
    cover: null,
    isFeatured: false,
  };

  it("tarjeta: expensas y financiación; un payload anterior (sin los campos) sigue siendo válido", () => {
    const old = PublicListingCardDtoSchema.parse(card);
    expect(old.expensesAmountArs).toBeNull();
    expect(old.financingAvailable).toBe(false);
    const next = PublicListingCardDtoSchema.parse({
      ...card,
      expensesAmountArs: 15_000_000,
      financingAvailable: true,
    });
    expect(next.expensesAmountArs).toBe(15_000_000);
    expect(next.financingAvailable).toBe(true);
    expect(PublicListingCardDtoSchema.safeParse({ ...card, expensesAmountArs: -1 }).success).toBe(
      false,
    );
    expect(PublicListingCardDtoSchema.safeParse({ ...card, expensesAmountArs: 1.5 }).success).toBe(
      false,
    );
  });

  it("detalle: financingDetail acotado a 500 caracteres", () => {
    const shape = PublicListingDetailDtoSchema.shape;
    expect(shape.financingAvailable.parse(undefined)).toBe(false);
    expect(shape.financingDetail.parse(undefined)).toBeNull();
    expect(shape.financingDetail.safeParse("a".repeat(500)).success).toBe(true);
    expect(shape.financingDetail.safeParse("a".repeat(501)).success).toBe(false);
  });
});
