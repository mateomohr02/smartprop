import { describe, expect, it } from "vitest";
import { parsePublicEnv, parseServerEnv } from "./env";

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
