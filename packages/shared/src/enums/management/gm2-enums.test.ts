import { describe, expect, it } from "vitest";
import {
  CONTRACT_LINE_KINDS,
  ContractLineKindSchema,
  DEPOSIT_STATUSES,
  DOCUMENT_KINDS,
  DOCUMENT_MIME_TYPES,
  DOCUMENT_OWNER_TYPES,
  DOCUMENT_STATUSES,
  DepositStatusSchema,
  DocumentKindSchema,
  DocumentMimeTypeSchema,
  DocumentOwnerTypeSchema,
  DocumentStatusSchema,
  ERROR_CODES,
  ErrorCodeSchema,
  FEE_BASES,
  FeeBaseSchema,
  LATE_FEE_DESTINATIONS,
  LEASE_INDEX_TYPES,
  LEASE_REGIMES,
  LEASE_STATUSES,
  LateFeeDestinationSchema,
  LeaseIndexTypeSchema,
  LeaseRegimeSchema,
  LeaseStatusSchema,
  PERSON_DOCUMENT_TYPES,
  PERSON_KINDS,
  PERSON_ROLES,
  PersonDocumentTypeSchema,
  PersonKindSchema,
  PersonRoleSchema,
  TERMINATION_REASONS,
  TerminationReasonSchema,
} from "../../index.js";

/** Cada enum: los valores exactos de modelo-datos §8.4, uno válido y uno inválido con su mensaje. */
const CASES = [
  [
    "PERSON_KINDS",
    PERSON_KINDS,
    ["natural", "legal"],
    PersonKindSchema,
    "La clase de persona no es válida",
  ],
  [
    "PERSON_ROLES",
    PERSON_ROLES,
    ["owner", "lessee", "guarantor", "supplier"],
    PersonRoleSchema,
    "El rol de la persona no es válido",
  ],
  [
    "PERSON_DOCUMENT_TYPES",
    PERSON_DOCUMENT_TYPES,
    ["dni", "cuit", "cuil", "passport", "other"],
    PersonDocumentTypeSchema,
    "El tipo de documento no es válido",
  ],
  [
    "LEASE_STATUSES",
    LEASE_STATUSES,
    ["draft", "active", "ended", "terminated"],
    LeaseStatusSchema,
    "El estado del contrato no es válido",
  ],
  [
    "LEASE_REGIMES",
    LEASE_REGIMES,
    ["law27551", "law27737", "dnu70_2023"],
    LeaseRegimeSchema,
    "El régimen del contrato no es válido",
  ],
  [
    "LEASE_INDEX_TYPES",
    LEASE_INDEX_TYPES,
    ["icl", "ipc", "none"],
    LeaseIndexTypeSchema,
    "El índice de ajuste del contrato no es válido",
  ],
  [
    "LATE_FEE_DESTINATIONS",
    LATE_FEE_DESTINATIONS,
    ["owner", "agency"],
    LateFeeDestinationSchema,
    "El destino de los punitorios no es válido",
  ],
  [
    "FEE_BASES",
    FEE_BASES,
    ["rent", "owner_collected"],
    FeeBaseSchema,
    "La base de los honorarios no es válida",
  ],
  [
    "DEPOSIT_STATUSES",
    DEPOSIT_STATUSES,
    ["none", "pending", "held", "returned"],
    DepositStatusSchema,
    "El estado del depósito no es válido",
  ],
  [
    "TERMINATION_REASONS",
    TERMINATION_REASONS,
    ["mutual_agreement", "lessee_request", "lessor_request", "breach", "other"],
    TerminationReasonSchema,
    "El motivo de rescisión no es válido",
  ],
  [
    "CONTRACT_LINE_KINDS",
    CONTRACT_LINE_KINDS,
    ["expenses", "utilities", "charge", "discount"],
    ContractLineKindSchema,
    "El tipo de cargo no es válido",
  ],
  [
    "DOCUMENT_KINDS",
    DOCUMENT_KINDS,
    ["contract", "identity", "receipt", "settlement", "invoice", "other"],
    DocumentKindSchema,
    "La clase de documento no es válida",
  ],
  [
    "DOCUMENT_OWNER_TYPES",
    DOCUMENT_OWNER_TYPES,
    ["lease_contract", "person", "property", "expense", "owner_settlement", "receipt"],
    DocumentOwnerTypeSchema,
    "El objeto del documento no es válido",
  ],
  [
    "DOCUMENT_STATUSES",
    DOCUMENT_STATUSES,
    ["pending", "available", "deleted"],
    DocumentStatusSchema,
    "El estado del documento no es válido",
  ],
  [
    "DOCUMENT_MIME_TYPES",
    DOCUMENT_MIME_TYPES,
    ["application/pdf", "image/jpeg", "image/png"],
    DocumentMimeTypeSchema,
    "El tipo de archivo no está permitido (solo PDF, JPEG o PNG)",
  ],
] as const;

describe("enums de personas, contratos y documentos (modelo-datos §8.4)", () => {
  it.each(CASES)(
    "%s: valores exactos, sin repetidos; valida uno bueno y uno malo",
    (_name, values, expected, schema, message) => {
      expect([...values]).toEqual(expected);
      expect(new Set(values).size).toBe(values.length);
      for (const value of values) expect(schema.safeParse(value).success).toBe(true);
      const bad = schema.safeParse("valor-que-no-existe");
      expect(bad.success).toBe(false);
      if (!bad.success) expect(bad.error.issues[0]?.message).toBe(message);
      expect(schema.safeParse(undefined).success).toBe(false);
      expect(schema.safeParse(1).success).toBe(false);
    },
  );

  it("los tipos de cargo son los de una línea de cuota sin el alquiler (`rent`)", () => {
    expect(CONTRACT_LINE_KINDS).not.toContain("rent");
  });
});

describe("expand de ERROR_CODES en GM2 (D47)", () => {
  const GM2_CODES = [
    "OWNERS_REQUIRED",
    "OWNER_SHARES_INVALID",
    "PERSON_DUPLICATE",
    "LEASE_REGIME_MISMATCH",
    "CONTRACT_OVERLAP",
    "CASH_ACCOUNT_CUSTODY_INVALID",
    "DOCUMENT_TYPE_NOT_ALLOWED",
    "DOCUMENT_TOO_LARGE",
    "DOCUMENT_NOT_AVAILABLE",
    "STORAGE_NOT_CONFIGURED",
  ];

  it.each(GM2_CODES)("%s es un código válido, único y viaja en el sobre de error", (code) => {
    expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    expect(ERROR_CODES.filter((c) => c === code)).toHaveLength(1);
  });

  it("los códigos nuevos van antes de INTERNAL_ERROR y los del libro siguen ahí", () => {
    expect(ERROR_CODES[ERROR_CODES.length - 1]).toBe("INTERNAL_ERROR");
    for (const code of [
      "IDEMPOTENCY_CONFLICT",
      "CURRENCY_MISMATCH",
      "BACKDATE_NOT_ALLOWED",
      "ALREADY_REVERSED",
      "REVERSAL_NOT_ALLOWED",
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
      "ACCOUNT_INACTIVE",
      "AMOUNT_LIMIT_EXCEEDED",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
  });
});
