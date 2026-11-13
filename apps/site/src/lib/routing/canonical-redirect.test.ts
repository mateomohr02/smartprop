import { describe, expect, it } from "vitest";
import { decideCanonicalRedirect, type CanonicalRedirectInput } from "./canonical-redirect";

const CANONICAL = "https://www.inmobiliaria-ejemplo.com.ar";
const base: CanonicalRedirectInput = {
  method: "GET",
  host: "www.inmobiliaria-ejemplo.com.ar",
  pathname: "/",
  search: "",
  canonicalOrigin: CANONICAL,
};
const decide = (override: Partial<CanonicalRedirectInput>) =>
  decideCanonicalRedirect({ ...base, ...override });

describe("301 al dominio canonico", () => {
  it.each([
    ["*.vercel.app", "inmobiliaria-ejemplo-abc123.vercel.app"],
    ["variante sin www", "inmobiliaria-ejemplo.com.ar"],
    ["otro dominio cualquiera", "otro.example"],
    ["otro dominio con mayusculas", "WWW.OTRO.EXAMPLE"],
  ])("%s redirige 301 conservando ruta y query", (_name, host) => {
    expect(decide({ host, pathname: "/venta/casa-x", search: "?precio=1" })).toEqual({
      location: `${CANONICAL}/venta/casa-x?precio=1`,
      status: 301,
    });
  });

  it("conserva el prefijo de idioma", () => {
    expect(decide({ host: "x.vercel.app", pathname: "/pt/venda/casa" })?.location).toBe(
      `${CANONICAL}/pt/venda/casa`,
    );
  });

  it("HEAD tambien es 301; un POST a otro host se redirige con 308 (no pierde el metodo)", () => {
    expect(decide({ host: "x.vercel.app", method: "HEAD" })?.status).toBe(301);
    expect(decide({ host: "x.vercel.app", method: "POST", pathname: "/api/e" })?.status).toBe(308);
  });

  it("el host canonico no se redirige (con o sin puerto por defecto, sin importar mayusculas)", () => {
    expect(decide({ host: "www.inmobiliaria-ejemplo.com.ar" })).toBeNull();
    expect(decide({ host: "WWW.Inmobiliaria-Ejemplo.com.ar:443" })).toBeNull();
  });

  it("un puerto no estandar es otro host y se redirige", () => {
    expect(decide({ host: "www.inmobiliaria-ejemplo.com.ar:8080" })?.status).toBe(301);
  });

  it("fuera de produccion (sin origen canonico) nunca redirige", () => {
    expect(decide({ host: "cualquiera.vercel.app", canonicalOrigin: null })).toBeNull();
  });

  it("/api/revalidate no se redirige aunque llegue por otro host", () => {
    expect(
      decide({ host: "x.vercel.app", method: "POST", pathname: "/api/revalidate" }),
    ).toBeNull();
  });

  it("no se puede forzar un redirect a otro host con una ruta que empieza con //", () => {
    const redirect = decide({ host: "x.vercel.app", pathname: "//evil.example/x" });
    expect(redirect).not.toBeNull();
    expect(new URL(redirect!.location).host).toBe("www.inmobiliaria-ejemplo.com.ar");
  });

  it("el destino sale del entorno: el host del request no influye en el Location", () => {
    const redirect = decide({ host: "evil.example" });
    expect(redirect?.location.startsWith(CANONICAL)).toBe(true);
  });
});
