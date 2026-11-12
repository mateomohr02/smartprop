import { describe, expect, it } from "vitest";
import { buildClientIpHeaders, resolveClientIp, signClientIp } from "./client-ip";

// El secreto se arma en runtime (gitleaks marca los literales con forma de secreto).
const secret = "k".repeat(32);

function headers(values: Record<string, string>) {
  const map = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

describe("signClientIp", () => {
  // Vectores calculados aparte con HMAC-SHA256 de Python: hex(HMAC(secreto, ip + "\n" + ts)).
  it("coincide con los vectores fijos (IPv4 e IPv6)", () => {
    expect(signClientIp(secret, "203.0.113.7", 1700000000)).toBe(
      "5af59ea58bb5d03f1650db1546fc2e6d7d3fc1bea26802472f41ffedb3abaaff",
    );
    expect(signClientIp(secret, "2001:db8::1", 1700000123)).toBe(
      "cf5d4b32c1a7c85d9bc561f11be3888f1fa25397458715ef523ecc7f28f5fc69",
    );
  });

  it("cambia si cambia la IP, el instante o el secreto", () => {
    const base = signClientIp(secret, "203.0.113.7", 1700000000);
    expect(signClientIp(secret, "203.0.113.8", 1700000000)).not.toBe(base);
    expect(signClientIp(secret, "203.0.113.7", 1700000001)).not.toBe(base);
    expect(signClientIp("j".repeat(32), "203.0.113.7", 1700000000)).not.toBe(base);
  });
});

describe("resolveClientIp", () => {
  it("prefiere la cabecera del borde de Vercel", () => {
    expect(
      resolveClientIp(
        headers({
          "x-vercel-forwarded-for": "203.0.113.7",
          "x-real-ip": "198.51.100.1",
          "x-forwarded-for": "192.0.2.9",
        }),
      ),
    ).toBe("203.0.113.7");
  });

  it("cae a x-real-ip y luego al primer valor valido de x-forwarded-for", () => {
    expect(resolveClientIp(headers({ "x-real-ip": "198.51.100.1" }))).toBe("198.51.100.1");
    expect(resolveClientIp(headers({ "x-forwarded-for": "basura, 192.0.2.9, 10.0.0.1" }))).toBe(
      "192.0.2.9",
    );
  });

  it("ignora valores que no son una IP", () => {
    expect(resolveClientIp(headers({ "x-forwarded-for": "evil.example, 1.2.3" }))).toBeNull();
    expect(resolveClientIp(headers({ "x-real-ip": "1.1.1.1\r\nX-Evil: 1" }))).toBeNull();
    expect(resolveClientIp(headers({}))).toBeNull();
  });
});

describe("resolveClientIp en Vercel (process.env.VERCEL definido)", () => {
  const onVercel = { VERCEL: "1" };

  it("usa SOLO x-vercel-forwarded-for", () => {
    expect(
      resolveClientIp(
        headers({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "192.0.2.9" }),
        onVercel,
      ),
    ).toBe("203.0.113.7");
  });

  it("sin x-vercel-forwarded-for NO cae a x-forwarded-for ni a x-real-ip (los controla el cliente)", () => {
    expect(resolveClientIp(headers({ "x-forwarded-for": "192.0.2.9" }), onVercel)).toBeNull();
    expect(resolveClientIp(headers({ "x-real-ip": "198.51.100.1" }), onVercel)).toBeNull();
    expect(
      buildClientIpHeaders(
        headers({ "x-forwarded-for": "192.0.2.9" }),
        secret,
        1700000000000,
        onVercel,
      ),
    ).toEqual({});
  });

  it("fuera de Vercel conserva el orden de desarrollo", () => {
    expect(resolveClientIp(headers({ "x-forwarded-for": "192.0.2.9" }), {})).toBe("192.0.2.9");
    expect(resolveClientIp(headers({ "x-forwarded-for": "192.0.2.9" }), { VERCEL: "" })).toBe(
      "192.0.2.9",
    );
  });
});

describe("buildClientIpHeaders", () => {
  it("manda IP, instante en segundos y firma", () => {
    const result = buildClientIpHeaders(
      headers({ "x-vercel-forwarded-for": "203.0.113.7" }),
      secret,
      1700000000999,
    );
    expect(result).toEqual({
      "X-SP-Client-Ip": "203.0.113.7",
      "X-SP-Client-Ts": "1700000000",
      "X-SP-Client-Sig": "5af59ea58bb5d03f1650db1546fc2e6d7d3fc1bea26802472f41ffedb3abaaff",
    });
  });

  it("sin IP valida no manda nada (la API usa la IP del socket)", () => {
    expect(buildClientIpHeaders(headers({}), secret, 1700000000000)).toEqual({});
  });
});
