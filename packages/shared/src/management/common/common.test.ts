import { describe, expect, it } from "vitest";
import {
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyHeadersSchema,
  IdempotencyKeyHeaderSchema,
  LocalDaySchema,
  isLocalDay,
  localDaysBetween,
} from "../../index.js";

describe("LocalDaySchema", () => {
  it("válido: fecha real, bisiesto y fin de mes", () => {
    expect(LocalDaySchema.safeParse("2026-04-08").success).toBe(true);
    expect(LocalDaySchema.safeParse("2028-02-29").success).toBe(true);
    expect(LocalDaySchema.safeParse("2026-12-31").success).toBe(true);
  });

  it("inválido: formato, mes 13, 31 de febrero, 29/02 de año no bisiesto, con hora y no texto", () => {
    const badFormat = LocalDaySchema.safeParse("08/04/2026");
    expect(badFormat.success).toBe(false);
    if (!badFormat.success) {
      expect(badFormat.error.issues[0]?.message).toBe("La fecha debe tener el formato AAAA-MM-DD");
    }
    const feb31 = LocalDaySchema.safeParse("2026-02-31");
    expect(feb31.success).toBe(false);
    if (!feb31.success)
      expect(feb31.error.issues[0]?.message).toBe("La fecha no existe en el calendario");
    expect(LocalDaySchema.safeParse("2026-13-01").success).toBe(false);
    expect(LocalDaySchema.safeParse("2027-02-29").success).toBe(false);
    expect(LocalDaySchema.safeParse("2026-04-08T10:00:00Z").success).toBe(false);
    expect(LocalDaySchema.safeParse(20260408).success).toBe(false);
    expect(isLocalDay("2026-04-08")).toBe(true);
    expect(isLocalDay("2026-04-31")).toBe(false);
  });

  it("localDaysBetween cuenta días de calendario, cruza meses y años bisiestos, y lanza con fechas inválidas", () => {
    expect(localDaysBetween("2026-04-08", "2026-04-08")).toBe(0);
    expect(localDaysBetween("2026-04-08", "2026-04-09")).toBe(1);
    expect(localDaysBetween("2026-04-09", "2026-04-08")).toBe(-1);
    expect(localDaysBetween("2028-02-28", "2028-03-01")).toBe(2);
    expect(localDaysBetween("2027-02-28", "2027-03-01")).toBe(1);
    expect(localDaysBetween("2025-12-31", "2026-01-01")).toBe(1);
    expect(() => localDaysBetween("2026-02-31", "2026-03-01")).toThrow(RangeError);
  });
});

describe("Idempotency-Key", () => {
  it("el nombre de la cabecera es el que ya definía el sitio", () => {
    expect(IDEMPOTENCY_KEY_HEADER).toBe("Idempotency-Key");
  });

  it("válido: de 8 a 100 caracteres ASCII visibles (UUID incluido)", () => {
    expect(IdempotencyKeyHeaderSchema.safeParse("12345678").success).toBe(true);
    expect(
      IdempotencyKeyHeaderSchema.safeParse("3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f").success,
    ).toBe(true);
    expect(IdempotencyKeyHeaderSchema.safeParse("a".repeat(100)).success).toBe(true);
    expect(IdempotencyHeadersSchema.safeParse({ "idempotency-key": "abcdefgh" }).success).toBe(
      true,
    );
  });

  it("inválido: 7 caracteres, 101, con espacio o acento, y la cabecera ausente", () => {
    const short = IdempotencyKeyHeaderSchema.safeParse("1234567");
    expect(short.success).toBe(false);
    if (!short.success) {
      expect(short.error.issues[0]?.message).toBe(
        "La clave de idempotencia debe tener al menos 8 caracteres",
      );
    }
    const long = IdempotencyKeyHeaderSchema.safeParse("a".repeat(101));
    expect(long.success).toBe(false);
    if (!long.success) {
      expect(long.error.issues[0]?.message).toBe(
        "La clave de idempotencia no puede superar los 100 caracteres",
      );
    }
    expect(IdempotencyKeyHeaderSchema.safeParse("clave con espacio").success).toBe(false);
    expect(IdempotencyKeyHeaderSchema.safeParse("clavé-con-acento").success).toBe(false);
    const missing = IdempotencyHeadersSchema.safeParse({});
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues[0]?.message).toBe("La cabecera Idempotency-Key es obligatoria");
    }
  });
});
