import { describe, expect, it } from "vitest";
import {
  ApiFailSchema,
  ErrorCodeSchema,
  ListingDtoSchema,
  ListingListItemDtoSchema,
  ListingStatusHistoryDtoSchema,
  MediaSignResponseDtoSchema,
  PropertyDtoSchema,
  PropertyListItemDtoSchema,
  PropertyMediaDtoSchema,
  paginatedSchema,
  type Paginated,
  type PropertyListItemDto,
} from "../index.js";

const ID = "3f2b8c1e-5d4a-4b6e-9a7c-1d2e3f4a5b6c";
const ID2 = "4a3c9d2f-6e5b-4c7f-8b8d-2e3f4a5b6c7d";
const NOW = "2026-11-12T15:00:00.000Z";

const media = {
  id: ID,
  type: "image",
  cloudinaryId: "tenants/abc/foto_1",
  url: "https://res.cloudinary.com/demo/image/upload/tenants/abc/foto_1",
  thumbnailUrl: "https://res.cloudinary.com/demo/image/upload/c_fill,w_320/tenants/abc/foto_1",
  position: 0,
  isCover: true,
  altByLocale: { es: "Frente" },
};
const summary = {
  id: ID,
  operation: "sale",
  status: "published",
  priceAmount: 14_500_000,
  priceCurrency: "USD",
  priceVisible: true,
  title: "Casa 3 dormitorios con pileta",
};
const type = { id: ID, name: "Casa", slug: "casa" };

