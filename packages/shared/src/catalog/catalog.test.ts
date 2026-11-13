import { describe, expect, it } from "vitest";
import {
  AmenityDtoSchema,
  ApproveCatalogItemSchema,
  CATALOG_REVIEW_ACTIONS,
  CATALOG_SEED_SOURCES,
  CatalogNameSchema,
  COUNTRY_CODE,
  COUNTRY_CODES,
  CatalogReviewActionSchema,
  CatalogReviewItemDtoSchema,
  CatalogReviewListQuerySchema,
  CorrectCatalogNameSchema,
  CountryCodeSchema,
  CountryDtoSchema,
  CreateNeighborhoodResponseSchema,
  CreateNeighborhoodSchema,
  DepartmentDtoSchema,
  ERROR_CODES,
  LOCATION_KINDS,
  LocalityDtoSchema,
  LocationSearchQuerySchema,
  LocationSearchResultDtoSchema,
  MergeCatalogItemsResponseSchema,
  MergeCatalogItemsSchema,
  NEIGHBORHOOD_REVIEW_STATUSES,
  NeighborhoodAdminDtoSchema,
  NeighborhoodDtoSchema,
  PropertyTypeDtoSchema,
  ProvinceDtoSchema,
  RoomTypeDtoSchema,
  SEED_SOURCE_BY_COUNTRY,
  mergeCatalogItemsSchemaFor,
} from "../index.js";

const ID_A = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";
const ID_B = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";
const TENANT_ID = "11111111-2222-4333-8444-555555555555";
const ref = { id: ID_B, name: "Paraná" };

describe("enums de catálogo", () => {
  it("valores fijos y rechazo de desconocidos", () => {
    expect([...LOCATION_KINDS]).toEqual([
      "country",
      "province",
      "department",
      "locality",
      "neighborhood",
    ]);
    expect([...NEIGHBORHOOD_REVIEW_STATUSES]).toEqual(["approved", "pending_review"]);
    expect([...CATALOG_REVIEW_ACTIONS]).toEqual(["approve", "correct", "merge"]);
    expect(CatalogReviewActionSchema.safeParse("merge").success).toBe(true);
    expect(CatalogReviewActionSchema.safeParse("delete").success).toBe(false);
    expect([...COUNTRY_CODES]).toEqual(["AR", "BR"]);
    expect(COUNTRY_CODE.AR).toBe("AR");
    expect(CountryCodeSchema.safeParse("BR").success).toBe(true);
    expect(CountryCodeSchema.safeParse("UY").success).toBe(false);
    expect([...CATALOG_SEED_SOURCES]).toEqual(["georef", "ibge"]);
    expect(SEED_SOURCE_BY_COUNTRY).toEqual({ AR: "georef", BR: "ibge" });
  });

  it("ErrorCode incluye los códigos del catálogo", () => {
    expect(ERROR_CODES).toContain("ALREADY_REVIEWED");
    expect(ERROR_CODES).toContain("MERGE_CONFLICT");
  });
});

describe("LocationSearchQuerySchema", () => {
  it("acepta q válida, aplica el límite por defecto y normaliza espacios", () => {
    const r = LocationSearchQuerySchema.parse({ q: "  Cres   to " });
    expect(r.q).toBe("Cres to");
    expect(r.limit).toBe(10);
  });

  it("q: bordes de 2 y 80 caracteres; 1 y 81 se rechazan", () => {
    expect(LocationSearchQuerySchema.safeParse({ q: "ab" }).success).toBe(true);
    expect(LocationSearchQuerySchema.safeParse({ q: "a".repeat(80) }).success).toBe(true);
    expect(LocationSearchQuerySchema.safeParse({ q: "a" }).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({ q: "a".repeat(81) }).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({ q: "  a  " }).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({}).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({ q: "ab\u0000c" }).success).toBe(false);
  });

  it("limit: 1 y 50 válidos (también como texto de la URL); 0, 51 y decimales no", () => {
    expect(LocationSearchQuerySchema.parse({ q: "ab", limit: "1" }).limit).toBe(1);
    expect(LocationSearchQuerySchema.parse({ q: "ab", limit: 50 }).limit).toBe(50);
    expect(LocationSearchQuerySchema.safeParse({ q: "ab", limit: 0 }).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({ q: "ab", limit: 51 }).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({ q: "ab", limit: 2.5 }).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({ q: "ab", limit: "x" }).success).toBe(false);
  });

  it("filtros: countryCode, provinceId y kind", () => {
    expect(
      LocationSearchQuerySchema.safeParse({
        q: "ab",
        countryCode: "BR",
        provinceId: ID_A,
        kind: "neighborhood",
      }).success,
    ).toBe(true);
    expect(LocationSearchQuerySchema.safeParse({ q: "ab", countryCode: "UY" }).success).toBe(false);
    expect(LocationSearchQuerySchema.safeParse({ q: "ab", provinceId: "no-uuid" }).success).toBe(
      false,
    );
    expect(LocationSearchQuerySchema.safeParse({ q: "ab", kind: "street" }).success).toBe(false);
  });
});

