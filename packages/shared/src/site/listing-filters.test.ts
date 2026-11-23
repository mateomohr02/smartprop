import { describe, expect, it } from "vitest";
import {
  MAX_LISTING_PAGE,
  PublicListingsQuerySchema,
  PublicLocationsQuerySchema,
  PublicMapQuerySchema,
  PublicListingParamsSchema,
  canonicalListingQuery,
  hasActiveListingFilters,
  parseListingFilters,
  serializeListingFilters,
  toPublicListingsQuery,
} from "./index.js";

const parse = (qs: string) => parseListingFilters(qs);

describe("parseListingFilters: URL -> filtros", () => {
  it("válido: todos los filtros del prototipo (operación, tipo, localidad, dormitorios)", () => {
    expect(parse("?operacion=venta&tipo=casa&localidad=crespo&dorm=3")).toEqual({
      operation: "sale",
      propertyType: "casa",
      locality: "crespo",
      bedrooms: 3,
      sort: "recent",
      page: 1,
    });
  });

  it("válido: precio con moneda, ambientes, barrio, orden y página", () => {
    expect(
      parse(
        "operacion=alquiler&localidad=crespo&barrio=centro&moneda=usd&min=1000&max=2000&amb=2&orden=precio-asc&pagina=3",
      ),
    ).toEqual({
      operation: "rent",
      locality: "crespo",
      neighborhood: "centro",
      currency: "USD",
      priceMin: 1000,
      priceMax: 2000,
      rooms: 2,
      sort: "price_asc",
      page: 3,
    });
  });

  it("valores por defecto: sin parámetros => orden recientes, página 1, sin filtros", () => {
    const f = parse("");
    expect(f).toEqual({ sort: "recent", page: 1 });
    expect(hasActiveListingFilters(f)).toBe(false);
  });

  it("entradas inválidas => valores seguros, sin lanzar: cada parámetro se descarta por separado", () => {
    const f = parse(
      "operacion=compra&tipo=Casa%20<script>&localidad=&moneda=XXX&min=-5&max=abc&amb=0&dorm=99&orden=aleatorio&pagina=-1",
    );
    expect(f).toEqual({ sort: "recent", page: 1 });
    // un valor roto no arrastra a los buenos
    expect(parse("operacion=compra&tipo=casa").propertyType).toBe("casa");
  });

  it("no lanza con basura: strings enormes, unicode, parámetros repetidos, % mal formado", () => {
    expect(() => parse("tipo=" + "a".repeat(10_000))).not.toThrow();
    expect(parse("tipo=" + "a".repeat(10_000)).propertyType).toBeUndefined();
    expect(() => parse("%E0%A4%A&x=%")).not.toThrow();
    expect(parse("operacion=venta&operacion=alquiler").operation).toBe("sale");
    expect(parse("localidad=córdoba").locality).toBeUndefined();
  });

  it("acepta el objeto `searchParams` de Next (valores string o array) y URLSearchParams", () => {
    expect(
      parseListingFilters({ operacion: ["alquiler", "venta"], pagina: "2", otro: undefined }),
    ).toMatchObject({
      operation: "rent",
      page: 2,
    });
    expect(parseListingFilters(new URLSearchParams({ tipo: "departamento" })).propertyType).toBe(
      "departamento",
    );
  });

  it("ignora mayúsculas y espacios", () => {
    expect(parse("operacion=Venta&moneda=Usd&tipo=%20casa%20").operation).toBe("sale");
    expect(parse("moneda=Usd&min=10").currency).toBe("USD");
    expect(parse("tipo=%20casa%20").propertyType).toBe("casa");
  });

  it("la página se acota (el OFFSET no es infinito) y 0 vale 1", () => {
    expect(parse("pagina=999999").page).toBe(MAX_LISTING_PAGE);
    expect(parse("pagina=0").page).toBe(1);
    expect(parse("pagina=99999999999999999999").page).toBe(1);
  });

  it("reglas entre campos: el filtro de precio exige moneda y el orden por precio no (D41); barrio exige localidad; min > max se intercambian", () => {
    expect(parse("min=100&max=200")).toEqual({ sort: "recent", page: 1 });
    expect(parse("orden=precio-desc")).toEqual({ sort: "price_desc", page: 1 });
    expect(parse("orden=precio-desc&moneda=ars").sort).toBe("price_desc");
    expect(parse("barrio=centro").neighborhood).toBeUndefined();
    expect(parse("localidad=crespo&barrio=centro").neighborhood).toBe("centro");
    expect(parse("moneda=usd&min=500&max=100")).toMatchObject({ priceMin: 100, priceMax: 500 });
  });

  it("precio fuera de rango se descarta", () => {
    expect(parse("moneda=usd&max=99999999999").priceMax).toBeUndefined();
    expect(parse("moneda=usd&max=1000000000").priceMax).toBe(1_000_000_000);
  });
});

