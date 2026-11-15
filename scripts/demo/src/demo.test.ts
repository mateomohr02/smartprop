import { createServer } from "node:net";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DemoError, assertPortsFree, portsFor, resolveBase } from "./config.js";
import {
  decodeBase32,
  demoPassword,
  encodeBase32,
  encryptSecret,
  placeholderPng,
  totp,
} from "./crypto.js";
import { DEMO_PLAN_PRICES, DEMO_TENANTS, userEmail } from "./seed-db.js";
import { NORTE_SITE, SUR_SITE, demoSiteConfig } from "./sitecfg.js";
import { newState } from "./state.js";
import { apiEnv, siteEnv, workerEnv } from "./env.js";

describe("puertos de la demo", () => {
  it("salen de una base (por defecto 7100) y no pisan los del E2E (4100) ni los de desarrollo", () => {
    expect(resolveBase({})).toBe(7100);
    const p = portsFor(7100);
    expect(p).toMatchObject({
      api: 7100,
      siteNorte: 7101,
      siteSur: 7102,
      smartprop: 7103,
      postgres: 7110,
    });
    expect(new Set(Object.values(p)).size).toBe(Object.values(p).length);
    expect(resolveBase({ DEMO_PORT_BASE: "9000" })).toBe(9000);
  });

  it("una base invalida falla con un mensaje que nombra la variable", () => {
    expect(() => resolveBase({ DEMO_PORT_BASE: "abc" })).toThrow(/DEMO_PORT_BASE/);
    expect(() => resolveBase({ DEMO_PORT_BASE: "80" })).toThrow(DemoError);
  });

  it("un puerto ocupado se detecta y el error dice cual y que variable cambiar", async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      await expect(assertPortsFree(port, ["api"])).rejects.toThrow(
        new RegExp(`${String(port)} \\(api\\)[\\s\\S]*DEMO_PORT_BASE`),
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("criptografia y 2FA de la demo", () => {
  it("TOTP cumple el vector de RFC 6238 (SHA-1, T=59 -> 94287082, 8 digitos)", () => {
    const secret = encodeBase32(Buffer.from("12345678901234567890"));
    expect(totp(secret, 59_000, 8)).toBe("94287082");
    expect(totp(secret, 59_000)).toBe("287082");
    expect(decodeBase32(secret).toString()).toBe("12345678901234567890");
  });

  it("el cifrado usa el formato de la API (v1.iv.texto.etiqueta) y es distinto cada vez", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    const a = encryptSecret(key, "valor", "id");
    expect(a).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(encryptSecret(key, "valor", "id")).not.toBe(a);
  });

  it("las contrasenas de la demo son ficticias, distintas en cada instalacion y caben en 72 bytes", () => {
    const a = demoPassword();
    expect(a).toMatch(/^Demo-/);
    expect(a).not.toBe(demoPassword());
    expect(Buffer.byteLength(a)).toBeLessThanOrEqual(72);
  });

  it("la foto de placeholder es un PNG valido del tamano pedido", () => {
    const png = placeholderPng([10, 60, 90], 20, 10);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(20);
    expect(png.readUInt32BE(20)).toBe(10);
    const idat = png.indexOf("IDAT");
    const length = png.readUInt32BE(idat - 4);
    expect(inflateSync(png.subarray(idat + 4, idat + 4 + length)).length).toBe(10 * (1 + 20 * 3));
  });
});

describe("datos de la demo", () => {
  it("los sitios cumplen TenantSiteSchema y son distintos entre si", () => {
    const norte = demoSiteConfig(NORTE_SITE);
    const sur = demoSiteConfig(SUR_SITE);
    expect(norte.brand.name).not.toBe(sur.brand.name);
    expect(norte.theme.colors.primary).not.toBe(sur.theme.colors.primary);
  });

  it("dos inmobiliarias: una al dia (Premium) y una que pasa a mora (Base); usuarios @example.com", () => {
    expect(DEMO_TENANTS.map((t) => [t.slug, t.plan])).toEqual([
      ["demo-norte", "premium"],
      ["demo-sur", "base"],
    ]);
    for (const t of DEMO_TENANTS) {
      for (const role of ["owner", "admin", "agent"] as const)
        expect(userEmail(t.slug, role)).toMatch(/@demo-(norte|sur)\.example\.com$/);
    }
  });

  it("el estado nuevo trae secretos aleatorios y distintos entre si (la API lo exige)", () => {
    const a = newState(7100);
    const b = newState(7100);
    const values = Object.values(a.secrets);
    expect(new Set(values).size).toBe(values.length);
    expect(a.secrets.jwt).not.toBe(b.secrets.jwt);
    expect(a.tenants.norte.id).not.toBe(a.tenants.sur.id);
  });

  it("el entorno de los procesos apunta a los fakes locales: ninguna URL real", () => {
    const state = newState(7100);
    const all = JSON.stringify([apiEnv(state), workerEnv(state), siteEnv(state, "norte")]);
    expect(all).not.toMatch(
      /api\.cloudinary\.com|api\.resend\.com|api\.vercel\.com|mercadopago\.com/,
    );
    expect(workerEnv(state).RESEND_API_BASE_URL).toContain("127.0.0.1");
    expect(apiEnv(state).CLOUDINARY_API_BASE_URL).toContain("127.0.0.1");
  });

  it("Mercado Pago de la demo tiene su puerto y la API apunta a el (no a la API real)", () => {
    const state = newState(7100);
    expect(portsFor(7100).mp).toBe(7105);
    expect(apiEnv(state).MP_API_BASE_URL).toBe("http://127.0.0.1:7105");
    expect(apiEnv(state).MP_WEBHOOK_SECRET).toBe(state.secrets.mpWebhook);
    expect(state.secrets.mpWebhook.length).toBeGreaterThanOrEqual(16);
  });

  it("los precios de la demo son de PRUEBA (enteros en centavos, repetidos)", () => {
    expect(DEMO_PLAN_PRICES).toEqual({ base: 111_100, premium: 222_200 });
    for (const price of Object.values(DEMO_PLAN_PRICES)) expect(Number.isInteger(price)).toBe(true);
  });
});