describe("LocationSearchResultDtoSchema", () => {
  const result = {
    id: ID_A,
    kind: "locality",
    name: "Crespo",
    path: ["Crespo", "Paraná", "Entre Ríos", "Argentina"],
    reviewStatus: "approved",
    similarity: 0.82,
  };

  it("acepta un resultado con y sin alias", () => {
    expect(LocationSearchResultDtoSchema.safeParse(result).success).toBe(true);
    expect(
      LocationSearchResultDtoSchema.safeParse({ ...result, matchedAlias: "Cresto" }).success,
    ).toBe(true);
  });

  it("rechaza similarity fuera de 0-1, path vacío y kind inválido", () => {
    expect(LocationSearchResultDtoSchema.safeParse({ ...result, similarity: 1.01 }).success).toBe(
      false,
    );
    expect(LocationSearchResultDtoSchema.safeParse({ ...result, similarity: -0.1 }).success).toBe(
      false,
    );
    expect(LocationSearchResultDtoSchema.safeParse({ ...result, path: [] }).success).toBe(false);
    expect(LocationSearchResultDtoSchema.safeParse({ ...result, kind: "street" }).success).toBe(
      false,
    );
  });
});

describe("CreateNeighborhoodSchema", () => {
  it("acepta localidad y nombre; recorta espacios", () => {
    const r = CreateNeighborhoodSchema.parse({ localityId: ID_A, name: "  Centro  " });
    expect(r.name).toBe("Centro");
  });

  it("nombre: 2 y 80 válidos; 1 y 81 no; control y vacío no", () => {
    const ok = (name: string) => CreateNeighborhoodSchema.safeParse({ localityId: ID_A, name });
    expect(ok("ab").success).toBe(true);
    expect(ok("a".repeat(80)).success).toBe(true);
    expect(ok("a").success).toBe(false);
    expect(ok("a".repeat(81)).success).toBe(false);
    expect(ok("   ").success).toBe(false);
    expect(ok("Cen\ntro").success).toBe(false);
    expect(ok("Cen\u0007tro").success).toBe(false);
  });

  it("localityId debe ser uuid", () => {
    expect(CreateNeighborhoodSchema.safeParse({ localityId: "x", name: "Centro" }).success).toBe(
      false,
    );
    expect(CreateNeighborhoodSchema.safeParse({ name: "Centro" }).success).toBe(false);
  });

  it("mensajes en español", () => {
    const r = CreateNeighborhoodSchema.safeParse({ localityId: ID_A, name: "a" });
    expect(r.success).toBe(false);
    if (!r.success)
      expect(r.error.issues[0]?.message).toBe("El nombre debe tener al menos 2 caracteres");
  });
});

const neighborhood = {
  id: ID_A,
  name: "Centro",
  slug: "centro",
  locality: ref,
  reviewStatus: "pending_review",
};

describe("CreateNeighborhoodResponseSchema", () => {
  it("lleva el barrio creado y los parecidos", () => {
    const res = CreateNeighborhoodResponseSchema.safeParse({
      neighborhood: { ...neighborhood, isOwn: true },
      similar: [],
    });
    expect(res.success).toBe(true);
    expect(CreateNeighborhoodResponseSchema.safeParse({ neighborhood }).success).toBe(false);
  });
});

