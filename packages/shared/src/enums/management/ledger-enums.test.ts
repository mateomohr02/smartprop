import { describe, expect, it } from "vitest";
import {
  CASH_ACCOUNT_KINDS,
  CASH_CUSTODIES,
  CashAccountKindSchema,
  CashCustodySchema,
  ERROR_CODES,
  FEATURE_KEYS,
  LEDGER_ACCOUNT_CODES,
  LEDGER_ACCOUNT_META,
  LEDGER_ACCOUNT_SCOPES,
  LEDGER_ACCOUNT_TYPES,
  LEDGER_DIRECTIONS,
  LEDGER_NORMAL_BALANCES,
  LEDGER_SOURCE_TYPES,
  LEDGER_TRANSACTION_KINDS,
  LEDGER_V1_ACCOUNT_CODES,
  LedgerAccountCodeSchema,
  LedgerAccountTypeSchema,
  LedgerDirectionSchema,
  LedgerSourceTypeSchema,
  LedgerTransactionKindSchema,
  MANAGEMENT_CURRENCIES,
  ManagementCurrencySchema,
  NORMAL_BALANCE_BY_ACCOUNT_TYPE,
  PRICE_CURRENCIES,
  REVERSAL_REASON_CODES,
  ReversalReasonCodeSchema,
} from "../index.js";

describe("enums del libro (modelo-datos §8.4)", () => {
  it("LEDGER_ACCOUNT_CODES: los 19 códigos del plan, sin repetidos; valida uno válido y uno inválido", () => {
    expect([...LEDGER_ACCOUNT_CODES]).toEqual([
      "1.1",
      "1.2",
      "1.3",
      "1.4",
      "1.5",
      "2.1",
      "2.2",
      "2.3",
      "2.4",
      "2.5",
      "2.6",
      "2.7",
      "3.1",
      "4.1",
      "4.2",
      "4.3",
      "4.4",
      "5.1",
      "5.2",
    ]);
    expect(new Set(LEDGER_ACCOUNT_CODES).size).toBe(LEDGER_ACCOUNT_CODES.length);
    expect(LedgerAccountCodeSchema.safeParse("2.7").success).toBe(true);
    const bad = LedgerAccountCodeSchema.safeParse("6.1");
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.message).toBe("El código de cuenta no es válido");
  });

  it("LEDGER_V1_ACCOUNT_CODES: solo los 13 que usa la v1; los reservados quedan afuera", () => {
    expect([...LEDGER_V1_ACCOUNT_CODES]).toEqual([
      "1.1",
      "1.2",
      "1.3",
      "1.4",
      "2.1",
      "2.2",
      "2.3",
      "2.4",
      "2.7",
      "3.1",
      "4.1",
      "4.4",
      "5.2",
    ]);
    for (const code of LEDGER_V1_ACCOUNT_CODES) expect(LEDGER_ACCOUNT_CODES).toContain(code);
    const reserved = LEDGER_ACCOUNT_CODES.filter(
      (c) => !(LEDGER_V1_ACCOUNT_CODES as readonly string[]).includes(c),
    );
    expect(reserved).toEqual(["1.5", "2.5", "2.6", "4.2", "4.3", "5.1"]);
  });

  it("LEDGER_ACCOUNT_META: un registro por código y el tipo coincide con el prefijo", () => {
    expect(Object.keys(LEDGER_ACCOUNT_META).sort()).toEqual([...LEDGER_ACCOUNT_CODES].sort());
    const typeByPrefix = {
      "1": "asset",
      "2": "liability",
      "3": "equity",
      "4": "income",
      "5": "expense",
    } as const;
    for (const code of LEDGER_ACCOUNT_CODES) {
      const prefix = code.charAt(0) as keyof typeof typeByPrefix;
      expect(LEDGER_ACCOUNT_META[code].type).toBe(typeByPrefix[prefix]);
      expect(LEDGER_ACCOUNT_META[code].name.length).toBeGreaterThan(0);
    }
  });

  it("LEDGER_ACCOUNT_META: alcance de la sub-cuenta según el CHECK de LedgerAccount", () => {
    const byScope = (scope: string) =>
      LEDGER_ACCOUNT_CODES.filter((c) => LEDGER_ACCOUNT_META[c].scope === scope);
    expect(byScope("person")).toEqual(["2.1", "2.2", "2.4", "2.5"]);
    expect(byScope("contract")).toEqual(["1.4", "2.3"]);
    expect(byScope("cash")).toEqual(["1.1", "1.2", "1.3"]);
    expect(byScope("none")).toEqual([
      "1.5",
      "2.6",
      "2.7",
      "3.1",
      "4.1",
      "4.2",
      "4.3",
      "4.4",
      "5.1",
      "5.2",
    ]);
    expect([...LEDGER_ACCOUNT_SCOPES]).toEqual(["none", "person", "contract", "cash"]);
  });

  it("tipos de cuenta y saldo normal: deudor para activo y gasto, acreedor para el resto", () => {
    expect([...LEDGER_ACCOUNT_TYPES]).toEqual([
      "asset",
      "liability",
      "income",
      "expense",
      "equity",
    ]);
    expect([...LEDGER_NORMAL_BALANCES]).toEqual(["debit", "credit"]);
    expect(NORMAL_BALANCE_BY_ACCOUNT_TYPE).toEqual({
      asset: "debit",
      expense: "debit",
      liability: "credit",
      income: "credit",
      equity: "credit",
    });
    expect(LedgerAccountTypeSchema.safeParse("asset").success).toBe(true);
    expect(LedgerAccountTypeSchema.safeParse("activo").success).toBe(false);
  });

  it("LEDGER_DIRECTIONS: debit y credit", () => {
    expect([...LEDGER_DIRECTIONS]).toEqual(["debit", "credit"]);
    expect(LedgerDirectionSchema.safeParse("debit").success).toBe(true);
    const bad = LedgerDirectionSchema.safeParse("debe");
    expect(bad.success).toBe(false);
    if (!bad.success)
      expect(bad.error.issues[0]?.message).toBe("El lado del movimiento no es válido");
  });

  it("LEDGER_TRANSACTION_KINDS: los 10 tipos del diccionario", () => {
    expect([...LEDGER_TRANSACTION_KINDS]).toEqual([
      "installment_issue",
      "lease_payment",
      "expense_register",
      "expense_payment",
      "settlement_payment",
      "cash_transfer",
      "deposit_received",
      "deposit_returned",
      "opening_balance",
      "reversal",
    ]);
    expect(LedgerTransactionKindSchema.safeParse("reversal").success).toBe(true);
    expect(LedgerTransactionKindSchema.safeParse("refund").success).toBe(false);
  });

  it("LEDGER_SOURCE_TYPES: las 7 entidades de origen", () => {
    expect([...LEDGER_SOURCE_TYPES]).toEqual([
      "installment",
      "lease_payment",
      "expense",
      "owner_settlement",
      "cash_transfer",
      "lease_contract",
      "import_job",
    ]);
    expect(LedgerSourceTypeSchema.safeParse("import_job").success).toBe(true);
    expect(LedgerSourceTypeSchema.safeParse("payment").success).toBe(false);
  });

  it("REVERSAL_REASON_CODES: motivos codificados, sin texto libre", () => {
    expect([...REVERSAL_REASON_CODES]).toEqual([
      "wrong_amount",
      "wrong_account",
      "wrong_contract",
      "duplicate",
      "entered_in_error",
      "other",
    ]);
    expect(ReversalReasonCodeSchema.safeParse("duplicate").success).toBe(true);
    expect(ReversalReasonCodeSchema.safeParse("Pérez pagó dos veces").success).toBe(false);
  });

  it("MANAGEMENT_CURRENCIES: ARS y USD, subconjunto de PRICE_CURRENCIES", () => {
    expect([...MANAGEMENT_CURRENCIES]).toEqual(["ARS", "USD"]);
    for (const currency of MANAGEMENT_CURRENCIES) expect(PRICE_CURRENCIES).toContain(currency);
    expect(ManagementCurrencySchema.safeParse("USD").success).toBe(true);
    expect(ManagementCurrencySchema.safeParse("EUR").success).toBe(false);
  });

  it("CASH_ACCOUNT_KINDS y CASH_CUSTODIES", () => {
    expect([...CASH_ACCOUNT_KINDS]).toEqual(["cash", "bank"]);
    expect([...CASH_CUSTODIES]).toEqual(["third_party", "own"]);
    expect(CashAccountKindSchema.safeParse("bank").success).toBe(true);
    expect(CashAccountKindSchema.safeParse("wallet").success).toBe(false);
    expect(CashCustodySchema.safeParse("own").success).toBe(true);
    expect(CashCustodySchema.safeParse("shared").success).toBe(false);
  });
});

