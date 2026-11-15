import { describe, expect, it } from "vitest";
import { SITE_HEADERS, canonicalString, computeSignature, createHmacSigner } from "./signer";

const TENANT = "3f1c9a52-8d7e-4b1a-9c2d-5e6f7a8b9c0d";
const KEY = "k".repeat(40);
const NONCE = "abcdefghijklmnop";

describe("computeSignature", () => {
  // Vectores calculados con `signSiteRequest` de apps/api (validateSiteSignature.protocol.ts): si la API cambia
  // el protocolo y el sitio no, esta prueba falla.
  it("coincide con el vector de la API (GET sin cuerpo)", () => {
    expect(
      computeSignature(KEY, {
        method: "GET",
        url: "/api/v1/public/site",
        timestamp: 1_700_000_000,
        nonce: NONCE,
        tenantId: TENANT,
        body: "",
      }),
    ).toBe("d854ad6026198fb3bce6e03ebef5106a1e1d38227d77c932adb8070ecef6eeb2");
  });

  it("coincide con el vector de la API (POST con cuerpo, query y tenant en mayusculas)", () => {
    expect(
      computeSignature(KEY, {
        method: "post",
        url: "/api/v1/public/leads?a=1",
        timestamp: 1_700_000_000,
        nonce: NONCE,
        tenantId: TENANT.toUpperCase(),
        body: '{"a":1}',
      }),
    ).toBe("5f93f5dbba959c2d4c1ec3d46777ddc77e7f5ed2c0ff7c6b6712e1b79e14a992");
  });

  it("cada campo firmado cambia la firma", () => {
    const base = {
      method: "GET",
      url: "/api/v1/public/site",
      timestamp: 1_700_000_000,
      nonce: NONCE,
      tenantId: TENANT,
      body: "",
    };
    const reference = computeSignature(KEY, base);
    const variants = [
      { ...base, method: "POST" },
      { ...base, url: "/api/v1/public/site?x=1" },
      { ...base, timestamp: base.timestamp + 1 },
      { ...base, nonce: "ponmlkjihgfedcba" },
      { ...base, tenantId: "00000000-0000-4000-8000-000000000000" },
      { ...base, body: "{}" },
    ];
    for (const variant of variants) expect(computeSignature(KEY, variant)).not.toBe(reference);
    expect(computeSignature("otra-clave-".repeat(4), base)).not.toBe(reference);
  });

  it("la cadena firmada tiene el formato del protocolo", () => {
    const text = canonicalString({
      method: "get",
      url: "/api/v1/x",
      timestamp: 5,
      nonce: NONCE,
      tenantId: TENANT.toUpperCase(),
      body: "",
    });
    expect(text.split("\n")).toEqual([
      "SP-HMAC-V1",
      "GET",
      "/api/v1/x",
      "5",
      NONCE,
      TENANT,
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    ]);
  });
});

