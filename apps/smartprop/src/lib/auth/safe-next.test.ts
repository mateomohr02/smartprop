import { describe, expect, it } from "vitest";
import { sanitizeNext } from "./safe-next";

describe("sanitizeNext", () => {
  it("acepta rutas internas del panel y del backoffice, con query", () => {
    expect(sanitizeNext("/panel")).toBe("/panel");
    expect(sanitizeNext("/panel/propiedades?page=2")).toBe("/panel/propiedades?page=2");
    expect(sanitizeNext("/admin/tenants")).toBe("/admin/tenants");
  });

  it("descarta el hash", () => {
    expect(sanitizeNext("/panel/leads#x")).toBe("/panel/leads");
  });

  it.each([
    ["URL absoluta", "https://evil.example/panel"],
    ["protocolo relativo", "//evil.example/panel"],
    ["barra invertida", "/\\evil.example"],
    ["barra y barra invertida", "/panel\\..\\..\\x"],
    ["javascript", "javascript:alert(1)"],
    ["sin barra inicial", "panel"],
    ["tab dentro de la barra", "/\t/evil.example"],
    ["salto de linea", "/panel\n/evil"],
    ["caracter nulo", "/panel\u0000"],
    ["ruta publica", "/ingresar"],
    ["recorrido hacia afuera del area", "/panel/../ingresar"],
    ["prefijo parecido", "/panelista"],
    ["con basePath ya incluido", "/smartprop/panel"],
    ["vacio", ""],
  ])("rechaza %s", (_name, value) => {
    expect(sanitizeNext(value)).toBeNull();
  });

  it("rechaza lo que no es texto o es demasiado largo", () => {
    expect(sanitizeNext(undefined)).toBeNull();
    expect(sanitizeNext(null)).toBeNull();
    expect(sanitizeNext(["/panel"])).toBeNull();
    expect(sanitizeNext(`/panel/${"a".repeat(600)}`)).toBeNull();
  });

  it("con area, exige que la ruta sea de esa area", () => {
    expect(sanitizeNext("/panel/leads", "panel")).toBe("/panel/leads");
    expect(sanitizeNext("/admin", "panel")).toBeNull();
    expect(sanitizeNext("/panel", "admin")).toBeNull();
  });
});
