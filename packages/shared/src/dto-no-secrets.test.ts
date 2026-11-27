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
  BrandAssetSignResponseSchema,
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
  PublicListingCardDtoSchema,
  PublicListingDetailDtoSchema,
  PublicListingsPageDtoSchema,
  PublicLocationSchema,
  PublicLocationsDtoSchema,
  PublicMapDtoSchema,
  PublicMediaSchema,
  PublicNotFoundResponseSchema,
  PublicGoneResponseSchema,
  PublicPriceSchema,
  PublicSiteDtoSchema,
  SitemapDtoSchema,
  RevalidateResponseSchema,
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
    case "default":
      return collectKeys((schema as z.ZodDefault).unwrap() as z.ZodType, seen);
    case "record":
      return collectKeys((schema as z.ZodRecord).valueType as z.ZodType, seen);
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
    ["BrandAssetSignResponse", BrandAssetSignResponseSchema],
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

/**
 * Sitio público (M4-01): los DTOs que ve un visitante anónimo. Además de los secretos, no pueden declarar ids
 * internos, datos del agente, datos de leads/contactos/consentimientos ni la configuración en borrador.
 */
const PUBLIC_FORBIDDEN = [
  ...FORBIDDEN_KEYS,
  "tenantId",
  "createdByTenantId",
  "aliasOfId",
  "reviewStatus",
  "propertyId",
  "agentId",
  "agent",
  "assignedUserId",
  "userId",
  "email",
  "role",
  "deletedAt",
  "draftConfig",
  "publishedConfig",
  "secret",
  "apiSecret",
  "siteApiKey",
  "plan",
  "features",
  "featuresSnapshot",
  // Leads, contactos y consentimientos (D6): nunca viajan hacia el sitio por una ruta de lectura.
  "lead",
  "leadId",
  "leads",
  "contactId",
  "emailNorm",
  "phoneE164",
  "visitorDayHash",
  "consent",
  "consentId",
  "textVersion",
  "firstResponseAt",
  "lostReason",
  "anonymizedAt",
];

const PUBLIC_DTOS = [
  ["PublicSiteDto", PublicSiteDtoSchema],
  ["PublicListingCardDto", PublicListingCardDtoSchema],
  ["PublicListingsPageDto", PublicListingsPageDtoSchema],
  ["PublicListingDetailDto", PublicListingDetailDtoSchema],
  ["PublicMapDto", PublicMapDtoSchema],
  ["PublicLocationsDto", PublicLocationsDtoSchema],
  ["SitemapDto", SitemapDtoSchema],
  ["PublicNotFoundResponse", PublicNotFoundResponseSchema],
  ["PublicGoneResponse", PublicGoneResponseSchema],
  ["RevalidateResponse", RevalidateResponseSchema],
] as const;

describe("DTOs públicos del sitio no exponen campos prohibidos", () => {
  it.each(PUBLIC_DTOS)("%s", (_name, schema) => {
    const keys = collectKeys(schema);
    expect(keys.length).toBeGreaterThan(0);
    for (const forbidden of PUBLIC_FORBIDDEN) expect(keys).not.toContain(forbidden);
    // ningún campo con forma de dato de agente, lead, consentimiento o visitante
    for (const key of keys) expect(key).not.toMatch(/^agent|^lead|consent|visitor|^assigned/i);
  });

  it("el listado y el detalle conservan solo el id de la publicación (necesario para consultar y medir)", () => {
    for (const schema of [PublicListingCardDtoSchema, PublicListingDetailDtoSchema]) {
      const keys = collectKeys(schema);
      expect(keys.filter((k) => k === "id")).toHaveLength(1);
    }
    expect(collectKeys(PublicMediaSchema)).not.toContain("id");
  });

  it("la ubicación aproximada no declara dirección ni coordenadas exactas; el precio oculto no declara monto", () => {
    const [exact, approximate] = (PublicLocationSchema as unknown as { options: z.ZodObject[] })
      .options;
    expect(Object.keys(exact!.shape)).toContain("address");
    expect(Object.keys(approximate!.shape)).not.toContain("address");
    expect(Object.keys(approximate!.shape)).not.toContain("exact");
    const [visible, hidden] = (PublicPriceSchema as unknown as { options: z.ZodObject[] }).options;
    expect(Object.keys(visible!.shape)).toContain("amount");
    expect(Object.keys(hidden!.shape)).toEqual(["visible"]);
  });

  it("la tarjeta del listado no declara dirección ni coordenadas (solo nombres de ubicación)", () => {
    const keys = collectKeys(PublicListingCardDtoSchema);
    for (const k of ["address", "geo", "lat", "lng", "showExactLocation"])
      expect(keys).not.toContain(k);
  });
});
