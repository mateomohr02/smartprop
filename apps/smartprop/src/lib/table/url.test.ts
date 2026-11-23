import { describe, expect, it } from "vitest";
import { readTable, tableFields, tableHref, tableQuery } from "./url";

describe("D40 · estado de la tabla en la URL", () => {
  it("lee orden y filtros con el formato de packages/shared y descarta lo inválido", () => {
    const state = readTable(
      "listing",
      new URLSearchParams(
        "q=casa&sort=price:desc&f.status=in:draft&f.nope=in:x&f.price=between:a,",
      ),
    );
    expect(state.sorts).toEqual([{ field: "price", dir: "desc" }]);
    expect(state.filters).toEqual({ status: { op: "in", values: ["draft"] } });
  });

  it("sin parámetros devuelve el orden por defecto y ningún filtro", () => {
    const state = readTable("lead", new URLSearchParams(""));
    expect(state.sorts).toEqual([{ field: "createdAt", dir: "desc" }]);
    expect(state.filters).toEqual({});
  });

  it("el enlace conserva el resto de los parámetros, reemplaza los de la tabla y vuelve a la página 1", () => {
    const href = tableHref(
      "/panel/leads",
      new URLSearchParams("q=ana&estado=new&pagina=3&sort=createdAt:asc&f.status=in:lost"),
      "lead",
      {
        sorts: [{ field: "updatedAt", dir: "desc" }],
        filters: { status: { op: "in", values: ["won"] } },
      },
    );
    expect(href).toBe("/panel/leads?q=ana&estado=new&sort=updatedAt:desc&f.status=in:won");
  });

  it("sin orden ni filtros el enlace queda limpio", () => {
    expect(tableHref("/panel/leads", new URLSearchParams("sort=updatedAt:asc"), "lead", {})).toBe(
      "/panel/leads",
    );
  });

  it("con prefijo, dos tablas conviven sin pisarse", () => {
    const search = new URLSearchParams("u.sort=email:desc&i.f.role=in:admin");
    expect(readTable("users", search, "u.").sorts).toEqual([{ field: "email", dir: "desc" }]);
    expect(readTable("users", search, "i.").filters).toEqual({
      role: { op: "in", values: ["admin"] },
    });
    const href = tableHref(
      "/panel/usuarios",
      search,
      "users",
      { sorts: [{ field: "name", dir: "desc" }], filters: {} },
      { prefix: "u.", pageParam: null },
    );
    expect(href).toBe("/panel/usuarios?i.f.role=in%3Aadmin&u.sort=name:desc");
  });

  it("serializa y expone los campos ocultos para los formularios GET", () => {
    const state = { sorts: [{ field: "price", dir: "asc" as const }], filters: {} };
    expect(tableQuery("listing", state)).toBe("sort=price:asc");
    expect(tableFields("listing", state)).toEqual([["sort", "price:asc"]]);
    expect(tableFields("listing", {})).toEqual([]);
  });
});
