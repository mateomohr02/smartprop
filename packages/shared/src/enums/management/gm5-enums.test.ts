import { describe, expect, it } from "vitest";
import {
  CASH_TRANSFER_KINDS,
  CASH_TRANSFER_STATUSES,
  CashTransferKindSchema,
  CashTransferStatusSchema,
  ERROR_CODES,
  ErrorCodeSchema,
  EXPENSE_CATEGORIES,
  EXPENSE_CHARGED_TO,
  EXPENSE_STATUSES,
  ExpenseCategorySchema,
  ExpenseChargedToSchema,
  ExpenseStatusSchema,
  MANAGEMENT_EMAIL_TEMPLATES,
  REPORT_FORMATS,
  ReportFormatSchema,
  SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES,
  SETTLEMENT_LINE_KINDS,
  SETTLEMENT_LINE_REFERENCE_TYPES,
  SETTLEMENT_STATUSES,
  SETTLEMENT_WARNING_CODES,
  SettlementExcludableReferenceTypeSchema,
  SettlementLineKindSchema,
  SettlementLineReferenceTypeSchema,
  SettlementStatusSchema,
  SettlementWarningCodeSchema,
} from "../../index.js";

describe("enums de gastos, liquidaciones, traspasos y reportes (GM5-01, modelo-datos §8.4)", () => {
  it("los valores son los del diccionario de datos", () => {
    expect([...EXPENSE_CHARGED_TO]).toEqual(["owner", "lessee", "agency"]);
    expect([...EXPENSE_CATEGORIES]).toEqual([
      "maintenance",
      "repair",
      "taxes",
      "utilities",
      "insurance",
      "other",
    ]);
    expect([...EXPENSE_STATUSES]).toEqual(["registered", "paid", "void"]);
    expect([...SETTLEMENT_STATUSES]).toEqual(["draft", "issued", "paid", "void"]);
    expect([...SETTLEMENT_LINE_KINDS]).toEqual([
      "collection",
      "late_fee",
      "fee",
      "expense",
      "carryover",
      "reversal",
    ]);
    expect([...SETTLEMENT_LINE_REFERENCE_TYPES]).toEqual([
      "payment_owner_share",
      "expense_owner_share",
      "owner_settlement",
    ]);
    expect([...CASH_TRANSFER_KINDS]).toEqual([
      "deposit",
      "between_accounts",
      "own_funds_withdrawal",
    ]);
    expect([...CASH_TRANSFER_STATUSES]).toEqual(["posted", "reversed"]);
    expect([...REPORT_FORMATS]).toEqual(["json", "csv"]);
  });

  it("el arrastre no se puede excluir de un borrador", () => {
    expect([...SETTLEMENT_EXCLUDABLE_REFERENCE_TYPES]).toEqual([
      "payment_owner_share",
      "expense_owner_share",
    ]);
    expect(SettlementExcludableReferenceTypeSchema.safeParse("owner_settlement").success).toBe(
      false,
    );
  });

  it("cada enum acepta su valor y rechaza otro con su mensaje en español", () => {
    const cases = [
      [ExpenseChargedToSchema, "lessee", "El gasto debe tener un responsable válido"],
      [ExpenseCategorySchema, "repair", "La categoría del gasto no es válida"],
      [ExpenseStatusSchema, "paid", "El estado del gasto no es válido"],
      [SettlementStatusSchema, "issued", "El estado de la liquidación no es válido"],
      [SettlementLineKindSchema, "carryover", "El tipo de línea de la liquidación no es válido"],
      [SettlementLineReferenceTypeSchema, "owner_settlement", "El origen de la línea no es válido"],
      [
        SettlementExcludableReferenceTypeSchema,
        "payment_owner_share",
        "El ítem no se puede excluir",
      ],
      [SettlementWarningCodeSchema, "owner_without_email", "La advertencia no es válida"],
      [CashTransferKindSchema, "own_funds_withdrawal", "La clase de traspaso no es válida"],
      [CashTransferStatusSchema, "reversed", "El estado del traspaso no es válido"],
      [ReportFormatSchema, "csv", "El formato del reporte no es válido"],
    ] as const;
    for (const [schema, good, message] of cases) {
      expect(schema.safeParse(good).success).toBe(true);
      const bad = schema.safeParse("nope");
      expect(bad.success).toBe(false);
      expect(bad.error?.issues[0]?.message).toBe(message);
    }
    expect([...SETTLEMENT_WARNING_CODES]).toEqual(["owner_without_email", "owner_without_cbu"]);
  });

  it("la plantilla settlement_issued ya estaba en MANAGEMENT_EMAIL_TEMPLATES (GM3): no se duplica", () => {
    expect(MANAGEMENT_EMAIL_TEMPLATES.filter((t) => t === "settlement_issued")).toHaveLength(1);
  });

  it("códigos de error nuevos de GM5 (expand): se suman, sin duplicados, y los existentes siguen", () => {
    for (const code of [
      "EXPENSE_CUSTODY_MISMATCH",
      "NOTHING_TO_LIQUIDATE",
      "SETTLEMENT_ITEMS_TAKEN",
      "SETTLEMENT_NOT_PAYABLE",
    ]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
      expect(ERROR_CODES.filter((c) => c === code)).toHaveLength(1);
    }
    for (const code of [
      "IN_ISSUED_SETTLEMENT",
      "PAYMENT_EXCEEDS_DEBT",
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
      "CASH_ACCOUNT_CUSTODY_INVALID",
      "ALREADY_REVERSED",
      "INVALID_TRANSITION",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
    expect(ERROR_CODES[ERROR_CODES.length - 1]).toBe("INTERNAL_ERROR");
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });
});
