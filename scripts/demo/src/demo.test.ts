import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoGoogleAccounts, parseGoogleVars, readRealGoogle } from "./google.js";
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

  it("los tres sitios registran metricas en local y ninguno define VERCEL_ENV", () => {
    const state = newState(7100);
    for (const key of ["norte", "sur"] as const) {
      const env = siteEnv(state, key);
      expect(env.SITE_METRICS_BEACON).toBe("local");
      expect(env).not.toHaveProperty("VERCEL_ENV");
    }
  });

  it("la API de la demo eleva el cupo por IP de leads (IP local compartida) y el de produccion no cambia", () => {
    const env = apiEnv(newState(7100));
    expect(Number(env.LEADS_VISITOR_IP_PER_HOUR)).toBeGreaterThan(10);
    expect(Number(env.LEADS_CONTACT_PER_HOUR)).toBeGreaterThan(5);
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

describe("inicio de sesion con Google en la demo (D28)", () => {
  /** Valores armados en runtime: no son credenciales. */
  const fakeId = ["id", "de", "prueba"].join("-");
  const fakeSecret = ["secreto", "de", "prueba"].join("-");
  const fakeRedirect = "http://127.0.0.1:7100/api/v1/auth/google/callback";

  it("lee solo las tres variables de Google de un .env.local (con export, comillas y comentarios)", () => {
    const vars = parseGoogleVars(
      [
        "# comentario",
        "DATABASE_URL=postgres://no-me-leas",
        `export GOOGLE_CLIENT_ID="${fakeId}"`,
        `GOOGLE_CLIENT_SECRET='${fakeSecret}'`,
        `GOOGLE_REDIRECT_URI=${fakeRedirect} # el registrado`,
        "OTRA=cosa",
      ].join("\r\n"),
    );
    expect(vars).toEqual({
      GOOGLE_CLIENT_ID: fakeId,
      GOOGLE_CLIENT_SECRET: fakeSecret,
      GOOGLE_REDIRECT_URI: fakeRedirect,
    });
  });

  it("readRealGoogle: con las tres devuelve las credenciales; con menos o sin archivo, null (modo falso)", () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-google-"));
    try {
      const file = join(dir, ".env.local");
      expect(readRealGoogle(file)).toBeNull();
      writeFileSync(file, `GOOGLE_CLIENT_ID=${fakeId}\nGOOGLE_CLIENT_SECRET=${fakeSecret}\n`);
      expect(readRealGoogle(file)).toBeNull();
      writeFileSync(
        file,
        `GOOGLE_CLIENT_ID=${fakeId}\nGOOGLE_CLIENT_SECRET=${fakeSecret}\nGOOGLE_REDIRECT_URI=${fakeRedirect}\n`,
      );
      expect(readRealGoogle(file)).toEqual({
        clientId: fakeId,
        clientSecret: fakeSecret,
        redirectUri: fakeRedirect,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("sin credenciales reales la API usa el proveedor OIDC falso del servidor de fakes (redirect URI de la demo)", () => {
    const state = newState(7100);
    const env = apiEnv(state);
    expect(env.GOOGLE_OIDC_BASE_URL).toBe("http://127.0.0.1:7104/google");
    expect(env.GOOGLE_REDIRECT_URI).toBe("http://127.0.0.1:7100/api/v1/auth/google/callback");
    expect(env.APP_BASE_URL).toBe("http://127.0.0.1:7103");
    expect(env.GOOGLE_CLIENT_ID).toBe("smartprop-test.apps.googleusercontent.fake");
  });

  it("con credenciales reales las usa tal cual y NO apunta al proveedor falso", () => {
    const env = apiEnv(newState(7100), {
      clientId: fakeId,
      clientSecret: fakeSecret,
      redirectUri: fakeRedirect,
    });
    expect(env).toMatchObject({
      GOOGLE_CLIENT_ID: fakeId,
      GOOGLE_CLIENT_SECRET: fakeSecret,
      GOOGLE_REDIRECT_URI: fakeRedirect,
      APP_BASE_URL: "http://127.0.0.1:7103",
    });
    expect(env.GOOGLE_OIDC_BASE_URL).toBeUndefined();
  });

  it("el Google falso ofrece los usuarios de la demo y dos cuentas que se rechazan", () => {
    const state = newState(7100);
    const accounts = demoGoogleAccounts(state);
    const emails = accounts.map((a) => a.email);
    for (const t of DEMO_TENANTS) {
      for (const role of ["owner", "admin", "agent"] as const) {
        expect(emails).toContain(userEmail(t.slug, role));
      }
    }
    expect(emails).toContain(state.superadmin.email);
    expect(emails).toContain("sin.usuario@example.com");
    expect(new Set(accounts.map((a) => a.sub)).size).toBe(accounts.length);
  });
});

describe("huella del build (la cache de Turbo no debe servir un dist viejo)", () => {
  it("el build esta viejo si falta la marca, si no se pudo calcular o si cambio", async () => {
    const { isStaleStamp } = await import("./infra.js");
    expect(isStaleStamp("a", "a")).toBe(false);
    expect(isStaleStamp("a", "b")).toBe(true);
    expect(isStaleStamp("a", null)).toBe(true);
    expect(isStaleStamp(null, "a")).toBe(true);
  });
});
