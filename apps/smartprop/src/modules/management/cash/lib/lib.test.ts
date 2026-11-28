import { describe, expect, it } from "vitest";
import { describeCashFailure } from "./failure";
import { apiMovementQuery, movementListHref, parseMovementSearch } from "./movements-query";

const UUID = "00000000-0000-4000-8000-000000000101";

describe("parseMovementSearch", () => {
  it("lee fechas y página; ignora lo inválido", () => {
    expect(parseMovementSearch({ desde: "2026-11-01", pagina: "3" })).toEqual({
      filters: { from: "2026-11-01", to: "" },
      page: 3,
      rangeInvalid: false,
    });
    expect(parseMovementSearch({ desde: "x", hasta: "2026-13-01", pagina: "-2" })).toEqual({
      filters: { from: "", to: "" },
      page: 1,
      rangeInvalid: false,
    });
  });

  it("un rango al revés no se aplica y se avisa", () => {
    const result = parseMovementSearch({ desde: "2026-12-01", hasta: "2026-11-01" });
    expect(result.rangeInvalid).toBe(true);
    expect(result.filters).toEqual({ from: "", to: "" });
  });

  it("arma la consulta de la API y el enlace de la pantalla", () => {
    const filters = { from: "2026-11-01", to: "2026-11-30" };
    expect(apiMovementQuery(filters, 2)).toBe("?from=2026-11-01&to=2026-11-30&page=2");
    expect(apiMovementQuery({ from: "", to: "" }, 1)).toBe("");
    expect(movementListHref(UUID, filters, 2)).toBe(
      `/panel/gestion/caja/${UUID}?desde=2026-11-01&hasta=2026-11-30&pagina=2`,
    );
    expect(movementListHref(UUID, { from: "", to: "" })).toBe(`/panel/gestion/caja/${UUID}`);
  });
});

describe("describeCashFailure", () => {
  const conflict = { kind: "conflict", code: "CONFLICT", message: "x" } as const;

  it("409 al guardar: nombre repetido, en el campo", () => {
    const view = describeCashFailure(conflict, "save");
    expect(view.name).toMatch(/Ya hay una caja activa/);
    expect(view.general).toBeNull();
  });

  it("409 al desactivar: la caja tiene saldo, aviso general", () => {
    const view = describeCashFailure(conflict, "deactivate");
    expect(view.name).toBeNull();
    expect(view.general).toMatch(/tiene saldo/);
  });

  it("otros fallos usan los textos comunes", () => {
    expect(describeCashFailure({ kind: "forbidden", message: "x" }, "save").general).toMatch(
      /No tenés permiso/,
    );
    expect(describeCashFailure({ kind: "unavailable", message: "x" }, "save").general).toMatch(
      /No pudimos conectarnos/,
    );
  });
});
