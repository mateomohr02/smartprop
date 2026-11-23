import {
  BeaconEventSchema,
  MAX_SEARCH_IMPRESSION_LISTINGS,
  PublicSearchEventSchema,
} from "@smartprop/shared/metrics";
import { parseListingFilters } from "@smartprop/shared/site";
import { describe, expect, it } from "vitest";
import { toImpressionEvent, toSearchEvent } from "./search-event";

const event = (query: string, count = 7) => toSearchEvent(parseListingFilters(query), "es", count);

describe("toSearchEvent: el evento `search` del listado", () => {
  it("sin filtros no es una busqueda", () => {
    expect(event("")).toBeNull();
    expect(event("orden=precio-asc&vista=mapa&utm_source=x")).toBeNull();
  });

  it("a partir de la pagina 2 no es otra busqueda", () => {
    expect(event("operacion=venta&pagina=2")).toBeNull();
  });

  it("filtros como slugs y precios en la unidad minima, con la cantidad de resultados", () => {
    const e = event(
      "operacion=venta&tipo=casa&localidad=crespo&moneda=USD&min=100000&max=200000&amb=3&dorm=2",
      12,
    );
    expect(e).toEqual({
      locale: "es",
      operation: "sale",
      propertyType: "casa",
      locality: "crespo",
      currency: "USD",
      priceMin: 10_000_000,
      priceMax: 20_000_000,
      rooms: 3,
      bedrooms: 2,
      resultCount: 12,
    });
  });

  it("una busqueda sin resultados es la demanda insatisfecha: resultCount 0", () => {
    expect(event("operacion=alquiler", 0)).toMatchObject({ operation: "rent", resultCount: 0 });
  });

  it("acota la cantidad al tope del contrato y nunca es negativa ni decimal", () => {
    expect(event("operacion=venta", 5_000_000)?.resultCount).toBe(100_000);
    expect(event("operacion=venta", -3)?.resultCount).toBe(0);
    expect(event("operacion=venta", 2.9)?.resultCount).toBe(2);
  });

  it("el barrio sin localidad se descarta (como en la URL canonica)", () => {
    const e = event("operacion=venta&barrio=centro");
    expect(e).not.toHaveProperty("neighborhood");
  });

  it("el precio sin moneda se descarta", () => {
    const e = event("operacion=venta&min=1000");
    expect(e).not.toHaveProperty("priceMin");
    expect(e).not.toHaveProperty("currency");
  });

  it("siempre cumple el schema del contrato y no lleva texto libre ni la URL", () => {
    for (const query of [
      "operacion=venta",
      "tipo=casa&localidad=crespo&barrio=centro",
      "operacion=alquiler&moneda=ARS&min=1&max=999&dorm=1",
    ]) {
      const e = event(query);
      expect(PublicSearchEventSchema.safeParse(e).success, query).toBe(true);
      expect(JSON.stringify(e)).not.toMatch(/http|utm|\?/);
    }
  });
});

describe("toSearchEvent con los filtros nuevos (D32)", () => {
  it("una busqueda que solo usa filtros nuevos no genera evento (el contrato no los acepta)", () => {
    expect(
      toSearchEvent(
        {
          sort: "recent",
          page: 1,
          amenities: ["pileta"],
          bathrooms: 2,
          totalM2Min: 80,
          expensesMax: 150000,
          financing: true,
        },
        "es",
        4,
      ),
    ).toBeNull();
  });

  it("con un filtro conocido el evento sale y NO lleva los nuevos", () => {
    const event = toSearchEvent(
      { sort: "recent", page: 1, operation: "sale", amenities: ["pileta"], financing: true },
      "es",
      4,
    );
    expect(event).toEqual({ locale: "es", operation: "sale", resultCount: 4 });
    expect(JSON.stringify(event)).not.toMatch(/pileta|financ|amenit|bathroom/);
  });
});

describe("toImpressionEvent (D34)", () => {
  const A = "5b7f1c2e-9a3d-4e8f-8c61-2d4a6b8c0e1f";
  const B = "6c8f2d3f-0b4e-4f90-9d72-3e5b7c9d1f20";

  it("un evento por pagina con los ids mostrados, sin repetidos", () => {
    expect(toImpressionEvent([A, B, A], "es")).toEqual({
      type: "search_impression",
      pageType: "listing",
      locale: "es",
      listingIds: [A, B],
    });
  });

  it("respeta el tope del contrato", () => {
    const ids = Array.from(
      { length: MAX_SEARCH_IMPRESSION_LISTINGS + 5 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(toImpressionEvent(ids, "es")?.listingIds).toHaveLength(MAX_SEARCH_IMPRESSION_LISTINGS);
  });

  it("sin publicaciones no hay evento", () => {
    expect(toImpressionEvent([], "es")).toBeNull();
  });

  it("el evento es valido para el contrato del beacon", () => {
    const event = toImpressionEvent([A, B], "pt");
    expect(BeaconEventSchema.safeParse(event).success).toBe(true);
  });
});
