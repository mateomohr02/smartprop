import { describe, expect, it } from "vitest";
import {
  ApiFailSchema,
  ListingDetailDtoSchema,
  MediaSignResponseDtoSchema,
  PublishValidationFailedSchema,
  validatePublishable,
} from "../index.js";

const ID = "3f2b8c1e-5d4a-4b6e-9a7c-1d2e3f4a5b6c";
const ID2 = "4a3c9d2f-6e5b-4c7f-8b8d-2e3f4a5b6c7d";
const NOW = "2026-11-12T15:00:00.000Z";

const sign = {
  cloudName: "demo",
  apiKey: "123456",
  timestamp: 1_760_000_000,
  signature: "abcdef",
  folder: "tenants/abc",
  resourceType: "image",
};

describe("MediaSignResponseDto.allowedFormats", () => {
  it("es opcional: la respuesta anterior sigue siendo válida (expand)", () => {
    expect(MediaSignResponseDtoSchema.safeParse(sign).success).toBe(true);
  });
  it("válido: texto separado por comas, se conserva en la salida", () => {
    const parsed = MediaSignResponseDtoSchema.parse({ ...sign, allowedFormats: "jpg,png,webp" });
    expect(parsed.allowedFormats).toBe("jpg,png,webp");
  });
  it("inválido: vacío o no texto", () => {
    expect(MediaSignResponseDtoSchema.safeParse({ ...sign, allowedFormats: "" }).success).toBe(
      false,
    );
    expect(MediaSignResponseDtoSchema.safeParse({ ...sign, allowedFormats: ["jpg"] }).success).toBe(
      false,
    );
  });
});

const listing = {
  id: ID,
  propertyId: ID2,
  operation: "sale",
  status: "published",
  closedReason: null,
  priceAmount: 100_000,
  priceCurrency: "USD",
  priceVisible: true,
  expensesAmountArs: null,
  isFeatured: false,
  agent: { id: ID, name: "Ana" },
  translations: [],
  publishedAt: NOW,
  daysOnMarket: 3,
  createdAt: NOW,
  updatedAt: NOW,
};
const historyRow = {
  id: ID,
  listingId: ID,
  from: null,
  to: "draft",
  closedReason: null,
  user: { id: ID2, name: "Ana" },
  at: NOW,
};

describe("ListingDetailDto (GET /listings/:id)", () => {
  it("válido: la publicación con su historial", () => {
    const r = ListingDetailDtoSchema.safeParse({ ...listing, history: [historyRow] });
    expect(r.success).toBe(true);
  });
  it("inválido: sin historial o con una fila mal formada", () => {
    expect(ListingDetailDtoSchema.safeParse(listing).success).toBe(false);
    expect(
      ListingDetailDtoSchema.safeParse({ ...listing, history: [{ ...historyRow, to: "otro" }] })
        .success,
    ).toBe(false);
  });
  it("hereda las reglas de ListingDto (monto entero) y descarta tenantId", () => {
    expect(
      ListingDetailDtoSchema.safeParse({ ...listing, priceAmount: 9.5, history: [] }).success,
    ).toBe(false);
    const parsed = ListingDetailDtoSchema.parse({ ...listing, tenantId: ID2, history: [] });
    expect("tenantId" in parsed).toBe(false);
  });
});

describe("PublishValidationFailed (422 PUBLISH_VALIDATION_FAILED)", () => {
  const body = {
    status: "fail",
    message: "Faltan datos para publicar",
    code: "PUBLISH_VALIDATION_FAILED",
    errors: [{ field: "media", code: "IMAGE_REQUIRED", message: "Cargá al menos una foto" }],
  };
  it("válido: error por campo con código estable, y es un ApiFail válido", () => {
    expect(PublishValidationFailedSchema.safeParse(body).success).toBe(true);
    expect(ApiFailSchema.safeParse(body).success).toBe(true);
  });
  it("inválido: sin errores, código de campo desconocido o código de respuesta distinto", () => {
    expect(PublishValidationFailedSchema.safeParse({ ...body, errors: [] }).success).toBe(false);
    expect(
      PublishValidationFailedSchema.safeParse({
        ...body,
        errors: [{ field: "x", code: "NOPE", message: "m" }],
      }).success,
    ).toBe(false);
    expect(
      PublishValidationFailedSchema.safeParse({ ...body, code: "VALIDATION_ERROR" }).success,
    ).toBe(false);
  });
  it("los códigos que usa el panel salen de validatePublishable y encajan en el contrato", () => {
    const errors = validatePublishable(
      { priceAmount: null, translations: [] },
      { propertyTypeId: null, localityId: null, address: null },
      [],
      { brokerLicense: null },
    );
    const codes = errors.map((e) => e.code);
    expect(codes).toEqual(
      expect.arrayContaining(["LOCALITY_REQUIRED", "LICENSE_REQUIRED", "IMAGE_REQUIRED"]),
    );
    expect(PublishValidationFailedSchema.safeParse({ ...body, errors }).success).toBe(true);
  });
});