describe("serializeListingFilters: forma canónica", () => {
  it("válido: orden fijo de parámetros, minúsculas y sin valores por defecto", () => {
    const f = parse(
      "pagina=2&dorm=3&localidad=crespo&moneda=USD&min=100&operacion=venta&orden=recientes&utm_source=ig",
    );
    expect(serializeListingFilters(f)).toBe(
      "operacion=venta&localidad=crespo&moneda=usd&min=100&dorm=3&pagina=2",
    );
  });

  it("sin filtros => cadena vacía (la URL del listado es la limpia)", () => {
    expect(serializeListingFilters(parse(""))).toBe("");
    expect(serializeListingFilters(parse("pagina=1&orden=recientes"))).toBe("");
  });

  it("parse ∘ serialize es idempotente y canonicalListingQuery descarta parámetros ajenos", () => {
    const inputs = [
      "operacion=venta&tipo=casa&localidad=crespo&dorm=3",
      "dorm=3&tipo=casa&operacion=venta&fbclid=abc",
      "moneda=eur&min=5&max=1&orden=precio-desc&pagina=4",
      "basura=1&%%%=2",
    ];
    for (const input of inputs) {
      const canonical = canonicalListingQuery(input);
      expect(canonicalListingQuery(canonical)).toBe(canonical);
      expect(parse(canonical)).toEqual(parse(input));
    }
    expect(canonicalListingQuery("dorm=3&tipo=casa&operacion=venta&fbclid=abc")).toBe(
      "operacion=venta&tipo=casa&dorm=3",
    );
  });

  it("serializar aplica las reglas entre campos aunque el objeto llegue sin normalizar", () => {
    expect(
      serializeListingFilters({ sort: "price_asc", page: 1, priceMin: 10, neighborhood: "centro" }),
    ).toBe("orden=precio-asc");
  });

  it("hasActiveListingFilters: el orden y la página no cuentan como filtros", () => {
    expect(hasActiveListingFilters(parse("orden=precio-asc&moneda=usd&pagina=3"))).toBe(true); // moneda es filtro
    expect(hasActiveListingFilters(parse("pagina=3"))).toBe(false);
    expect(hasActiveListingFilters(parse("tipo=casa"))).toBe(true);
  });
});

describe("toPublicListingsQuery: URL -> query de la API", () => {
  it("convierte los precios de unidades enteras a la unidad mínima (×100) y fija locale, orden y tamaño", () => {
    const q = toPublicListingsQuery(
      parse("operacion=venta&moneda=usd&min=100000&max=200000&dorm=3"),
      {
        locale: "pt",
        featured: false,
      },
    );
    expect(q).toEqual({
      locale: "pt",
      operation: "sale",
      currency: "USD",
      priceMin: "10000000",
      priceMax: "20000000",
      bedrooms: "3",
      sort: "recent",
      page: "1",
      pageSize: "12",
      featured: "false",
    });
  });

  it("lo que arma el sitio siempre valida contra el schema estricto de la API", () => {
    const urls = [
      "",
      "operacion=venta&localidad=crespo&barrio=centro",
      "moneda=usd&min=1&max=9&orden=precio-asc&pagina=5&amb=2&dorm=2",
    ];
    for (const url of urls) {
      const result = PublicListingsQuerySchema.safeParse(toPublicListingsQuery(parse(url)));
      expect(result.success, url).toBe(true);
    }
  });
});