describe("expand de ERROR_CODES y FEATURE_KEYS (D47)", () => {
  it("los códigos del libro se agregaron sin tocar los existentes (mismo orden relativo)", () => {
    const previous = [
      "VALIDATION_ERROR",
      "UNAUTHORIZED",
      "FORBIDDEN",
      "NOT_FOUND",
      "CONFLICT",
      "ALREADY_REVIEWED",
      "MERGE_CONFLICT",
      "PUBLISH_VALIDATION_FAILED",
      "INVALID_TRANSITION",
      "LISTING_CLOSED",
      "LISTING_GONE",
      "PLAN_NOT_FOUND",
      "PLAN_NOT_SELLABLE",
      "EXPORT_ALREADY_ACTIVE",
      "EXPORT_DOWNLOAD_LIMIT_REACHED",
      "SITE_DOMAIN_MISSING",
      "LISTING_NOT_PUBLISHED",
      "SITE_NOT_PUBLISHED",
      "LISTING_NOT_PUBLIC",
      "ACTIVATION_BLOCKED",
      "INVITATION_ALREADY_ACCEPTED",
      "INVITATION_EXPIRED",
      "SETUP_REQUIRED",
      "PENDING_CHANGE_EXISTS",
      "SUBSCRIPTION_ACTIVE",
      "SUBSCRIPTION_BLOCKED",
      "FEATURE_NOT_AVAILABLE",
      "ACCOUNT_DISABLED",
      "RATE_LIMITED",
      "TWO_FACTOR_REQUIRED",
      "SERVICE_UNAVAILABLE",
      "INTERNAL_ERROR",
    ];
    expect(ERROR_CODES.filter((c) => previous.includes(c))).toEqual(previous);
    for (const code of [
      "IDEMPOTENCY_CONFLICT",
      "CURRENCY_MISMATCH",
      "BACKDATE_NOT_ALLOWED",
      "ALREADY_REVERSED",
      "REVERSAL_NOT_ALLOWED",
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
      // Revisión de seguridad de GM1 (expand).
      "ACCOUNT_INACTIVE",
      "AMOUNT_LIMIT_EXCEEDED",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    // `LEDGER_UNBALANCED` nunca llega al cliente (500 genérico).
    expect(ERROR_CODES).not.toContain("LEDGER_UNBALANCED");
  });

  it("la clave `management` sigue en FEATURE_KEYS", () => {
    expect(FEATURE_KEYS).toContain("management");
  });
});
