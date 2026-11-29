import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  IMPORT_CREATED_ENTITY_TYPES,
  IMPORT_FAILURE_CODES,
  IMPORT_FORMATS,
  IMPORT_ROW_ERROR_CODES,
  IMPORT_ROW_STATUSES,
  IMPORT_SHEETS,
  IMPORT_STATUSES,
  IMPORT_WARNING_CODES,
  ImportFormatSchema,
  ImportRowErrorCodeSchema,
  ImportRowStatusSchema,
  ImportSheetSchema,
  ImportStatusSchema,
  OUTBOX_JOB_TYPES,
} from "../../index.js";

describe("enums de la importación (GM6-01, modelo-datos §8.4)", () => {
  it("los valores son los del diccionario de datos", () => {
    expect([...IMPORT_SHEETS]).toEqual([
      "people",
      "properties",
      "contracts",
      "opening_lessee",
      "opening_owner",
      "opening_deposit",
      "opening_cash",
    ]);
    expect([...IMPORT_FORMATS]).toEqual(["csv", "xlsx"]);
    expect([...IMPORT_STATUSES]).toEqual([
      "validated",
      "confirmed",
      "running",
      "completed",
      "failed",
      "cancelled",
      "expired",
    ]);
    expect([...IMPORT_ROW_STATUSES]).toEqual(["valid", "error", "skipped", "applied"]);
  });

  it("los schemas aceptan sus valores y rechazan otros", () => {
    expect(ImportSheetSchema.safeParse("people").success).toBe(true);
    expect(ImportSheetSchema.safeParse("hoja1").success).toBe(false);
    expect(ImportFormatSchema.safeParse("xlsx").success).toBe(true);
    expect(ImportFormatSchema.safeParse("pdf").success).toBe(false);
    expect(ImportStatusSchema.safeParse("expired").success).toBe(true);
    expect(ImportStatusSchema.safeParse("pending").success).toBe(false);
    expect(ImportRowStatusSchema.safeParse("applied").success).toBe(true);
    expect(ImportRowStatusSchema.safeParse("done").success).toBe(false);
    expect(ImportRowErrorCodeSchema.safeParse("DUPLICATE_IN_FILE").success).toBe(true);
    expect(ImportRowErrorCodeSchema.safeParse("MALO").success).toBe(false);
  });

  it("los códigos de error de fila que nombra el diseño existen, sin repetidos", () => {
    for (const code of ["DUPLICATE_IN_FILE", "ALREADY_EXISTS", "REFERENCE_NOT_FOUND"]) {
      expect(IMPORT_ROW_ERROR_CODES).toContain(code);
    }
    for (const list of [
      IMPORT_ROW_ERROR_CODES,
      IMPORT_FAILURE_CODES,
      IMPORT_WARNING_CODES,
      IMPORT_CREATED_ENTITY_TYPES,
    ]) {
      expect(new Set(list).size).toBe(list.length);
    }
  });
});

describe("expand de ERROR_CODES y OUTBOX_JOB_TYPES en GM6 (D47)", () => {
  const codes = [
    "IMPORT_FILE_TOO_LARGE",
    "IMPORT_FILE_INVALID",
    "IMPORT_DUPLICATE_FILE",
    "IMPORT_HAS_ERRORS",
    "IMPORT_EXPIRED",
  ];

  it("agrega los cinco códigos de importación una sola vez y deja INTERNAL_ERROR al final", () => {
    for (const code of codes) {
      expect(ERROR_CODES).toContain(code);
      expect(ERROR_CODES.filter((c) => c === code)).toHaveLength(1);
    }
    expect(ERROR_CODES[ERROR_CODES.length - 1]).toBe("INTERNAL_ERROR");
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });

  it("management_import es un tipo de job del outbox y no quita ninguno existente", () => {
    expect(OUTBOX_JOB_TYPES).toContain("management_import");
    for (const type of ["email", "revalidate", "admin_alert", "export"]) {
      expect(OUTBOX_JOB_TYPES).toContain(type);
    }
  });
});