describe("PublicListingsQuerySchema (API, estricto)", () => {
  const ok = { sort: "recent" };
  it("válido: coerciona a números y aplica valores por defecto", () => {
    const r = PublicListingsQuerySchema.parse({
      currency: "USD",
      priceMin: "100",
      priceMax: "200",
      page: "2",
      featured: "true",
    });
    expect(r).toMatchObject({
      priceMin: 100,
      priceMax: 200,
      page: 2,
      pageSize: 12,
      sort: "recent",
      featured: true,
    });
    expect(PublicListingsQuerySchema.parse({})).toMatchObject({
      page: 1,
      pageSize: 12,
      sort: "recent",
    });
    expect(
      PublicListingsQuerySchema.safeParse({ ...ok, locale: "pt", operation: "temporary" }).success,
    ).toBe(true);
  });

  it("inválido: valores fuera de rango o mal formados => 400 (no se corrigen en silencio)", () => {
    for (const bad of [
      { page: "0" },
      { page: "101" },
      { pageSize: "101" },
      { pageSize: "1.5" },
      { operation: "venta" },
      { locale: "fr" },
      { currency: "usd" },
      { rooms: "11" },
      { priceMin: "-1", currency: "USD" },
      { featured: "yes" },
    ]) {
      expect(PublicListingsQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("inválido: reglas entre campos con mensajes en español", () => {
    const noCurrency = PublicListingsQuerySchema.safeParse({ priceMin: "100" });
    expect(noCurrency.success).toBe(false);
    if (!noCurrency.success)
      expect(noCurrency.error.issues[0]?.message).toBe("Indicá la moneda para filtrar por precio");
    expect(PublicListingsQuerySchema.safeParse({ sort: "price_asc" }).success).toBe(true);
    expect(
      PublicListingsQuerySchema.safeParse({ currency: "USD", priceMin: "500", priceMax: "100" })
        .success,
    ).toBe(false);
    expect(PublicListingsQuerySchema.safeParse({ neighborhood: "centro" }).success).toBe(false);
    expect(
      PublicListingsQuerySchema.safeParse({ locality: "crespo", neighborhood: "centro" }).success,
    ).toBe(true);
  });

  it("el mapa y las ubicaciones comparten filtros pero no paginan ni ordenan", () => {
    expect(
      PublicMapQuerySchema.safeParse({ operation: "sale", currency: "ARS", priceMax: "5" }).success,
    ).toBe(true);
    expect(PublicMapQuerySchema.safeParse({ priceMax: "5" }).success).toBe(false);
    expect(PublicMapQuerySchema.parse({ operation: "sale", page: "3" })).toEqual({
      operation: "sale",
    });
    expect(PublicLocationsQuerySchema.safeParse({ locale: "es", operation: "rent" }).success).toBe(
      true,
    );
    expect(PublicLocationsQuerySchema.safeParse({ operation: "x" }).success).toBe(false);
  });

  it("parámetros de ruta del detalle: idioma y slug válidos", () => {
    expect(PublicListingParamsSchema.safeParse({ locale: "es", slug: "casa-3-dorm" }).success).toBe(
      true,
    );
    expect(PublicListingParamsSchema.safeParse({ locale: "es", slug: "Casa 3" }).success).toBe(
      false,
    );
    expect(PublicListingParamsSchema.safeParse({ locale: "xx", slug: "casa" }).success).toBe(false);
    expect(PublicListingParamsSchema.safeParse({ locale: "es", slug: "../etc" }).success).toBe(
      false,
    );
  });
});
