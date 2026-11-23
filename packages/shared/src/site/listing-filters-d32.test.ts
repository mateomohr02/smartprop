import { describe, expect, it } from "vitest";
import {
  FINANCING_URL_VALUE,
  LISTING_URL_PARAMS,
  MAX_FILTER_AMENITIES,
  PublicListingsQuerySchema,
  PublicMapQuerySchema,
  canonicalListingQuery,
  hasActiveListingFilters,
  parseListingFilters,
  serializeListingFilters,
  toPublicListingsQuery,
} from "./index.js";

const slugs = (n: number) =>
  Array.from({ length: n }, (_, i) => `amenity-${String(i).padStart(2, "0")}`);

describe("D32: filtros nuevos en la URL (parseo leniente)", () => {
  it("nombres de parámetros estables en español", () => {
    expect(LISTING_URL_PARAMS).toMatchObject({
      amenities: "comodidades",
      bathrooms: "banos",
      garages: "cocheras",
      totalM2Min: "sup",
      expensesMax: "expensas",
      financing: "financiacion",
    });
  });

  it("válido: todos los filtros nuevos", () => {
    const f = parseListingFilters(
      "comodidades=pileta,parrilla&banos=2&cocheras=1&sup=120&expensas=150000&financiacion=si",
    );
    expect(f).toMatchObject({
      amenities: ["parrilla", "pileta"],
      bathrooms: 2,
      garages: 1,
      totalM2Min: 120,
      expensesMax: 150000,
      financing: true,
    });
    expect(hasActiveListingFilters(f)).toBe(true);
  });

  it("inválido: cada parámetro roto se descarta por separado y el resto sobrevive (nunca lanza)", () => {
    const f = parseListingFilters(
      "comodidades=%%%,Pileta Grande,,pileta&banos=0&cocheras=11&sup=-3&expensas=abc&financiacion=no&tipo=casa",
    );
    expect(f.amenities).toEqual(["pileta"]);
    expect(f.bathrooms).toBeUndefined();
    expect(f.garages).toBeUndefined();
    expect(f.totalM2Min).toBeUndefined();
    expect(f.expensesMax).toBeUndefined();
    expect(f.financing).toBeUndefined();
    expect(f.propertyType).toBe("casa");
    expect(parseListingFilters("comodidades=%,,&financiacion=true").amenities).toBeUndefined();
    expect(parseListingFilters("financiacion=true").financing).toBeUndefined();
  });

  it("comodidades: sin repetidas, ordenadas y con tope de 10 (las primeras)", () => {
    expect(parseListingFilters("comodidades=b,a,b,a").amenities).toEqual(["a", "b"]);
    const f = parseListingFilters(`comodidades=${slugs(15).join(",")}`);
    expect(f.amenities).toHaveLength(MAX_FILTER_AMENITIES);
  });

  it("expensas 0 es válido (sin expensas); sup 0 no", () => {
    expect(parseListingFilters("expensas=0").expensesMax).toBe(0);
    expect(parseListingFilters("sup=0").totalM2Min).toBeUndefined();
  });

  it("serialización canónica e idempotente, con el orden fijo", () => {
    const q = canonicalListingQuery(
      "financiacion=si&expensas=100&sup=50&cocheras=1&banos=2&comodidades=pileta,parrilla&dorm=2",
    );
    expect(q).toBe(
      "dorm=2&comodidades=parrilla,pileta&banos=2&cocheras=1&sup=50&expensas=100&financiacion=si",
    );
    expect(canonicalListingQuery(q)).toBe(q);
    expect(serializeListingFilters(parseListingFilters(""))).toBe("");
    expect(q).toContain(`${LISTING_URL_PARAMS.financing}=${FINANCING_URL_VALUE}`);
  });
});

describe("D32: query de la API (estricta)", () => {
  it("toPublicListingsQuery: expensas ×100, comodidades separadas por coma y financing=true", () => {
    const q = toPublicListingsQuery(
      parseListingFilters(
        "comodidades=pileta,parrilla&banos=2&cocheras=1&sup=120&expensas=150000&financiacion=si",
      ),
    );
    expect(q).toMatchObject({
      amenities: "parrilla,pileta",
      bathrooms: "2",
      garages: "1",
      totalM2Min: "120",
      expensesMax: "15000000",
      financing: "true",
    });
    expect(PublicListingsQuerySchema.safeParse(q).success).toBe(true);
    expect(toPublicListingsQuery(parseListingFilters(""))).not.toHaveProperty("amenities");
  });

  it("válido: la salida del parseo", () => {
    const r = PublicListingsQuerySchema.parse({
      amenities: "pileta,parrilla",
      bathrooms: "2",
      garages: "1",
      totalM2Min: "120",
      expensesMax: "15000000",
      financing: "true",
    });
    expect(r).toMatchObject({
      amenities: ["pileta", "parrilla"],
      bathrooms: 2,
      garages: 1,
      totalM2Min: 120,
      expensesMax: 15000000,
      financing: true,
    });
    expect(PublicMapQuerySchema.safeParse({ amenities: "pileta", financing: "true" }).success).toBe(
      true,
    );
  });

  it("inválido: 400 en cada regla", () => {
    const bad: Array<[Record<string, string>, string]> = [
      [{ amenities: slugs(11).join(",") }, "Podés exigir hasta 10 comodidades"],
      [{ amenities: "pileta,pileta" }, "Hay comodidades repetidas"],
      [{ amenities: "Pileta Grande" }, ""],
      [{ amenities: "" }, ""],
      [{ bathrooms: "0" }, "Los baños: el mínimo es 1"],
      [{ bathrooms: "11" }, "Los baños: el máximo es 10"],
      [{ garages: "x" }, ""],
      [{ totalM2Min: "0" }, "La superficie mínima: el mínimo es 1"],
      [{ expensesMax: "-1" }, ""],
      [{ financing: "false" }, "El filtro de financiación no es válido"],
      [{ financing: "si" }, "El filtro de financiación no es válido"],
    ];
    for (const [query, message] of bad) {
      const r = PublicListingsQuerySchema.safeParse(query);
      expect(r.success, JSON.stringify(query)).toBe(false);
      if (!r.success && message) expect(r.error.issues[0]?.message).toBe(message);
    }
  });

  it("expand: una query sin los filtros nuevos sigue siendo válida (sitio anterior)", () => {
    const r = PublicListingsQuerySchema.parse({ operation: "sale", rooms: "2" });
    expect(r).not.toHaveProperty("amenities");
    expect(r).not.toHaveProperty("financing");
  });
});
