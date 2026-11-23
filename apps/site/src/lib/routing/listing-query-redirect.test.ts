import { describe, expect, it } from "vitest";
import { canonicalizeListingSearch, isListingPathname } from "./listing-query-redirect";

describe("isListingPathname", () => {
  it.each(["/propiedades", "/pt/imoveis", "/en/properties", "/imoveis", "/es/propiedades"])(
    "%s es el listado",
    (pathname) => {
      expect(isListingPathname(pathname)).toBe(true);
    },
  );

  it.each([
    "/",
    "/venta/casa",
    "/pt/venda/casa",
    "/terminos",
    "/propiedades/x",
    "/pt",
    "/pt/imoveis/x",
    "",
  ])("%j no lo es", (pathname) => {
    expect(isListingPathname(pathname)).toBe(false);
  });
});

describe("canonicalizeListingSearch (301 a la URL canonica)", () => {
  it("una URL ya canonica no redirige", () => {
    expect(canonicalizeListingSearch("")).toBeNull();
    expect(canonicalizeListingSearch("?operacion=venta&tipo=casa&dorm=3")).toBeNull();
    expect(
      canonicalizeListingSearch(
        "?operacion=venta&moneda=usd&min=1000&max=2000&orden=precio-asc&pagina=2",
      ),
    ).toBeNull();
  });

  it("quita los valores por defecto y los parametros vacios del formulario", () => {
    expect(canonicalizeListingSearch("?operacion=&tipo=&min=&max=&amb=&dorm=")).toBe("");
    expect(canonicalizeListingSearch("?operacion=venta&orden=recientes&pagina=1")).toBe(
      "?operacion=venta",
    );
  });

  it("normaliza mayusculas y reordena", () => {
    expect(canonicalizeListingSearch("?dorm=3&operacion=VENTA&tipo=Casa")).toBe(
      "?operacion=venta&tipo=casa&dorm=3",
    );
  });

  it("descarta lo invalido y toma el primer valor de un repetido", () => {
    expect(canonicalizeListingSearch("?operacion=venta&dorm=3&dorm=4&amb=99&moneda=xxx")).toBe(
      "?operacion=venta&dorm=3",
    );
  });

  it("min > max se intercambian; precio sin moneda se descarta; barrio sin localidad se descarta", () => {
    expect(canonicalizeListingSearch("?moneda=usd&min=200&max=100")).toBe(
      "?moneda=usd&min=100&max=200",
    );
    expect(canonicalizeListingSearch("?min=100&max=200")).toBe("");
    expect(canonicalizeListingSearch("?barrio=centro")).toBe("");
  });

  it("acota la pagina al tope", () => {
    expect(canonicalizeListingSearch("?pagina=9999")).toBe("?pagina=100");
  });

  it("conserva los parametros que no son filtros (utm, fbclid, vista): no se pierde la atribucion", () => {
    expect(canonicalizeListingSearch("?utm_source=ig&operacion=VENTA&utm_campaign=a%20b")).toBe(
      "?operacion=venta&utm_source=ig&utm_campaign=a+b",
    );
    expect(canonicalizeListingSearch("?operacion=venta&utm_source=ig")).toBeNull();
    expect(canonicalizeListingSearch("?vista=mapa&orden=recientes")).toBe("?vista=mapa");
  });

  it("es idempotente: aplicar el resultado no vuelve a redirigir", () => {
    for (const search of [
      "?dorm=3&operacion=VENTA&utm_source=x",
      "?operacion=&orden=precio-desc&moneda=ars",
      "?%E0%A4%A=1&pagina=0",
    ]) {
      const once = canonicalizeListingSearch(search);
      if (once !== null) expect(canonicalizeListingSearch(once)).toBeNull();
    }
  });

  it("un valor mal codificado no lanza", () => {
    expect(() => canonicalizeListingSearch("?operacion=%E0%A4%A&tipo=%")).not.toThrow();
  });
});

describe("canonicalizeListingSearch: comodidades repetidas (D32)", () => {
  it("las casillas del formulario (comodidades repetido) se juntan en un solo parametro", () => {
    expect(canonicalizeListingSearch("?comodidades=pileta&comodidades=quincho")).toBe(
      "?comodidades=pileta,quincho",
    );
  });

  it("conserva el resto de los filtros y de los parametros que no son filtros", () => {
    expect(
      canonicalizeListingSearch(
        "?operacion=venta&comodidades=quincho&comodidades=pileta&utm_source=ig",
      ),
    ).toBe("?operacion=venta&comodidades=pileta,quincho&utm_source=ig");
  });

  it("una lista ya junta y ordenada no redirige", () => {
    expect(canonicalizeListingSearch("?comodidades=pileta,quincho")).toBeNull();
  });

  it("los filtros nuevos en su forma canonica no redirigen", () => {
    expect(canonicalizeListingSearch("?banos=2&sup=80&expensas=150000&financiacion=si")).toBeNull();
  });

  it("un valor de financiacion que no es `si` se descarta", () => {
    expect(canonicalizeListingSearch("?financiacion=no")).toBe("");
  });
});
