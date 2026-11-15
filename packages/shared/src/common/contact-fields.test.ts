import { describe, expect, it } from "vitest";
import { firstIssue } from "../collect-keys.fixtures.js";
import {
  PhoneE164Schema,
  RawPhoneSchema,
  ReferrerHostSchema,
  TrafficSignalsSchema,
  UtmParamsSchema,
  blankToUndefined,
  compactPhone,
  multilineText,
  paginationShape,
} from "./index.js";
import { z } from "zod";

describe("PhoneE164Schema", () => {
  it("acepta E.164 de 8 a 15 dígitos", () => {
    for (const p of ["+5493434123456", "+12025550123", "+55119999"]) {
      expect(PhoneE164Schema.safeParse(p).success).toBe(true);
    }
  });

  it("rechaza sin +, con espacios, con cero inicial en el país o fuera de largo", () => {
    for (const p of [
      "5493434123456",
      "+54 9 343 4123456",
      "+0123456789",
      "+1234567",
      "+1234567890123456",
    ]) {
      const r = PhoneE164Schema.safeParse(p);
      expect(r.success, p).toBe(false);
    }
  });
});

describe("RawPhoneSchema", () => {
  it("acepta formatos habituales y devuelve el texto compactado", () => {
    expect(RawPhoneSchema.parse("+54 9 343 412-3456")).toBe("+5493434123456");
    expect(RawPhoneSchema.parse("(0343) 15 412 3456")).toBe("0343154123456");
    expect(RawPhoneSchema.parse("  343.412.3456 ")).toBe("3434123456");
  });

  it("rechaza letras, símbolos, pocos y demasiados dígitos", () => {
    for (const p of [
      "abc",
      "343 4123 ext 5",
      "12345",
      "1".repeat(16),
      "+54-343-#412",
      "1".repeat(31),
    ]) {
      const r = RawPhoneSchema.safeParse(p);
      expect(r.success, p).toBe(false);
      if (!r.success && p === "abc") {
        expect(firstIssue(r)?.message).toBe("Ingresá un teléfono válido");
      }
    }
  });

  it("compactPhone conserva solo el + inicial", () => {
    expect(compactPhone("+54 (343) 4-12.34")).toBe("+5434341234");
    expect(compactPhone("0343 4123456")).toBe("03434123456");
  });
});

describe("texto libre", () => {
  it("blankToUndefined convierte vacío y espacios; deja pasar el resto", () => {
    expect(blankToUndefined("")).toBeUndefined();
    expect(blankToUndefined("   ")).toBeUndefined();
    expect(blankToUndefined("hola")).toBe("hola");
    expect(blankToUndefined(0)).toBe(0);
  });

  it("multilineText acepta saltos de línea; rechaza vacío, largo y control", () => {
    const schema = multilineText("El mensaje", 10);
    expect(schema.parse(" hola\nmundo ")).toBe("hola\nmundo");
    expect(firstIssue(schema.safeParse("   "))?.message).toBe("El mensaje es obligatorio");
    expect(firstIssue(schema.safeParse("a".repeat(11)))?.message).toBe(
      "El mensaje no puede superar los 10 caracteres",
    );
    expect(firstIssue(schema.safeParse("a\u0000b"))?.message).toBe(
      "El mensaje contiene caracteres no permitidos",
    );
    expect(firstIssue(schema.safeParse("a\u0085b"))?.message).toBe(
      "El mensaje contiene caracteres no permitidos",
    );
  });
});

describe("paginationShape", () => {
  const schema = z.object(paginationShape);
  it("aplica los valores por defecto y coacciona texto", () => {
    expect(schema.parse({})).toEqual({ page: 1, pageSize: 20, order: "desc" });
    expect(schema.parse({ page: "3", pageSize: "50" })).toEqual({
      page: 3,
      pageSize: 50,
      order: "desc",
    });
  });
  it("rechaza página 0, tamaño sobre el máximo y orden desconocido", () => {
    expect(schema.safeParse({ page: 0 }).success).toBe(false);
    expect(schema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(schema.safeParse({ order: "up" }).success).toBe(false);
  });
});

describe("señales de tráfico (UTM, click id, referrer)", () => {
  it("acepta UTM, click id y solo el host del referrer (en minúsculas)", () => {
    const r = TrafficSignalsSchema.safeParse({
      utm: { source: "instagram", medium: "social", content: "bio" },
      clickId: "gclid",
      referrerHost: "L.Instagram.com",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.referrerHost).toBe("l.instagram.com");
  });

  it("rechaza un referrer con esquema, ruta o query: no se aceptan URLs completas", () => {
    for (const host of [
      "https://google.com/search?q=casa",
      "google.com/search",
      "google.com:8080",
      "google com",
      "",
    ]) {
      expect(ReferrerHostSchema.safeParse(host).success, host).toBe(false);
    }
  });

  it("rechaza el valor de un click id (solo viaja el tipo) y claves que no son señales", () => {
    expect(TrafficSignalsSchema.safeParse({ clickId: "gclid=Cj0KCQ" }).success).toBe(false);
    for (const extra of [
      { cookie: "a=1" },
      { ip: "10.0.0.1" },
      { email: "a@b.com" },
      { gclid: "x" },
    ]) {
      expect(TrafficSignalsSchema.safeParse(extra).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("UTM: acepta el conjunto permitido y rechaza claves desconocidas", () => {
    expect(UtmParamsSchema.safeParse({ campaign: "x".repeat(100) }).success).toBe(true);
    const ok = UtmParamsSchema.parse({ source: "News_letter-1.2~x y", campaign: " promo " });
    expect(ok).toEqual({ source: "News_letter-1.2~x y", campaign: "promo" });
    expect(UtmParamsSchema.safeParse({ id: "x" }).success).toBe(false);
  });

  it("UTM: un valor inválido se ignora sin invalidar el resto (como la API)", () => {
    for (const bad of ["", "   ", "x".repeat(101), "a\nb", "a<b>", "ñandú", "a/b", "a%20b", 5]) {
      const r = UtmParamsSchema.safeParse({ source: bad, medium: "email" });
      expect(r.success, String(bad)).toBe(true);
      expect(r.data?.source, String(bad)).toBeUndefined();
      expect(r.data?.medium).toBe("email");
    }
    const t = TrafficSignalsSchema.safeParse({
      utm: { campaign: "bad!", source: "g" },
      clickId: "gclid",
    });
    expect(t.success).toBe(true);
    expect(t.data).toMatchObject({ utm: { source: "g" }, clickId: "gclid" });
  });
});