describe("DTOs de ubicación y catálogos", () => {
  it("aceptan la forma válida", () => {
    expect(CountryDtoSchema.safeParse({ id: ID_A, code: "AR", name: "Argentina" }).success).toBe(
      true,
    );
    expect(
      ProvinceDtoSchema.safeParse({
        id: ID_A,
        name: "Entre Ríos",
        slug: "entre-rios",
        country: ref,
      }).success,
    ).toBe(true);
    expect(
      DepartmentDtoSchema.safeParse({ id: ID_A, name: "Paraná", slug: "parana", province: ref })
        .success,
    ).toBe(true);
    expect(
      LocalityDtoSchema.safeParse({ id: ID_A, name: "Crespo", slug: "crespo", department: ref })
        .success,
    ).toBe(true);
    for (const s of [PropertyTypeDtoSchema, AmenityDtoSchema, RoomTypeDtoSchema]) {
      expect(s.safeParse({ id: ID_A, name: "Casa", slug: "casa" }).success).toBe(true);
    }
  });

  it("rechazan id inválido, slug inválido y país desconocido", () => {
    expect(PropertyTypeDtoSchema.safeParse({ id: "x", name: "Casa", slug: "casa" }).success).toBe(
      false,
    );
    expect(
      PropertyTypeDtoSchema.safeParse({ id: ID_A, name: "Casa", slug: "Casa Grande" }).success,
    ).toBe(false);
    expect(CountryDtoSchema.safeParse({ id: ID_A, code: "UY", name: "Uruguay" }).success).toBe(
      false,
    );
    expect(
      LocalityDtoSchema.safeParse({
        id: ID_A,
        name: "Crespo",
        slug: "crespo",
        department: { id: "x", name: "P" },
      }).success,
    ).toBe(false);
  });

  it("NeighborhoodDto (panel): isOwn sí; createdByTenantId y aliasOfId se descartan", () => {
    const parsed = NeighborhoodDtoSchema.parse({
      ...neighborhood,
      isOwn: false,
      createdByTenantId: TENANT_ID,
      aliasOfId: ID_B,
    });
    expect(parsed).not.toHaveProperty("createdByTenantId");
    expect(parsed).not.toHaveProperty("aliasOfId");
    expect(parsed.isOwn).toBe(false);
    expect(NeighborhoodDtoSchema.safeParse(neighborhood).success).toBe(false);
  });

  it("NeighborhoodAdminDto (backoffice): aliasOfId sí; createdByTenantId e isOwn se descartan", () => {
    const parsed = NeighborhoodAdminDtoSchema.parse({
      ...neighborhood,
      aliasOfId: null,
      createdByTenantId: TENANT_ID,
      isOwn: true,
    });
    expect(parsed.aliasOfId).toBeNull();
    expect(parsed).not.toHaveProperty("createdByTenantId");
    expect(parsed).not.toHaveProperty("isOwn");
    expect(NeighborhoodAdminDtoSchema.safeParse({ ...neighborhood, aliasOfId: "x" }).success).toBe(
      false,
    );
  });

  it("estado de revisión inválido se rechaza", () => {
    expect(
      NeighborhoodDtoSchema.safeParse({ ...neighborhood, isOwn: true, reviewStatus: "rejected" })
        .success,
    ).toBe(false);
  });
});

