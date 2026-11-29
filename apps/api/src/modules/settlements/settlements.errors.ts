import type { SettlementPaymentIssue } from "@smartprop/shared";
import { CodedError, validationError } from "../../shared/http/errors.js";
import { currencyMismatch } from "../ledger/ledger.errors.js";

/**
 * Errores de las liquidaciones a propietarios (D47, L18). `CodedError` con el codigo estable de `ERROR_CODES` (el errorHandler lo
 * copia al sobre de error). Ningun mensaje lleva datos personales ni importes de un tercero: solo la regla que se rompio.
 */

/** 422 `NOTHING_TO_LIQUIDATE`: no hay cobros ni gastos para liquidar al propietario a esa fecha (L18-02). */
export const nothingToLiquidate = (): CodedError =>
  new CodedError(
    "No hay cobros ni gastos pendientes para liquidar a ese propietario hasta esa fecha",
    422,
    "NOTHING_TO_LIQUIDATE",
  );

/**
 * 409 `SETTLEMENT_ITEMS_TAKEN`: lo que muestra el borrador ya no es lo que hay para liquidar (una parte la tomo otra liquidacion o
 * se anulo, o entro un cobro o gasto nuevo). Se recalcula el borrador y se vuelve a emitir (L18-08).
 */
export const settlementItemsTaken = (): CodedError =>
  new CodedError(
    "El borrador cambió desde la última vista previa: recalculalo antes de emitir",
    409,
    "SETTLEMENT_ITEMS_TAKEN",
  );

/** 409 `INVALID_TRANSITION`: la accion no corresponde al estado de la liquidacion (L18, estados). */
export const invalidSettlementTransition = (): CodedError =>
  new CodedError("La acción no corresponde al estado de la liquidación", 409, "INVALID_TRANSITION");

/** 409 `ALREADY_REVERSED`: el pago de la liquidacion ya se revirtio (la liquidacion volvio a emitida). */
export const settlementPaymentAlreadyReversed = (): CodedError =>
  new CodedError("El pago de la liquidación ya fue revertido", 409, "ALREADY_REVERSED");

/** 409 `SETTLEMENT_NOT_PAYABLE`: el saldo del propietario no cubre el neto (L18-16). */
export const settlementNotPayable = (): CodedError =>
  new CodedError(
    "El saldo del propietario no cubre el neto de la liquidación",
    409,
    "SETTLEMENT_NOT_PAYABLE",
  );

/** 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`: la caja de terceros no tiene saldo para el neto (L18-15). */
export const settlementInsufficientFunds = (): CodedError =>
  new CodedError(
    "La caja de fondos de terceros no tiene saldo suficiente",
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );

/** 422 `CASH_ACCOUNT_CUSTODY_INVALID`: la liquidacion se paga desde una caja de fondos de terceros. */
export const settlementCashCustodyInvalid = (): CodedError =>
  new CodedError(
    "Una liquidación solo se paga desde una caja de fondos de terceros",
    422,
    "CASH_ACCOUNT_CUSTODY_INVALID",
    [{ field: "cashAccountId", message: "Elegí una caja de fondos de terceros" }],
  );

/** 422 `VALIDATION_ERROR`: el pago con neto positivo exige la caja (O-58). */
export const settlementCashRequired = (): CodedError =>
  validationError([
    {
      field: "cashAccountId",
      message: "La liquidación tiene neto positivo: elegí la caja de la que se paga",
    },
  ]);

/** 422 `VALIDATION_ERROR`: un cierre sin transferencia (neto cero o negativo) no lleva caja ni referencia (O-58). */
export const settlementNoTransferFields = (field: "cashAccountId" | "reference"): CodedError =>
  validationError([
    {
      field,
      message:
        "La liquidación no tiene neto positivo: se cierra sin transferencia, sin caja ni referencia",
    },
  ]);

/** 422 `VALIDATION_ERROR`: una exclusion apunta a una parte que no esta para liquidar a este propietario. */
export const exclusionNotPending = (): CodedError =>
  validationError([
    {
      field: "excluded",
      message: "Hay ítems que no están pendientes de liquidar para este propietario",
    },
  ]);

/** 422 `VALIDATION_ERROR`: reenviar a un propietario sin email (O-60). */
export const ownerWithoutEmail = (): CodedError =>
  validationError([
    { field: "ownerPersonId", message: "El propietario no tiene un email cargado" },
  ]);

/** Traduce el primer problema de `checkSettlementPayment` a su error de la API. */
export function paymentIssueError(issue: SettlementPaymentIssue): CodedError {
  switch (issue) {
    case "INVALID_TRANSITION":
      return invalidSettlementTransition();
    case "CURRENCY_MISMATCH":
      return currencyMismatch();
    case "CASH_ACCOUNT_CUSTODY_INVALID":
      return settlementCashCustodyInvalid();
    case "INSUFFICIENT_THIRD_PARTY_FUNDS":
      return settlementInsufficientFunds();
    case "SETTLEMENT_NOT_PAYABLE":
      return settlementNotPayable();
  }
}
