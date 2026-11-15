import { PublicSearchEventSchema } from "@smartprop/shared/metrics";
import { parseListingFilters } from "@smartprop/shared/site";
import { describe, expect, it } from "vitest";
import { toSearchEvent } from "./search-event";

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
