import type { ExpensePaymentIssue } from "@smartprop/shared";
import { CodedError, validationError } from "../../shared/http/errors.js";
import { currencyMismatch } from "../ledger/ledger.errors.js";
import { insufficientThirdPartyFunds } from "../leases/leases.errors.js";

/**
 * Errores de los gastos (D47, L19 y L22). `CodedError` con el codigo estable de `ERROR_CODES` (el errorHandler lo copia al sobre de
 * error). Ningun mensaje lleva datos personales ni importes: solo la regla que se rompio.
 */

/** 422 `EXPENSE_CUSTODY_MISMATCH`: el gasto se paga con una caja de la custodia que no le corresponde (L19-10, SEC-40). */
export const expenseCustodyMismatch = (): CodedError =>
  new CodedError(
    "Un gasto de la inmobiliaria se paga con una caja propia; uno de propietario o inquilino, con una caja de fondos de terceros",
    422,
    "EXPENSE_CUSTODY_MISMATCH",
    [
      {
        field: "cashAccountId",
        message: "Elegí una caja con la custodia que corresponde al gasto",
      },
    ],
  );

/** 409 `IN_ISSUED_SETTLEMENT`: una parte del gasto ya esta en una liquidacion emitida o pagada (L19-17). */
export const expenseInIssuedSettlement = (): CodedError =>
  new CodedError(
    "El gasto está en una liquidación emitida: anulá primero la liquidación",
    409,
    "IN_ISSUED_SETTLEMENT",
  );

/** 409 `ALREADY_REVERSED`: el gasto ya fue anulado con otro motivo (L22-03). Reintentar con el mismo motivo lo devuelve. */
export const expenseAlreadyVoid = (): CodedError =>
  new CodedError("El gasto ya fue anulado", 409, "ALREADY_REVERSED");

/** 409 `INVALID_TRANSITION`: el gasto no esta en un estado desde el que se pueda pagar (ya pagado con otra caja o fecha, o anulado). */
export const expenseNotPayable = (): CodedError =>
  new CodedError("El gasto no se puede pagar en su estado actual", 409, "INVALID_TRANSITION");

/**
 * 409 `INVALID_TRANSITION`: el cargo de reintegro del gasto ya esta en una cuota emitida; el inquilino ya lo tiene en su cuenta.
 * Se anula primero esa cuota (L22-09). El diseño no define otra salida: no se anula el gasto dejando un cobro sin gasto.
 */
export const expenseReimbursementIssued = (): CodedError =>
  new CodedError(
    "El reintegro del gasto está en una cuota emitida: anulá primero esa cuota",
    409,
    "INVALID_TRANSITION",
  );

/** 422 `VALIDATION_ERROR` sobre un campo del cuerpo (sin repetir el valor recibido). */
export const expenseFieldInvalid = (field: string, message: string): CodedError =>
  validationError([{ field, message }]);

/**
 * 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`: la caja PROPIA de la inmobiliaria no tiene saldo para pagar el gasto (L19-11). El diseno no tiene
 * un codigo aparte: `arquitectura.md` define este como «la caja o la cobertura de terceros no alcanza». El codigo es el mismo; el
 * mensaje no habla de terceros, porque la caja es propia.
 */
export const insufficientOwnCashFunds = (): CodedError =>
  new CodedError(
    "La caja no tiene saldo suficiente para pagar el gasto",
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );

/** Traduce el problema de la caja del pago (`checkExpensePayment`) a su error de la API. */
export function expensePaymentIssueError(issue: ExpensePaymentIssue): CodedError {
  switch (issue) {
    case "CURRENCY_MISMATCH":
      return currencyMismatch();
    case "EXPENSE_CUSTODY_MISMATCH":
      return expenseCustodyMismatch();
    case "INSUFFICIENT_THIRD_PARTY_FUNDS":
      return insufficientThirdPartyFunds();
  }
}
