import { describe, expect, it } from "vitest";
import {
  ERROR_CODES,
  ErrorCodeSchema,
  LEASE_PAYMENT_STATUSES,
  LeasePaymentStatusSchema,
  OWNER_SHARE_KINDS,
  OwnerShareKindSchema,
  PAYMENT_ALLOCATION_KINDS,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PaymentAllocationKindSchema,
  PaymentMethodSchema,
} from "../../index.js";

describe("enums de cobranzas de la gestión (GM4-01, modelo-datos §8.4)", () => {
  it("los valores son los del diccionario de datos", () => {
    expect([...PAYMENT_METHODS]).toEqual(["cash", "bank_transfer", "check", "other"]);
    expect([...LEASE_PAYMENT_STATUSES]).toEqual(["posted", "reversed"]);
    expect([...PAYMENT_ALLOCATION_KINDS]).toEqual(["line", "late_fee"]);
    expect([...OWNER_SHARE_KINDS]).toEqual(["collection", "reversal"]);
  });

  it("cada enum rechaza un valor ajeno con su mensaje en español", () => {
    const cases = [
      [PaymentMethodSchema, "bank_transfer", "El medio de pago no es válido"],
      [LeasePaymentStatusSchema, "posted", "El estado del cobro no es válido"],
      [PaymentAllocationKindSchema, "late_fee", "El tipo de imputación no es válido"],
      [OwnerShareKindSchema, "reversal", "El tipo de parte no es válido"],
    ] as const;
    for (const [schema, good, message] of cases) {
      expect(schema.safeParse(good).success).toBe(true);
      const bad = schema.safeParse("nope");
      expect(bad.success).toBe(false);
      expect(bad.error?.issues[0]?.message).toBe(message);
    }
  });

  it("no colisiona con los estados del pago de la suscripción de SmartProp (M8)", () => {
    expect(PAYMENT_STATUSES).not.toBe(LEASE_PAYMENT_STATUSES);
    expect(typeof PAYMENT_STATUSES).toBe("object");
  });

  it("códigos de error nuevos de GM4 (expand): se suman, sin duplicados, y los existentes siguen", () => {
    for (const code of ["PAYMENT_EXCEEDS_DEBT", "NOTHING_TO_ALLOCATE", "IN_ISSUED_SETTLEMENT"]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
      expect(ERROR_CODES.filter((c) => c === code)).toHaveLength(1);
    }
    for (const code of [
      "CURRENCY_MISMATCH",
      "BACKDATE_NOT_ALLOWED",
      "CASH_ACCOUNT_CUSTODY_INVALID",
      "INSTALLMENT_HAS_PAYMENTS",
      "IDEMPOTENCY_CONFLICT",
      "ALREADY_REVERSED",
      "INTERNAL_ERROR",
    ]) {
      expect(ERROR_CODES).toContain(code);
    }
    // INTERNAL_ERROR sigue siendo el último (expand: los códigos nuevos van antes).
    expect(ERROR_CODES[ERROR_CODES.length - 1]).toBe("INTERNAL_ERROR");
  });
});
