import { describe, expect, it } from "vitest";
import { apiListQuery, hasFilters, listHref, parseListSearch } from "./list-query";

const TYPE = "3f2c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";

describe("parseListSearch", () => {
  it("sin parametros: pagina 1 y sin filtros", () => {
    const { filters, page, query } = parseListSearch({});
    expect(page).toBe(1);
    expect(hasFilters(filters)).toBe(false);
    expect(apiListQuery(query)).toBe("");
  });

  it("toma los filtros validos de la URL", () => {
    const { filters, page, query } = parseListSearch({
      q: "  casa  ",
      status: "published",
      operation: "sale",
      tipo: TYPE,
      pagina: "3",
    });
    expect(filters).toEqual({
      q: "casa",
      status: "published",
      operation: "sale",
      propertyTypeId: TYPE,
    });
    expect(page).toBe(3);
    expect(apiListQuery(query)).toBe(
      `?q=casa&status=published&operation=sale&propertyTypeId=${TYPE}&page=3`,
    );
  });

  it("ignora lo invalido y los filtros vacios de un formulario GET", () => {
    const { filters, page } = parseListSearch({
      q: "",
      status: "borrado",
      operation: "",
      tipo: "no-es-un-uuid",
      pagina: "-4",
    });
    expect(hasFilters(filters)).toBe(false);
    expect(page).toBe(1);
  });

  it("toma el primer valor si el parametro viene repetido", () => {
    expect(parseListSearch({ status: ["paused", "closed"] }).filters.status).toBe("paused");
  });

  it("no deja pasar una busqueda de mas de 80 caracteres", () => {
    expect(parseListSearch({ q: "x".repeat(81) }).filters.q).toBe("");
  });
});

describe("listHref", () => {
  it("conserva los filtros y omite la pagina 1", () => {
    const filters = { q: "casa", status: "draft", operation: "", propertyTypeId: "" } as const;
    expect(listHref(filters, 1)).toBe("?q=casa&status=draft");
    expect(listHref(filters, 2)).toBe("?q=casa&status=draft&pagina=2");
    expect(listHref({ q: "", status: "", operation: "", propertyTypeId: "" }, 1)).toBe("");
  });
});