describe("createHmacSigner", () => {
  const signer = createHmacSigner({
    tenantId: TENANT,
    siteApiKey: KEY,
    now: () => 1_700_000_000_999,
    nonce: () => NONCE,
  });

  it("devuelve los cuatro headers con timestamp en segundos y la firma esperada", () => {
    const headers = signer.sign({ method: "GET", url: "/api/v1/public/site", body: "" });
    // Sin IP ni user-agent del visitante solo viajan los cuatro headers de siempre.
    expect(Object.keys(headers).sort()).toEqual(
      [
        SITE_HEADERS.tenantId,
        SITE_HEADERS.timestamp,
        SITE_HEADERS.nonce,
        SITE_HEADERS.signature,
      ].sort(),
    );
    expect(headers[SITE_HEADERS.tenantId]).toBe(TENANT);
    expect(headers[SITE_HEADERS.timestamp]).toBe("1700000000");
    expect(headers[SITE_HEADERS.nonce]).toBe(NONCE);
    expect(headers[SITE_HEADERS.signature]).toBe(
      "d854ad6026198fb3bce6e03ebef5106a1e1d38227d77c932adb8070ecef6eeb2",
    );
  });

  it("con la IP y el user-agent del visitante viajan en headers y entran en la firma (vectores de la API)", () => {
    const UA = "Mozilla/5.0 (X11; Linux x86_64)";
    const request = { method: "POST", url: "/api/v1/public/leads", body: '{"a":1}' };
    // Vectores calculados con `signSiteRequest` de apps/api (validateSiteSignature.protocol.ts).
    const withIp = signer.sign({ ...request, clientIp: "203.0.113.7" });
    expect(withIp[SITE_HEADERS.clientIp]).toBe("203.0.113.7");
    expect(withIp[SITE_HEADERS.userAgent]).toBeUndefined();
    expect(withIp[SITE_HEADERS.signature]).toBe(
      "4e4fb2dcacc884e177b21a664166214fb98076f5c41cbb23c9f49b77a674e746",
    );
    const both = signer.sign({ ...request, clientIp: "203.0.113.7", userAgent: UA });
    expect(both[SITE_HEADERS.userAgent]).toBe(UA);
    expect(both[SITE_HEADERS.signature]).toBe(
      "4e196b4ecadbd4146269d30537a3a57589fad27c57fa4b6a6ff791459e3e7453",
    );
    const onlyUa = signer.sign({ ...request, userAgent: UA });
    expect(onlyUa[SITE_HEADERS.clientIp]).toBeUndefined();
    expect(onlyUa[SITE_HEADERS.signature]).toBe(
      "a0b47d26bd2667e74408aebb5353e2f731ba6e0dcfcb60e7c0c860e14d019133",
    );
    // La IP v6 se firma en minusculas (como la API); el header viaja tal cual.
    const v6 = signer.sign({ ...request, clientIp: "2001:DB8::1" });
    expect(v6[SITE_HEADERS.signature]).toBe(
      "dca4a844651f8f3305905786ce6191f7a47b136b38a96f589d99bdd3adb5166a",
    );
  });

  it("agregar, quitar o cambiar la IP o el user-agent cambia la firma", () => {
    const request = { method: "POST", url: "/api/v1/public/events", body: "{}" };
    const sig = (extra: { clientIp?: string; userAgent?: string }) =>
      signer.sign({ ...request, ...extra })[SITE_HEADERS.signature];
    const reference = sig({ clientIp: "203.0.113.7", userAgent: "UA" });
    expect(sig({ clientIp: "203.0.113.8", userAgent: "UA" })).not.toBe(reference);
    expect(sig({ clientIp: "203.0.113.7", userAgent: "otro" })).not.toBe(reference);
    expect(sig({ clientIp: "203.0.113.7" })).not.toBe(reference);
    expect(sig({ userAgent: "UA" })).not.toBe(reference);
    expect(sig({})).not.toBe(reference);
  });

  it("usa un nonce distinto en cada request (con el generador real)", () => {
    const real = createHmacSigner({ tenantId: TENANT, siteApiKey: KEY });
    const request = { method: "GET", url: "/api/v1/public/site", body: "" };
    const a = real.sign(request);
    const b = real.sign(request);
    expect(a[SITE_HEADERS.nonce]).not.toBe(b[SITE_HEADERS.nonce]);
    expect(a[SITE_HEADERS.nonce]).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(a[SITE_HEADERS.signature]).not.toBe(b[SITE_HEADERS.signature]);
  });

  it("no expone la clave: ni como propiedad ni en la serializacion ni en los headers", () => {
    const headers = signer.sign({ method: "GET", url: "/api/v1/public/site", body: "" });
    expect(JSON.stringify(signer)).not.toContain(KEY);
    expect(Object.keys(signer)).toEqual(["sign"]);
    expect(JSON.stringify(headers)).not.toContain(KEY);
  });

  it("rechaza una clave corta", () => {
    expect(() => createHmacSigner({ tenantId: TENANT, siteApiKey: "corta" })).toThrow(
      "SITE_API_KEY",
    );
  });
});
