import { describe, expect, it } from "vitest";
import {
  CacheTagSchema,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyKeySchema,
  PUBLIC_RESOURCE_TAGS,
  REVALIDATE_MAX_TAGS,
  REVALIDATE_PATH,
  RevalidateRequestBodySchema,
  RevalidateResponseSchema,
  TENANT_CACHE_TAG_KINDS,
  buildRevalidationTags,
  buildSiteRevalidationTags,
  cacheTags,
  parseBearerToken,
  parseCacheTag,
} from "./index.js";
import { LISTING_ID, LISTING_ID_2, OTHER_TENANT_ID, TENANT_ID } from "./site.fixtures.js";

describe("tags de caché (D8, L08)", () => {
  it("formato: tenant:<id>:site|listings|sitemap|locations y listing:<id>", () => {
    // `posts` se suma en M7-01 (expand): los cuatro originales siguen, en el mismo orden.
    expect([...TENANT_CACHE_TAG_KINDS]).toEqual([
      "site",
      "listings",
      "sitemap",
      "locations",
      "posts",
    ]);
    expect(cacheTags.tenant(TENANT_ID, "site")).toBe(`tenant:${TENANT_ID}:site`);
    expect(cacheTags.listing(LISTING_ID)).toBe(`listing:${LISTING_ID}`);
  });

  it("parseCacheTag: interpreta los tags definidos", () => {
    expect(parseCacheTag(`tenant:${TENANT_ID}:listings`)).toEqual({
      scope: "tenant",
      tenantId: TENANT_ID,
      kind: "listings",
    });
    expect(parseCacheTag(`listing:${LISTING_ID}`)).toEqual({
      scope: "listing",
      listingId: LISTING_ID,
    });
  });

  it("parseCacheTag: rechaza lo que no es un tag definido", () => {
    for (const bad of [
      "",
      "listing:1",
      `tenant:${TENANT_ID}`,
      `tenant:${TENANT_ID}:site:extra`,
      `tenant:${TENANT_ID}:comments`,
      "post:1",
      `post:${LISTING_ID}:x`,
      `tenant:t1:listings`,
      `tenant:*:listings`,
      `listing:${LISTING_ID}\nx`,
      `tag:${LISTING_ID}`,
    ]) {
      expect(parseCacheTag(bad), bad).toBeNull();
      expect(CacheTagSchema.safeParse(bad).success).toBe(false);
    }
    expect(CacheTagSchema.safeParse(`tenant:${TENANT_ID}:sitemap`).success).toBe(true);
  });

  it("cada recurso público usa el tag que invalida la API (listado, mapa, sitio, ubicaciones, sitemap, detalle)", () => {
    expect(PUBLIC_RESOURCE_TAGS.site(TENANT_ID)).toEqual([`tenant:${TENANT_ID}:site`]);
    expect(PUBLIC_RESOURCE_TAGS.listings(TENANT_ID)).toEqual([`tenant:${TENANT_ID}:listings`]);
    expect(PUBLIC_RESOURCE_TAGS.map(TENANT_ID)).toEqual([`tenant:${TENANT_ID}:listings`]);
    expect(PUBLIC_RESOURCE_TAGS.locations(TENANT_ID)).toEqual([`tenant:${TENANT_ID}:locations`]);
    expect(PUBLIC_RESOURCE_TAGS.sitemap(TENANT_ID)).toEqual([`tenant:${TENANT_ID}:sitemap`]);
    expect(PUBLIC_RESOURCE_TAGS.listingDetail(LISTING_ID)).toEqual([`listing:${LISTING_ID}`]);
  });

  it("L08: lo que cambia un inmueble invalida todo recurso público que lo muestra", () => {
    const invalidated = new Set(buildRevalidationTags(TENANT_ID, [LISTING_ID]));
    const shown = [
      ...PUBLIC_RESOURCE_TAGS.listings(TENANT_ID),
      ...PUBLIC_RESOURCE_TAGS.sitemap(TENANT_ID),
      ...PUBLIC_RESOURCE_TAGS.locations(TENANT_ID),
      ...PUBLIC_RESOURCE_TAGS.listingDetail(LISTING_ID),
    ];
    for (const tag of shown) expect(invalidated.has(tag), tag).toBe(true);
  });
});

