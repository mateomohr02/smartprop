import { describe, expect, it } from "vitest";
import {
  LISTING_SORTS,
  ListingSortSchema,
  PublicListingsQuerySchema,
  PublicMapQuerySchema,
  SORT_URL_VALUES,
  canonicalListingQuery,
  parseListingFilters,
  serializeListingFilters,
  toPublicListingsQuery,
} from "./listing-filters.js";

describe("D41: orden por popularidad", () => {
  it("el enum incluye popular y todo valor tiene su valor de URL", () => {
    expect(LISTING_SORTS).toContain("popular");
    expect(SORT_URL_VALUES.popular).toBe("populares");
    expect(new Set(Object.values(SORT_URL_VALUES)).size).toBe(LISTING_SORTS.length);
    expect(ListingSortSchema.safeParse("popular").success).toBe(true);
    expect(ListingSortSchema.safeParse("populares").success).toBe(false);
  });

  it("URL: orden=populares se parsea sin exigir moneda", () => {
    expect(parseListingFilters("orden=populares").sort).toBe("popular");
    expect(parseListingFilters("orden=populares&pagina=2")).toEqual({ sort: "popular", page: 2 });
  });

  it("URL: un orden inválido sigue cayendo en recientes; el de precio sin moneda se conserva (D41)", () => {
    expect(parseListingFilters("orden=popular").sort).toBe("recent");
    expect(parseListingFilters("orden=precio-asc").sort).toBe("price_asc");
  });

  it("serializa a la forma canónica y es idempotente", () => {
    const filters = parseListingFilters("orden=populares&operacion=venta");
    expect(serializeListingFilters(filters)).toBe("operacion=venta&orden=populares");
    expect(canonicalListingQuery("operacion=venta&orden=populares")).toBe(
      "operacion=venta&orden=populares",
    );
  });

  it("popular conserva el orden al quitar la moneda; el de precio no", () => {
    const f = parseListingFilters("orden=populares&min=10");
    expect(f.sort).toBe("popular");
    expect(f.priceMin).toBeUndefined();
  });

  it("API: ningún orden exige moneda; el filtro de precio sí", () => {
    expect(PublicListingsQuerySchema.safeParse({ sort: "popular" }).success).toBe(true);
    expect(PublicListingsQuerySchema.safeParse({ sort: "price_asc" }).success).toBe(true);
    expect(PublicListingsQuerySchema.safeParse({ priceMin: "100" }).success).toBe(false);
    expect(
      PublicListingsQuerySchema.safeParse({ sort: "price_asc", currency: "USD" }).success,
    ).toBe(true);
    expect(PublicListingsQuerySchema.safeParse({ sort: "populares" }).success).toBe(false);
  });

  it("toPublicListingsQuery lleva sort=popular y la API lo acepta", () => {
    const q = toPublicListingsQuery(parseListingFilters("orden=populares"));
    expect(q.sort).toBe("popular");
    expect(PublicListingsQuerySchema.safeParse(q).success).toBe(true);
  });

  it("el mapa no ordena: ignora sort", () => {
    const parsed = PublicMapQuerySchema.parse({ sort: "popular" });
    expect("sort" in parsed).toBe(false);
  });
});
