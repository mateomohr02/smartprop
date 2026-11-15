import { describe, expect, it } from "vitest";
import {
  CF_SECRET_HEADER,
  resolveClientIp,
  resolveGeo,
  resolveUserAgent,
  type VisitorConfig,
} from "./request-info";

const SECRET = "s".repeat(40);
const PLATFORM: VisitorConfig = {
  clientIpHeader: "x-vercel-forwarded-for",
  cfOriginSecret: undefined,
};
const WITH_CF: VisitorConfig = { ...PLATFORM, cfOriginSecret: SECRET };
const h = (init: Record<string, string>) => new Headers(init);

describe("resolveClientIp: la IP sale de la cabecera que fija la plataforma", () => {
  it("toma x-vercel-forwarded-for", () => {
    expect(resolveClientIp(h({ "x-vercel-forwarded-for": "203.0.113.7" }), PLATFORM)).toBe(
      "203.0.113.7",
    );
  });

  it("acepta IPv6 y la devuelve en minusculas", () => {
    expect(resolveClientIp(h({ "x-vercel-forwarded-for": "2001:DB8::1" }), PLATFORM)).toBe(
      "2001:db8::1",
    );
  });

  it("NUNCA usa x-forwarded-for, aunque sea lo unico que llega (el visitante puede escribirlo)", () => {
    expect(resolveClientIp(h({ "x-forwarded-for": "198.51.100.9" }), PLATFORM)).toBeNull();
  });

  it("si la plataforma fija la IP, un x-forwarded-for falsificado no la cambia", () => {
    const headers = h({ "x-vercel-forwarded-for": "203.0.113.7", "x-forwarded-for": "6.6.6.6" });
    expect(resolveClientIp(headers, PLATFORM)).toBe("203.0.113.7");
  });

  it("la cabecera configurable x-real-ip se lee solo si se eligio", () => {
    const headers = h({ "x-real-ip": "203.0.113.8" });
    expect(resolveClientIp(headers, PLATFORM)).toBeNull();
    expect(resolveClientIp(headers, { ...PLATFORM, clientIpHeader: "x-real-ip" })).toBe(
      "203.0.113.8",
    );
  });

  it("rechaza valores que no son una IP", () => {
    for (const bad of ["", "no-es-ip", "1.2.3", "999.1.1.1", "1.1.1.1:80", "a".repeat(60)]) {
      expect(resolveClientIp(h({ "x-vercel-forwarded-for": bad }), PLATFORM), bad).toBeNull();
    }
  });

  it("una lista con coma es invalida (falla cerrado): no se elige ningun valor", () => {
    for (const list of ["203.0.113.7, 10.0.0.1", "6.6.6.6,203.0.113.7", "203.0.113.7,"]) {
      expect(resolveClientIp(h({ "x-vercel-forwarded-for": list }), PLATFORM), list).toBeNull();
      expect(
        resolveClientIp(h({ "x-real-ip": list }), { ...PLATFORM, clientIpHeader: "x-real-ip" }),
        list,
      ).toBeNull();
    }
  });

  it("cf-connecting-ip con una lista tambien es invalida y cae a la cabecera de la plataforma", () => {
    const headers = h({
      "cf-connecting-ip": "6.6.6.6, 7.7.7.7",
      [CF_SECRET_HEADER]: SECRET,
      "x-vercel-forwarded-for": "203.0.113.7",
    });
    expect(resolveClientIp(headers, WITH_CF)).toBe("203.0.113.7");
  });
});

describe("resolveClientIp: cf-connecting-ip solo con el secreto de origen de Cloudflare", () => {
  it("sin secreto configurado, cf-connecting-ip se ignora", () => {
    const headers = h({
      "cf-connecting-ip": "198.51.100.1",
      "x-vercel-forwarded-for": "203.0.113.7",
    });
    expect(resolveClientIp(headers, PLATFORM)).toBe("203.0.113.7");
  });

  it("con el secreto correcto se usa cf-connecting-ip", () => {
    const headers = h({
      "cf-connecting-ip": "198.51.100.1",
      [CF_SECRET_HEADER]: SECRET,
      "x-vercel-forwarded-for": "203.0.113.7",
    });
    expect(resolveClientIp(headers, WITH_CF)).toBe("198.51.100.1");
  });

  it("con un secreto incorrecto o ausente cae a la cabecera de la plataforma (no se puede falsificar)", () => {
    const wrong = h({
      "cf-connecting-ip": "6.6.6.6",
      [CF_SECRET_HEADER]: "x".repeat(40),
      "x-vercel-forwarded-for": "203.0.113.7",
    });
    expect(resolveClientIp(wrong, WITH_CF)).toBe("203.0.113.7");
    const missing = h({ "cf-connecting-ip": "6.6.6.6", "x-vercel-forwarded-for": "203.0.113.7" });
    expect(resolveClientIp(missing, WITH_CF)).toBe("203.0.113.7");
  });

  it("un secreto de otro largo no rompe la comparacion", () => {
    const headers = h({ "cf-connecting-ip": "6.6.6.6", [CF_SECRET_HEADER]: "corto" });
    expect(resolveClientIp(headers, WITH_CF)).toBeNull();
  });
});

describe("resolveUserAgent", () => {
  it("devuelve el user-agent recortado", () => {
    expect(resolveUserAgent(h({ "user-agent": "  Mozilla/5.0 (X11; Linux) " }))).toBe(
      "Mozilla/5.0 (X11; Linux)",
    );
  });

  it("reemplaza lo que no es ASCII imprimible (la firma y la cabecera tienen que coincidir)", () => {
    const ua = new Headers();
    ua.set("user-agent", "Navegador é");
    expect(resolveUserAgent(ua)).toBe("Navegador ?");
  });

  it("acota el largo a 512 y trata el vacio como ausente", () => {
    expect(resolveUserAgent(h({ "user-agent": "a".repeat(900) }))).toHaveLength(512);
    expect(resolveUserAgent(h({}))).toBeNull();
    expect(resolveUserAgent(h({ "user-agent": "   " }))).toBeNull();
  });
});

describe("resolveGeo", () => {
  it("toma pais y region de Vercel en mayusculas", () => {
    expect(
      resolveGeo(h({ "x-vercel-ip-country": "ar", "x-vercel-ip-country-region": "x" })),
    ).toEqual({ country: "AR", region: "X" });
  });

  it("omite lo que no cumple el formato del contrato", () => {
    expect(
      resolveGeo(h({ "x-vercel-ip-country": "ARG", "x-vercel-ip-country-region": "TOOLONG" })),
    ).toEqual({});
    expect(resolveGeo(h({}))).toEqual({});
  });
});
