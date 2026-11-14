import { describe, expect, it } from "vitest";
import {
  detailPath,
  detailRoute,
  goneNoticePath,
  legalPath,
  listingsPath,
  matchDetailPathname,
  parseDetailParams,
  resolveOperationSegment,
  resolveSegment,
} from "./site-routes";

describe("resolveSegment (paginas fijas por idioma)", () => {
  it("reconoce el listado, los legales y el aviso en cada idioma", () => {
    expect(resolveSegment("propiedades", "es")).toEqual({ kind: "listing" });
    expect(resolveSegment("imoveis", "pt")).toEqual({ kind: "listing" });
    expect(resolveSegment("properties", "en")).toEqual({ kind: "listing" });
    expect(resolveSegment("terminos", "es")).toEqual({ kind: "legal", doc: "terms" });
    expect(resolveSegment("privacidade", "pt")).toEqual({ kind: "legal", doc: "privacy" });
    expect(resolveSegment("cookies", "en")).toEqual({ kind: "legal", doc: "cookies" });
    expect(resolveSegment("no-disponible", "es")).toEqual({ kind: "gone-notice" });
  });

  it("el segmento de un idioma no vale en otro (cada URL tiene una sola forma)", () => {
    expect(resolveSegment("imoveis", "es")).toBeNull();
    expect(resolveSegment("propiedades", "pt")).toBeNull();
  });

  it.each([
    "",
    "venta",
    "PROPIEDADES",
    "propiedades/",
    "..",
    "%2e%2e",
    "__proto__",
    "constructor",
    "404",
    "a".repeat(80),
  ])("%j es 404", (segment) => {
    expect(resolveSegment(segment, "es")).toBeNull();
  });
});

describe("resolveOperationSegment", () => {
  it("traduce la operacion por idioma", () => {
    expect(resolveOperationSegment("venta", "es")).toBe("sale");
    expect(resolveOperationSegment("alquiler", "es")).toBe("rent");
    expect(resolveOperationSegment("temporario", "es")).toBe("temporary");
    expect(resolveOperationSegment("venda", "pt")).toBe("sale");
    expect(resolveOperationSegment("sale", "en")).toBe("sale");
  });

  it("una operacion de otro idioma o desconocida es null", () => {
    expect(resolveOperationSegment("venda", "es")).toBeNull();
    expect(resolveOperationSegment("sale", "es")).toBeNull();
    expect(resolveOperationSegment("toString", "es")).toBeNull();
  });
});

describe("parseDetailParams (se valida ANTES de armar la ruta de la API)", () => {
  it("acepta operacion del idioma y slug valido", () => {
    expect(parseDetailParams({ operation: "venta", slug: "casa-con-pileta-2" }, "es")).toEqual({
      operation: "sale",
      slug: "casa-con-pileta-2",
    });
  });

  it.each([
    ["operacion desconocida", { operation: "compra", slug: "casa" }],
    ["operacion de otro idioma", { operation: "venda", slug: "casa" }],
    ["mayusculas", { operation: "venta", slug: "Casa" }],
    ["slug con punto", { operation: "venta", slug: "casa.html" }],
    ["slug con barra codificada", { operation: "venta", slug: "a%2fb" }],
    ["slug con traversal", { operation: "venta", slug: ".." }],
    ["slug con guiones dobles", { operation: "venta", slug: "a--b" }],
    ["slug vacio", { operation: "venta", slug: "" }],
    ["slug demasiado largo", { operation: "venta", slug: "a".repeat(121) }],
    ["slug con espacios", { operation: "venta", slug: "casa bonita" }],
    ["slug con query", { operation: "venta", slug: "casa?x=1" }],
  ])("%s es null (404 sin llamar a la API)", (_name, raw) => {
    expect(parseDetailParams(raw, "es")).toBeNull();
  });
});

describe("armado de rutas", () => {
  it("el idioma principal va sin prefijo y los secundarios con prefijo", () => {
    expect(listingsPath("es", "es")).toBe("/propiedades");
    expect(listingsPath("pt", "es")).toBe("/pt/imoveis");
    expect(detailPath("sale", "casa-x", "es", "es")).toBe("/venta/casa-x");
    expect(detailPath("sale", "casa-x-pt", "pt", "es")).toBe("/pt/venda/casa-x-pt");
    expect(detailPath("rent", "casa-x", "es", "pt")).toBe("/es/alquiler/casa-x");
    expect(detailPath("rent", "casa-x", "pt", "pt")).toBe("/aluguel/casa-x");
    expect(legalPath("privacy", "en", "es")).toBe("/en/privacy");
    expect(goneNoticePath("es", "es")).toBe("/no-disponible");
    expect(detailRoute("temporary", "casa-x", "pt")).toBe("/temporada/casa-x");
  });
});

describe("matchDetailPathname", () => {
  it("reconoce /<operacion>/<slug> con o sin prefijo de idioma", () => {
    expect(matchDetailPathname("/venta/casa-x")).toEqual({
      localeSegment: null,
      operation: "venta",
      slug: "casa-x",
    });
    expect(matchDetailPathname("/pt/venda/casa-x")).toEqual({
      localeSegment: "pt",
      operation: "venda",
      slug: "casa-x",
    });
  });

  it.each(["/", "/propiedades", "/pt/imoveis", "/a/b/c", "/pt/venda/casa/extra", "/venta/casa/"])(
    "%s no es un detalle",
    (pathname) => {
      expect(matchDetailPathname(pathname)).toBeNull();
    },
  );
});