describe("DTOs de inventario: forma de salida", () => {
  it("PropertyMediaDto y MediaSignResponseDto", () => {
    expect(PropertyMediaDtoSchema.safeParse(media).success).toBe(true);
    expect(PropertyMediaDtoSchema.safeParse({ ...media, url: "no es url" }).success).toBe(false);
    const sign = {
      cloudName: "demo",
      apiKey: "123456",
      timestamp: 1_760_000_000,
      signature: "abcdef",
      folder: "tenants/abc",
      resourceType: "image",
    };
    expect(MediaSignResponseDtoSchema.safeParse(sign).success).toBe(true);
    // El secreto de la cuenta, aunque la API lo pase por error, no sale en la respuesta.
    const parsed = MediaSignResponseDtoSchema.parse({ ...sign, apiSecret: "no-sale" });
    expect("apiSecret" in parsed).toBe(false);
    expect(MediaSignResponseDtoSchema.safeParse({ ...sign, timestamp: 1.5 }).success).toBe(false);
  });

  it("PropertyDto acepta un inmueble completo y descarta tenantId", () => {
    const dto = {
      id: ID,
      propertyType: type,
      locality: { id: ID2, name: "Crespo" },
      neighborhood: null,
      address: "San Martín 123",
      geo: { lat: -32.03, lng: -60.31 },
      showExactLocation: false,
      coveredM2: 180,
      totalM2: 400,
      rooms: 5,
      bedrooms: 3,
      bathrooms: 2,
      ageYears: null,
      condition: "good",
      amenities: [{ id: ID, name: "Pileta", slug: "pileta" }],
      roomDetails: [{ roomType: { id: ID, name: "Dormitorio", slug: "dormitorio" }, quantity: 3 }],
      media: [media],
      listings: [summary],
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(PropertyDtoSchema.safeParse(dto).success).toBe(true);
    const parsed = PropertyDtoSchema.parse({ ...dto, tenantId: ID2 });
    expect("tenantId" in parsed).toBe(false);
    expect(PropertyDtoSchema.safeParse({ ...dto, createdAt: "ayer" }).success).toBe(false);
  });

  it("montos: enteros positivos, nunca float", () => {
    const base = {
      id: ID,
      propertyId: ID2,
      operation: "rent",
      status: "draft",
      closedReason: null,
      priceAmount: null,
      priceCurrency: "ARS",
      priceVisible: true,
      expensesAmountArs: null,
      isFeatured: false,
      agent: null,
      translations: [],
      publishedAt: null,
      daysOnMarket: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(ListingDtoSchema.safeParse(base).success).toBe(true);
    expect(ListingDtoSchema.safeParse({ ...base, priceAmount: 99.5 }).success).toBe(false);
    expect(ListingDtoSchema.safeParse({ ...base, priceAmount: 0 }).success).toBe(false);
    expect(ListingDtoSchema.safeParse({ ...base, expensesAmountArs: 10.5 }).success).toBe(false);
    expect(
      ListingDtoSchema.safeParse({
        ...base,
        status: "closed",
        closedReason: "sold",
        priceAmount: 100,
        translations: [
          { locale: "es", slug: "casa", title: "Casa", description: "d", status: "draft" },
        ],
      }).success,
    ).toBe(true);
    expect(
      ListingDtoSchema.safeParse({
        ...base,
        translations: [
          { locale: "es", slug: "Casa Mala", title: "Casa", description: "d", status: "draft" },
        ],
      }).success,
    ).toBe(false);
  });

  it("ListingStatusHistoryDto: de, a, usuario por id y nombre, fecha", () => {
    const row = {
      id: ID,
      listingId: ID2,
      from: "published",
      to: "closed",
      closedReason: "sold",
      user: { id: ID, name: "Mateo" },
      at: NOW,
    };
    expect(ListingStatusHistoryDtoSchema.safeParse(row).success).toBe(true);
    expect(
      ListingStatusHistoryDtoSchema.safeParse({ ...row, from: null, user: null }).success,
    ).toBe(true);
    const parsed = ListingStatusHistoryDtoSchema.parse({
      ...row,
      user: { id: ID, name: "Mateo", email: "m@x.com", role: "owner" },
    });
    expect(parsed.user).toEqual({ id: ID, name: "Mateo" });
    expect(ListingStatusHistoryDtoSchema.safeParse({ ...row, to: "deleted" }).success).toBe(false);
  });

  it("ListingListItemDto y PropertyListItemDto", () => {
    const item = {
      id: ID,
      propertyId: ID2,
      operation: "sale",
      status: "published",
      closedReason: null,
      title: "Casa",
      priceAmount: 100,
      priceCurrency: "USD",
      priceVisible: false,
      isFeatured: true,
      agent: { id: ID, name: "Ana" },
      coverThumbnailUrl: null,
      locality: { id: ID2, name: "Crespo" },
      daysOnMarket: 81,
      updatedAt: NOW,
    };
    expect(ListingListItemDtoSchema.safeParse(item).success).toBe(true);
    expect(ListingListItemDtoSchema.safeParse({ ...item, daysOnMarket: -1 }).success).toBe(false);
    // expand (D4): leadCount y visits30d son opcionales/nullable; una API anterior no los manda.
    const withMetrics = ListingListItemDtoSchema.parse({ ...item, leadCount: 4, visits30d: 120 });
    expect(withMetrics.leadCount).toBe(4);
    expect(withMetrics.visits30d).toBe(120);
    expect(ListingListItemDtoSchema.parse(item).leadCount).toBeUndefined();
    const unavailable = ListingListItemDtoSchema.parse({
      ...item,
      leadCount: null,
      visits30d: null,
    });
    expect(unavailable.leadCount).toBeNull();
    expect(unavailable.visits30d).toBeNull();
    expect(ListingListItemDtoSchema.parse({ ...item, leadCount: 0 }).leadCount).toBe(0);
    for (const bad of [-1, 1.5, "3"]) {
      expect(ListingListItemDtoSchema.safeParse({ ...item, leadCount: bad }).success).toBe(false);
      expect(ListingListItemDtoSchema.safeParse({ ...item, visits30d: bad }).success).toBe(false);
    }
    const prop = {
      id: ID,
      propertyType: type,
      locality: null,
      neighborhood: null,
      address: "Calle 1",
      coveredM2: null,
      totalM2: null,
      bedrooms: null,
      bathrooms: null,
      coverThumbnailUrl: null,
      listings: [],
      updatedAt: NOW,
    };
    expect(PropertyListItemDtoSchema.safeParse(prop).success).toBe(true);
  });

  it("Paginated<T>: sobre de listado", () => {
    const schema = paginatedSchema(PropertyListItemDtoSchema);
    const page: Paginated<PropertyListItemDto> = {
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
      totalPages: 0,
    };
    expect(schema.safeParse(page).success).toBe(true);
    expect(schema.safeParse({ ...page, page: 0 }).success).toBe(false);
    expect(schema.safeParse({ ...page, total: 1.5 }).success).toBe(false);
  });
});

describe("errores de inventario en el sobre de la API", () => {
  it("los tres códigos nuevos existen y 422 lleva errors con code por campo", () => {
    for (const code of ["PUBLISH_VALIDATION_FAILED", "INVALID_TRANSITION", "LISTING_CLOSED"]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
    const fail = ApiFailSchema.parse({
      status: "fail",
      message: "Faltan datos para publicar",
      code: "PUBLISH_VALIDATION_FAILED",
      errors: [
        {
          field: "listing.priceAmount",
          code: "PRICE_REQUIRED",
          message: "El precio es obligatorio",
        },
        { field: "media", message: "sin code sigue siendo válido" },
      ],
    });
    expect(fail.errors?.[0]?.code).toBe("PRICE_REQUIRED");
    expect(fail.errors?.[1]?.code).toBeUndefined();
  });
});
