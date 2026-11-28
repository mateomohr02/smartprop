import type { PaymentCashAccountIssue, PaymentRuleError } from "@smartprop/shared";
import { CodedError, validationError } from "../../shared/http/errors.js";
import { currencyMismatch } from "../ledger/ledger.errors.js";

/**
 * Errores de los cobros (D47, L17 y L22). `CodedError` con el codigo estable de `ERROR_CODES` (el errorHandler lo copia al sobre
 * de error). Ningun mensaje lleva datos personales ni importes de un tercero: solo la regla que se rompio.
 */

/** 422 `CASH_ACCOUNT_CUSTODY_INVALID`: el alquiler cobrado es plata de los propietarios y entra a una caja de terceros (L17-07). */
export const paymentCashCustodyInvalid = (): CodedError =>
  new CodedError(
    "Un cobro de alquiler solo entra a una caja de fondos de terceros",
    422,
    "CASH_ACCOUNT_CUSTODY_INVALID",
    [{ field: "cashAccountId", message: "Elegí una caja de fondos de terceros" }],
  );

/** 422 `VALIDATION_ERROR` sobre `method`: un cobro en efectivo exige una caja de efectivo (L17-22, D48 O-45). */
export const cashMethodRequiresCashBox = (): CodedError =>
  validationError([
    { field: "method", message: "Un cobro en efectivo exige una caja de efectivo" },
  ]);

/** 409 `IN_ISSUED_SETTLEMENT`: las partes del cobro ya estan en una liquidacion emitida; primero se anula esa liquidacion (L22-06). */
export const inIssuedSettlement = (): CodedError =>
  new CodedError(
    "El cobro está en una liquidación emitida: anulá primero la liquidación",
    409,
    "IN_ISSUED_SETTLEMENT",
  );

/** 409 `ALREADY_REVERSED`: el cobro ya fue revertido con otro motivo (L22-03). Reintentar con el mismo motivo devuelve el cobro. */
export const paymentAlreadyReversed = (): CodedError =>
  new CodedError("El cobro ya fue revertido", 409, "ALREADY_REVERSED");

/**
 * 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`: la reversa dejaria en negativo el saldo de un propietario, los honorarios por retirar o la
 * caja de terceros (L22-08, INV-07): solo el `owner` puede hacerlo (levanta la alerta `coverage_deficit`).
 */
export const reversalBreaksCoverage = (): CodedError =>
  new CodedError(
    "La reversa dejaría sin cobertura los fondos de terceros: solo el dueño puede hacerla",
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );

/** Traduce el problema de la caja del cobro (`checkPaymentCashAccount`) a su error de la API. */
export function cashAccountIssueError(issue: PaymentCashAccountIssue): CodedError {
  switch (issue) {
    case "CURRENCY_MISMATCH":
      return currencyMismatch();
    case "CASH_ACCOUNT_CUSTODY_INVALID":
      return paymentCashCustodyInvalid();
    case "CASH_METHOD_REQUIRES_CASH_BOX":
      return cashMethodRequiresCashBox();
  }
}

/** Traduce una regla de `packages/shared` (`allocatePayment`) a su respuesta: 409 `NOTHING_TO_ALLOCATE`, el resto 422. */
export function paymentRuleToError(error: PaymentRuleError): CodedError {
  const status = error.code === "NOTHING_TO_ALLOCATE" ? 409 : 422;
  return new CodedError(error.message, status, error.code);
}