describe("CatalogReviewListQuerySchema", () => {
  it("defaults: pendientes, página 1, 20 por página", () => {
    expect(CatalogReviewListQuerySchema.parse({})).toEqual({
      status: "pending_review",
      page: 1,
      pageSize: 20,
    });
  });

  it("bordes de página y tamaño", () => {
    expect(CatalogReviewListQuerySchema.safeParse({ page: "3", pageSize: "100" }).success).toBe(
      true,
    );
    expect(CatalogReviewListQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(CatalogReviewListQuerySchema.safeParse({ pageSize: 0 }).success).toBe(false);
    expect(CatalogReviewListQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(CatalogReviewListQuerySchema.safeParse({ status: "rejected" }).success).toBe(false);
    expect(CatalogReviewListQuerySchema.safeParse({ status: "approved" }).success).toBe(true);
  });
});

describe("ApproveCatalogItemSchema y CorrectCatalogNameSchema", () => {
  it("approve: vacío o con nota; nota de más de 500 caracteres no", () => {
    expect(ApproveCatalogItemSchema.safeParse({}).success).toBe(true);
    expect(ApproveCatalogItemSchema.safeParse({ note: "ok" }).success).toBe(true);
    expect(ApproveCatalogItemSchema.safeParse({ note: "a".repeat(500) }).success).toBe(true);
    expect(ApproveCatalogItemSchema.safeParse({ note: "a".repeat(501) }).success).toBe(false);
    expect(ApproveCatalogItemSchema.safeParse({ note: 5 }).success).toBe(false);
  });

  it("correct: mismas reglas de nombre (2-80, sin control)", () => {
    expect(CorrectCatalogNameSchema.safeParse({ name: "Centro" }).success).toBe(true);
    expect(CorrectCatalogNameSchema.safeParse({ name: "a" }).success).toBe(false);
    expect(CorrectCatalogNameSchema.safeParse({ name: "a".repeat(81) }).success).toBe(false);
    expect(CorrectCatalogNameSchema.safeParse({ name: "Cen\u0000tro" }).success).toBe(false);
    expect(CorrectCatalogNameSchema.safeParse({}).success).toBe(false);
  });
});

describe("MergeCatalogItemsSchema", () => {
  it("targetId uuid válido; inválido o ausente no", () => {
    expect(MergeCatalogItemsSchema.safeParse({ targetId: ID_B }).success).toBe(true);
    expect(MergeCatalogItemsSchema.safeParse({ targetId: "no-uuid" }).success).toBe(false);
    expect(MergeCatalogItemsSchema.safeParse({}).success).toBe(false);
  });

  it("mergeCatalogItemsSchemaFor rechaza targetId igual al origen", () => {
    const schema = mergeCatalogItemsSchemaFor(ID_A);
    expect(schema.safeParse({ targetId: ID_B }).success).toBe(true);
    const same = schema.safeParse({ targetId: ID_A });
    expect(same.success).toBe(false);
    if (!same.success) {
      expect(same.error.issues[0]?.message).toBe("No se puede fusionar un barrio consigo mismo");
      expect(same.error.issues[0]?.path).toEqual(["targetId"]);
    }
    expect(schema.safeParse({ targetId: "x" }).success).toBe(false);
  });
});

describe("respuestas de revisión", () => {
  const item = {
    neighborhood: { ...neighborhood, aliasOfId: null },
    path: ["Centro", "Crespo", "Paraná", "Entre Ríos", "Argentina"],
    createdByTenant: { slug: "inmo-del-rio" },
    createdAt: "2026-11-12T15:30:00.000Z",
    similar: [],
  };

  it("CatalogReviewItemDto: creador solo como slug; descarta id y otros datos del tenant", () => {
    const parsed = CatalogReviewItemDtoSchema.parse({
      ...item,
      createdByTenant: { slug: "inmo-del-rio", id: TENANT_ID, email: "a@b.com" },
    });
    expect(parsed.createdByTenant).toEqual({ slug: "inmo-del-rio" });
    expect(CatalogReviewItemDtoSchema.safeParse({ ...item, createdAt: "ayer" }).success).toBe(
      false,
    );
    expect(
      CatalogReviewItemDtoSchema.safeParse({ ...item, createdByTenant: { slug: "X" } }).success,
    ).toBe(false);
  });

  it("CatalogReviewItemDto: createdByTenant es nullable (un aprobado no guarda creador) pero no opcional", () => {
    const approved = CatalogReviewItemDtoSchema.parse({ ...item, createdByTenant: null });
    expect(approved.createdByTenant).toBeNull();
    const { createdByTenant: _omitted, ...withoutCreator } = item;
    expect(CatalogReviewItemDtoSchema.safeParse(withoutCreator).success).toBe(false);
  });

  it("MergeCatalogItemsResponse: reassigned con enteros no negativos", () => {
    const ok = { targetId: ID_B, aliasId: ID_A, reassigned: { properties: 3, searches: 0 } };
    expect(MergeCatalogItemsResponseSchema.safeParse(ok).success).toBe(true);
    expect(
      MergeCatalogItemsResponseSchema.safeParse({ ...ok, reassigned: { properties: -1 } }).success,
    ).toBe(false);
    expect(
      MergeCatalogItemsResponseSchema.safeParse({ ...ok, reassigned: { properties: 1.5 } }).success,
    ).toBe(false);
    expect(MergeCatalogItemsResponseSchema.safeParse({ ...ok, aliasId: "x" }).success).toBe(false);
  });
});

describe("CatalogNameSchema: caracteres de formato Unicode", () => {
  it.each([
    ["ancho cero", "Pal​ermo"],
    ["BOM en medio del nombre", "Pal﻿ermo"],
    ["control bidireccional", "Palermo‮"],
    ["aislador bidireccional", "Pa⁦lermo"],
    ["separador de linea", "Pal ermo"],
    ["etiqueta HTML", "<b>Palermo</b>"],
  ])("rechaza %s", (_nombre, valor) => {
    expect(CatalogNameSchema.safeParse(valor).success).toBe(false);
  });

  it("acepta nombres con tildes, eñes, ç, ã, apóstrofe, guion y punto", () => {
    for (const valor of [
      "Villa Ñandú",
      "São José",
      "Barrio Güemes",
      "Santa Rosa d'Oeste",
      "B° Nueva Córdoba",
      "Alto Verde-Sur",
    ]) {
      expect(CatalogNameSchema.safeParse(valor).success).toBe(true);
    }
  });
});
