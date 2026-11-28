import type { CashTransferAccountsIssue } from "@smartprop/shared";
import { CodedError, validationError } from "../../shared/http/errors.js";
import { currencyMismatch } from "../ledger/ledger.errors.js";

/**
 * Errores de los traspasos entre cajas (D47, L18-22..24 y L22-13). `CodedError` con el codigo estable de `ERROR_CODES`. Ningun
 * mensaje lleva datos personales ni importes: solo la regla que se rompio.
 */

/** 422 `CASH_ACCOUNT_CUSTODY_INVALID`: las cajas del traspaso no son de la custodia que pide su clase (L18-22). */
export const transferCustodyInvalid = (): CodedError =>
  new CodedError(
    "Las cajas del traspaso no tienen la custodia que corresponde",
    422,
    "CASH_ACCOUNT_CUSTODY_INVALID",
    [{ field: "toCashAccountId", message: "Elegí una caja con la custodia que corresponde" }],
  );

/** 422 `VALIDATION_ERROR`: un deposito va de una caja de efectivo a un banco. */
export const transferKindInvalid = (): CodedError =>
  validationError([
    { field: "toCashAccountId", message: "Un depósito va de una caja de efectivo a un banco" },
  ]);

/** 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`: la caja no tiene el monto, o el retiro dejaria sin cobertura a los terceros (L18-23, SEC-40). */
export const transferInsufficientFunds = (): CodedError =>
  new CodedError(
    "No hay fondos suficientes para el traspaso o los fondos de terceros quedarían sin cobertura",
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );

/** 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`: la caja de destino ya no conserva el monto que se quiere revertir (L22-13). */
export const transferReversalInsufficientFunds = (): CodedError =>
  new CodedError(
    "La caja de destino ya no tiene el monto del traspaso: no se puede revertir",
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );

/** 409 `ALREADY_REVERSED`: el traspaso ya fue revertido con otro motivo (L22-03). Reintentar con el mismo motivo lo devuelve. */
export const transferAlreadyReversed = (): CodedError =>
  new CodedError("El traspaso ya fue revertido", 409, "ALREADY_REVERSED");

/** Traduce el problema del par de cajas (`checkCashTransferAccounts`) a su error de la API. */
export function transferAccountsIssueError(issue: CashTransferAccountsIssue): CodedError {
  switch (issue) {
    case "CURRENCY_MISMATCH":
      return currencyMismatch();
    case "CASH_ACCOUNT_CUSTODY_INVALID":
      return transferCustodyInvalid();
    case "ACCOUNT_KIND_INVALID":
      return transferKindInvalid();
  }
}
