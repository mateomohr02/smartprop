import { describe, expect, it } from "vitest";
import {
  buildLocationOptions,
  countFiltersForType,
  listingsHref,
  locationValue,
  parseView,
} from "./filter-ui";

describe("countFiltersForType (ambientes y dormitorios segun el tipo)", () => {
  it("sin tipo se ofrecen los dos", () => {
    expect(countFiltersForType(undefined)).toEqual({ rooms: true, bedrooms: true });
  });

  it("casas y quintas: dormitorios; locales y oficinas: ambientes", () => {
    expect(countFiltersForType("casa")).toEqual({ rooms: false, bedrooms: true });
    expect(countFiltersForType("quinta")).toEqual({ rooms: false, bedrooms: true });
    expect(countFiltersForType("local")).toEqual({ rooms: true, bedrooms: false });
    expect(countFiltersForType("oficina")).toEqual({ rooms: true, bedrooms: false });
  });

  it("departamentos, PH y duplex: los dos; terrenos y campos: ninguno", () => {
    expect(countFiltersForType("departamento")).toEqual({ rooms: true, bedrooms: true });
    expect(countFiltersForType("ph")).toEqual({ rooms: true, bedrooms: true });
    expect(countFiltersForType("terreno")).toEqual({ rooms: false, bedrooms: false });
    expect(countFiltersForType("campo")).toEqual({ rooms: false, bedrooms: false });
  });

  it("un tipo que la plantilla no conoce (catalogo global) no esconde filtros", () => {
    expect(countFiltersForType("tipo-nuevo")).toEqual({ rooms: true, bedrooms: true });
  });
});

describe("buildLocationOptions", () => {
  const locations = {
    localities: [
      {
        name: "Crespo",
        slug: "crespo",
        provinceName: "Entre Ríos",
        count: 12,
        neighborhoods: [{ name: "Centro", slug: "centro", count: 5 }],
      },
      {
        name: "Aldea",
        slug: "aldea-entre-rios",
        provinceName: "Entre Ríos",
        count: 2,
        neighborhoods: [],
      },
      {
        name: "Aldea",
        slug: "aldea-santa-fe",
        provinceName: "Santa Fe",
        count: 1,
        neighborhoods: [],
      },
    ],
  };

  it("localidad y debajo sus barrios, con la cantidad de publicaciones", () => {
    const options = buildLocationOptions(locations);
    expect(options[0]).toEqual({ value: "crespo", label: "Crespo (12)" });
    expect(options[1]).toEqual({ value: "crespo/centro", label: "Crespo · Centro (5)" });
  });

  it("desambigua localidades homonimas con la provincia", () => {
    const labels = buildLocationOptions(locations).map((o) => o.label);
    expect(labels).toContain("Aldea (Entre Ríos) (2)");
    expect(labels).toContain("Aldea (Santa Fe) (1)");
  });

  it("locationValue vuelve a armar el valor del selector", () => {
    expect(locationValue({})).toBe("");
    expect(locationValue({ locality: "crespo" })).toBe("crespo");
    expect(locationValue({ locality: "crespo", neighborhood: "centro" })).toBe("crespo/centro");
  });
});

describe("listingsHref / parseView", () => {
  it("arma la URL canonica y suma los parametros propios del sitio", () => {
    const filters = { sort: "recent", page: 1, operation: "sale", bedrooms: 3 } as const;
    expect(listingsHref(filters, "es", "es")).toBe("/propiedades?operacion=venta&dorm=3");
    expect(listingsHref({ ...filters, page: 2 }, "pt", "es", { vista: "mapa" })).toBe(
      "/pt/imoveis?operacion=venta&dorm=3&pagina=2&vista=mapa",
    );
    expect(listingsHref({ sort: "recent", page: 1 }, "es", "es")).toBe("/propiedades");
  });

  it("la vista solo es mapa con vista=mapa", () => {
    expect(parseView("mapa")).toBe("map");
    expect(parseView(" MAPA ")).toBe("map");
    expect(parseView(["mapa", "lista"])).toBe("map");
    expect(parseView(undefined)).toBe("list");
    expect(parseView("otra")).toBe("list");
  });
});
