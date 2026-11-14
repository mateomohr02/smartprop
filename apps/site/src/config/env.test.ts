import { describe, expect, it } from "vitest";
import { parseMediaEnv, parsePublicEnv, parseServerEnv } from "./env";

const KEY = "k".repeat(40);
const valid = {
  API_URL: "https://api.example.com/",
  TENANT_ID: "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d",
  SITE_API_KEY: KEY,
  NEXT_PUBLIC_SITE_URL: "https://www.inmobiliaria-ejemplo.com.ar",
  VERCEL_ENV: "production",
  NODE_ENV: "production",
};

describe("parseServerEnv", () => {
  it("parsea un entorno valido y normaliza la URL de la API", () => {
    const env = parseServerEnv(valid);
    expect(env.API_URL).toBe("https://api.example.com");
    expect(env.TENANT_ID).toBe(valid.TENANT_ID);
    expect(env.isProduction).toBe(true);
  });

  it.each([
    ["API_URL ausente", { API_URL: undefined }, "API_URL"],
    ["API_URL que no es URL", { API_URL: "no-es-url" }, "API_URL"],
    ["TENANT_ID que no es UUID", { TENANT_ID: "123" }, "TENANT_ID"],
    ["SITE_API_KEY corta", { SITE_API_KEY: "corta" }, "SITE_API_KEY"],
    ["SITE_API_KEY ausente", { SITE_API_KEY: undefined }, "SITE_API_KEY"],
    ["VERCEL_ENV desconocido", { VERCEL_ENV: "staging" }, "VERCEL_ENV"],
    ["NODE_ENV desconocido", { NODE_ENV: "otro" }, "NODE_ENV"],
  ])("falla con %s", (_name, override, field) => {
    expect(() => parseServerEnv({ ...valid, ...override })).toThrow(field);
  });

  it("el mensaje de error no filtra el valor de la clave", () => {
    try {
      parseServerEnv({ ...valid, SITE_API_KEY: "secreto-corto" });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).not.toContain("secreto-corto");
    }
  });
});

describe("parsePublicEnv", () => {
  it("no exige secretos", () => {
    const env = parsePublicEnv({
      NEXT_PUBLIC_SITE_URL: "https://x.example.com",
      VERCEL_ENV: "preview",
    });
    expect(env.isProduction).toBe(false);
  });

  it("sin VERCEL_ENV asume no produccion y usa localhost como URL", () => {
    const env = parsePublicEnv({});
    expect(env.isProduction).toBe(false);
    expect(env.NEXT_PUBLIC_SITE_URL).toBe("http://localhost:3000");
  });

  it("en produccion exige NEXT_PUBLIC_SITE_URL", () => {
    expect(() => parsePublicEnv({ VERCEL_ENV: "production" })).toThrow("NEXT_PUBLIC_SITE_URL");
  });

  it("el entorno publico no contiene la clave HMAC", () => {
    const env = parsePublicEnv(valid);
    expect(JSON.stringify(env)).not.toContain(KEY);
  });
});

describe("parseMediaEnv (fotos y mapa, lectura en runtime)", () => {
  it("sin variables: no hay cuenta ni mapa (falla cerrado, sin romper el render)", () => {
    expect(parseMediaEnv({})).toEqual({ cloudinaryCloudName: undefined, map: null });
  });

  it("arma la plantilla de teselas con el origen y la ruta por defecto", () => {
    const env = parseMediaEnv({
      CLOUDINARY_CLOUD_NAME: "mi-cuenta",
      MAP_TILES_ORIGIN: "https://tiles.example.com/",
    });
    expect(env.cloudinaryCloudName).toBe("mi-cuenta");
    expect(env.map).toEqual({
      tileUrl: "https://tiles.example.com/{z}/{x}/{y}.png",
      attribution: "© OpenStreetMap",
    });
  });

  it("ruta y atribucion configurables", () => {
    const env = parseMediaEnv({
      MAP_TILES_ORIGIN: "https://tiles.example.com",
      MAP_TILES_PATH: "/styles/v1/{z}/{x}/{y}@2x.png?key=pk",
      MAP_TILES_ATTRIBUTION: "© Proveedor",
    });
    expect(env.map).toEqual({
      tileUrl: "https://tiles.example.com/styles/v1/{z}/{x}/{y}@2x.png?key=pk",
      attribution: "© Proveedor",
    });
  });

  it.each([
    ["http (no https)", { MAP_TILES_ORIGIN: "http://tiles.example.com" }],
    ["con credenciales", { MAP_TILES_ORIGIN: "https://u:p@tiles.example.com" }],
    ["no es una URL", { MAP_TILES_ORIGIN: "tiles" }],
    [
      "ruta sin {z}/{x}/{y}",
      { MAP_TILES_ORIGIN: "https://t.example.com", MAP_TILES_PATH: "/tile.png" },
    ],
    [
      "ruta sin barra inicial",
      { MAP_TILES_ORIGIN: "https://t.example.com", MAP_TILES_PATH: "{z}/{x}/{y}" },
    ],
    [
      "ruta con marcado",
      { MAP_TILES_ORIGIN: "https://t.example.com", MAP_TILES_PATH: '/{z}/{x}/{y}.png"onload=x' },
    ],
  ])("%s: el mapa queda desactivado", (_name, source) => {
    expect(parseMediaEnv(source).map).toBeNull();
  });

  it("un cloud name invalido se ignora", () => {
    expect(parseMediaEnv({ CLOUDINARY_CLOUD_NAME: "a/b" }).cloudinaryCloudName).toBeUndefined();
  });
});
