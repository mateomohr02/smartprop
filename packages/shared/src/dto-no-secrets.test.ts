import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  AmenityDtoSchema,
  CatalogReviewItemDtoSchema,
  CatalogReviewListDtoSchema,
  ListingDtoSchema,
  ListingListItemDtoSchema,
  ListingStatusHistoryDtoSchema,
  ListingTranslationDtoSchema,
  MediaSignResponseDtoSchema,
  ListingDetailDtoSchema,
  PropertyDtoSchema,
  PropertyListItemDtoSchema,
  PropertyMediaDtoSchema,
  paginatedSchema,
  CountryDtoSchema,
  CreateNeighborhoodResponseSchema,
  DepartmentDtoSchema,
  LocalityDtoSchema,
  LocationSearchResultDtoSchema,
  NeighborhoodDtoSchema,
  PropertyTypeDtoSchema,
  ProvinceDtoSchema,
  RoomTypeDtoSchema,
  InvitationDtoSchema,
  InvitationListResponseSchema,
  LoginSuccessSchema,
  RefreshResponseSchema,
  SessionDtoSchema,
  TenantDtoSchema,
  UserDtoSchema,
} from "./index.js";

/** Campos 🟠/🔴 que ningún DTO de salida puede declarar (docs/modelo-datos.md §4.1). */
const FORBIDDEN_KEYS = [
  "passwordHash",
  "totpSecretEnc",
  "totpSecret",
  "revalidateSecretEnc",
  "tokenHash",
  "refreshToken",
  "accessToken",
  "password",
  "token",
];

function collectKeys(schema: z.ZodType, seen = new Set<z.ZodType>()): string[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  const def = (schema as { def: { type: string } }).def;
  switch (def.type) {
    case "object": {
      const shape = (schema as z.ZodObject).shape;
      return Object.entries(shape).flatMap(([k, v]) => [k, ...collectKeys(v as z.ZodType, seen)]);
    }
    case "optional":
    case "nullable":
      return collectKeys((schema as z.ZodOptional).unwrap() as z.ZodType, seen);
    case "array":
      return collectKeys((schema as z.ZodArray).element as z.ZodType, seen);
    case "pipe":
      return collectKeys((schema as z.ZodPipe).def.in as z.ZodType, seen);
    case "union":
      return (schema as z.ZodUnion).options.flatMap((o) => collectKeys(o as z.ZodType, seen));
    default:
      return [];
  }
}

/** Del catálogo: ningún DTO hacia tenants expone el creador ni el destino de un alias (D9). */
const TENANT_CATALOG_DTOS = [
  ["CountryDto", CountryDtoSchema],
  ["ProvinceDto", ProvinceDtoSchema],
  ["DepartmentDto", DepartmentDtoSchema],
  ["LocalityDto", LocalityDtoSchema],
  ["NeighborhoodDto", NeighborhoodDtoSchema],
  ["PropertyTypeDto", PropertyTypeDtoSchema],
  ["AmenityDto", AmenityDtoSchema],
  ["RoomTypeDto", RoomTypeDtoSchema],
  ["LocationSearchResultDto", LocationSearchResultDtoSchema],
  ["CreateNeighborhoodResponse", CreateNeighborhoodResponseSchema],
] as const;

describe("DTOs de catálogo hacia el panel y el sitio", () => {
  it.each(TENANT_CATALOG_DTOS)("%s no declara createdByTenantId ni aliasOfId", (_name, schema) => {
    const keys = collectKeys(schema);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).not.toContain("createdByTenantId");
    expect(keys).not.toContain("aliasOfId");
    expect(keys).not.toContain("tenantId");
  });

  it("el DTO de revisión no declara createdByTenantId ni datos del tenant más allá del slug", () => {
    for (const schema of [CatalogReviewItemDtoSchema, CatalogReviewListDtoSchema]) {
      const keys = collectKeys(schema);
      expect(keys).not.toContain("createdByTenantId");
      expect(keys).not.toContain("tenantId");
    }
    expect(Object.keys(CatalogReviewItemDtoSchema.shape.createdByTenant.unwrap().shape)).toEqual([
      "slug",
    ]);
  });
});

/** Inventario (M3-01): nada de tenant, secretos de Cloudinary ni credenciales en ningún DTO de salida. */
const INVENTORY_FORBIDDEN = [
  ...FORBIDDEN_KEYS,
  "tenantId",
  "createdByTenantId",
  "aliasOfId",
  "apiSecret",
  "api_secret",
  "secret",
  "cloudinaryApiSecret",
  "cloudinaryUrl",
  "email",
  "role",
  "deletedAt",
];

describe("DTOs de inventario no exponen campos prohibidos", () => {
  it.each([
    ["PropertyDto", PropertyDtoSchema],
    ["PropertyListItemDto", PropertyListItemDtoSchema],
    ["ListingDto", ListingDtoSchema],
    ["ListingListItemDto", ListingListItemDtoSchema],
    ["ListingTranslationDto", ListingTranslationDtoSchema],
    ["ListingStatusHistoryDto", ListingStatusHistoryDtoSchema],
    ["ListingDetailDto", ListingDetailDtoSchema],
    ["PropertyMediaDto", PropertyMediaDtoSchema],
    ["MediaSignResponseDto", MediaSignResponseDtoSchema],
    ["Paginated<PropertyListItemDto>", paginatedSchema(PropertyListItemDtoSchema)],
    ["Paginated<ListingListItemDto>", paginatedSchema(ListingListItemDtoSchema)],
  ] as const)("%s", (_name, schema) => {
    const keys = collectKeys(schema);
    expect(keys.length).toBeGreaterThan(0);
    for (const forbidden of INVENTORY_FORBIDDEN) expect(keys).not.toContain(forbidden);
  });

  it("la firma de subida declara la clave pública y no el secreto", () => {
    const keys = collectKeys(MediaSignResponseDtoSchema);
    expect(keys).toContain("apiKey");
    expect(keys).toContain("signature");
  });
});

describe("DTOs de salida no exponen secretos", () => {
  it.each([
    ["UserDto", UserDtoSchema],
    ["InvitationDto", InvitationDtoSchema],
    ["InvitationListResponse", InvitationListResponseSchema],
    ["TenantDto", TenantDtoSchema],
    ["SessionDto", SessionDtoSchema],
    ["LoginSuccess", LoginSuccessSchema],
    ["RefreshResponse", RefreshResponseSchema],
  ] as const)("%s no declara campos prohibidos", (_name, schema) => {
    const keys = collectKeys(schema);
    expect(keys.length).toBeGreaterThan(0);
    for (const forbidden of FORBIDDEN_KEYS) expect(keys).not.toContain(forbidden);
  });

  it("la invitación no declara tenantId", () => {
    expect(collectKeys(InvitationDtoSchema)).not.toContain("tenantId");
    expect(collectKeys(InvitationListResponseSchema)).not.toContain("tenantId");
  });
});
