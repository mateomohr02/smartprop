import { describe, expect, it } from "vitest";
import {
  apiStatementQuery,
  lesseeStatementHref,
  ownerStatementHref,
  parseStatementSearch,
} from "./query";

const UUID = "00000000-0000-4000-8000-000000000101";

describe("parseStatementSearch", () => {
  it("sin parámetros: sin fechas y en pesos", () => {
    expect(parseStatementSearch({})).toEqual({
      filters: { from: "", to: "", currency: "ARS" },
      rangeInvalid: false,
    });
  });

  it("lee fechas y moneda válidas; ignora lo inválido", () => {
    expect(
      parseStatementSearch({ desde: "2026-11-01", hasta: "2026-11-30", moneda: "USD" }).filters,
    ).toEqual({ from: "2026-11-01", to: "2026-11-30", currency: "USD" });
    expect(
      parseStatementSearch({ desde: "ayer", hasta: "2026-02-30", moneda: "EUR" }).filters,
    ).toEqual({ from: "", to: "", currency: "ARS" });
  });

  it("un rango al revés no se aplica y se avisa", () => {
    const result = parseStatementSearch({ desde: "2026-12-01", hasta: "2026-11-01" });
    expect(result.rangeInvalid).toBe(true);
    expect(result.filters).toEqual({ from: "", to: "", currency: "ARS" });
  });
});

describe("armado de consultas y enlaces", () => {
  const filters = { from: "2026-11-01", to: "2026-11-30", currency: "USD" as const };

  it("la consulta del inquilino no lleva moneda; la del propietario sí", () => {
    expect(apiStatementQuery(filters, false)).toBe("?from=2026-11-01&to=2026-11-30");
    expect(apiStatementQuery(filters, true)).toBe("?currency=USD&from=2026-11-01&to=2026-11-30");
    expect(apiStatementQuery({ from: "", to: "", currency: "ARS" }, true)).toBe("?currency=ARS");
    expect(apiStatementQuery({ from: "", to: "", currency: "ARS" }, false)).toBe("");
  });

  it("los enlaces conservan filtros y omiten la moneda por defecto", () => {
    expect(lesseeStatementHref(UUID, filters)).toBe(
      `/panel/gestion/cuenta-corriente/inquilino/${UUID}?desde=2026-11-01&hasta=2026-11-30`,
    );
    expect(ownerStatementHref(UUID, filters)).toBe(
      `/panel/gestion/cuenta-corriente/propietario/${UUID}?moneda=USD&desde=2026-11-01&hasta=2026-11-30`,
    );
    expect(ownerStatementHref(UUID, { from: "", to: "", currency: "ARS" })).toBe(
      `/panel/gestion/cuenta-corriente/propietario/${UUID}`,
    );
  });
});