describe("buildRevalidationTags (idéntico al del worker)", () => {
  it("tags del tenant + un `listing:` por publicación, sin duplicados y en orden estable", () => {
    expect(buildRevalidationTags(TENANT_ID, [LISTING_ID_2, LISTING_ID, LISTING_ID_2])).toEqual([
      `tenant:${TENANT_ID}:listings`,
      `tenant:${TENANT_ID}:sitemap`,
      `tenant:${TENANT_ID}:locations`,
      `listing:${LISTING_ID}`,
      `listing:${LISTING_ID_2}`,
    ]);
  });

  it("todo tag generado es válido para el sitio, y sin publicaciones solo van los del tenant", () => {
    for (const tag of buildRevalidationTags(TENANT_ID, [LISTING_ID])) {
      expect(CacheTagSchema.safeParse(tag).success).toBe(true);
    }
    expect(buildRevalidationTags(TENANT_ID, [])).toHaveLength(3);
  });

  it("L07: publicar la configuración invalida el sitio y lo que depende de la config", () => {
    const tags = buildSiteRevalidationTags(TENANT_ID);
    expect(tags).toContain(`tenant:${TENANT_ID}:site`);
    expect(tags.every((t) => CacheTagSchema.safeParse(t).success)).toBe(true);
  });
});

describe("POST <sitio>/api/revalidate", () => {
  it("constantes del contrato", () => {
    expect(REVALIDATE_PATH).toBe("/api/revalidate");
    expect(IDEMPOTENCY_KEY_HEADER).toBe("Idempotency-Key");
  });

  it("cuerpo válido: `{ tags }` con tags definidos; ignora campos desconocidos (expand)", () => {
    const body = { tags: buildRevalidationTags(TENANT_ID, [LISTING_ID]) };
    expect(RevalidateRequestBodySchema.safeParse(body).success).toBe(true);
    expect(RevalidateRequestBodySchema.parse({ ...body, extra: 1 })).toEqual(body);
  });

  it("cuerpo inválido: sin tags, vacío, demasiados, tag desconocido o no texto", () => {
    expect(RevalidateRequestBodySchema.safeParse({}).success).toBe(false);
    expect(RevalidateRequestBodySchema.safeParse({ tags: [] }).success).toBe(false);
    expect(RevalidateRequestBodySchema.safeParse({ tags: ["*"] }).success).toBe(false);
    expect(RevalidateRequestBodySchema.safeParse({ tags: [1] }).success).toBe(false);
    const many = Array.from({ length: REVALIDATE_MAX_TAGS + 1 }, () => `tenant:${TENANT_ID}:site`);
    expect(RevalidateRequestBodySchema.safeParse({ tags: many }).success).toBe(false);
  });

  it("el sitio distingue los tags de su tenant de los de otro (lo decide con parseCacheTag)", () => {
    const own = parseCacheTag(`tenant:${TENANT_ID}:listings`);
    const other = parseCacheTag(`tenant:${OTHER_TENANT_ID}:listings`);
    expect(own?.scope === "tenant" && own.tenantId === TENANT_ID).toBe(true);
    expect(other?.scope === "tenant" && other.tenantId === TENANT_ID).toBe(false);
  });

  it("clave de idempotencia: la que genera el worker es válida; con espacios, vacía o larga no", () => {
    expect(
      IdempotencyKeySchema.safeParse(`revalidate:listing.updated:${LISTING_ID}:${LISTING_ID_2}`)
        .success,
    ).toBe(true);
    expect(IdempotencyKeySchema.safeParse("").success).toBe(false);
    expect(IdempotencyKeySchema.safeParse("con espacio").success).toBe(false);
    expect(IdempotencyKeySchema.safeParse("a".repeat(201)).success).toBe(false);
    expect(IdempotencyKeySchema.safeParse("clave\nnueva").success).toBe(false);
  });

  it("Authorization: Bearer <secreto>", () => {
    expect(parseBearerToken("Bearer abc123")).toBe("abc123");
    for (const bad of [
      undefined,
      null,
      "",
      "Bearer",
      "Bearer ",
      "bearer abc",
      "Basic abc",
      "Bearer a b",
      "abc",
    ]) {
      expect(parseBearerToken(bad), String(bad)).toBeNull();
    }
  });

  it("respuesta 200: cantidad de tags invalidados", () => {
    expect(
      RevalidateResponseSchema.safeParse({ status: "success", data: { revalidated: 4 } }).success,
    ).toBe(true);
    expect(
      RevalidateResponseSchema.safeParse({ status: "success", data: { revalidated: 0 } }).success,
    ).toBe(false);
  });
});
