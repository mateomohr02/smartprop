import type { ExpenseChargedTo, ExpenseStatus } from "../../enums/management/expense.enums.js";
import type { CashCustody } from "../../enums/management/ledger-cash-account.enum.js";
import type { ManagementCurrency } from "../../enums/management/ledger-currency.enum.js";
import { splitByShares, type ShareAmount } from "../money/split.js";
import { ledgerIdempotencyKey } from "../ledger/idempotency-keys.js";
import { z } from "zod";

/**
 * Reglas de los gastos (I11, L19, modelo-datos §8.3.7). Funciones **puras**: no leen el reloj ni la base. La API
 * y el panel las comparten; las pruebas de CO-04 las usan con los mismos números del caso de oro.
 */

/** `true` si el gasto genera partes por propietario (`ExpenseOwnerShare`): `owner` y `lessee`. */
export function expenseHasOwnerShares(chargedTo: ExpenseChargedTo): boolean {
  return chargedTo !== "agency";
}

/**
 * Custodia de la caja desde la que se paga (L19-09, L19-10): la plata de los propietarios y del inquilino sale de
 * una caja `third_party`; el gasto de la inmobiliaria, de una `own`. Nunca se paga un gasto de la inmobiliaria con
 * plata de terceros ni al revés (422 `EXPENSE_CUSTODY_MISMATCH`, SEC-40).
 */
export function expenseRequiredCustody(chargedTo: ExpenseChargedTo): CashCustody {
  return chargedTo === "agency" ? "own" : "third_party";
}

/** Cuenta del plan que reconoce el gasto (Debe): `2.1` de cada titular para `owner` y `lessee`, `5.2` para `agency`. */
export function expenseRecognitionDebitCode(chargedTo: ExpenseChargedTo): "2.1" | "5.2" {
  return chargedTo === "agency" ? "5.2" : "2.1";
}

export type ExpensePaymentIssue =
  "CURRENCY_MISMATCH" | "EXPENSE_CUSTODY_MISMATCH" | "INSUFFICIENT_THIRD_PARTY_FUNDS";

/**
 * Valida la caja de pago de un gasto (L19-07, L19-09, L19-10, L19-11) y devuelve el **primer** problema o `null`,
 * en el orden del diagrama: moneda (422), custodia (422), saldo de la caja (409). `cashBalance` es el saldo de la
 * caja a la fecha del pago (centavos); si no se informa, no se valida el saldo.
 */
export function checkExpensePayment(input: {
  readonly chargedTo: ExpenseChargedTo;
  readonly currency: ManagementCurrency;
  readonly amount: bigint;
  readonly cashAccount: { readonly currency: ManagementCurrency; readonly custody: CashCustody };
  readonly cashBalance?: bigint | undefined;
}): ExpensePaymentIssue | null {
  if (input.cashAccount.currency !== input.currency) return "CURRENCY_MISMATCH";
  if (input.cashAccount.custody !== expenseRequiredCustody(input.chargedTo)) {
    return "EXPENSE_CUSTODY_MISMATCH";
  }
  if (input.cashBalance !== undefined && input.cashBalance < input.amount) {
    return "INSUFFICIENT_THIRD_PARTY_FUNDS";
  }
  return null;
}

export interface ExpenseOwnerInput {
  /** `personId` del titular: define el orden del reparto. */
  readonly personId: string;
  readonly shareBp: number;
}

export interface ExpenseOwnerShareAmount {
  readonly personId: string;
  readonly amount: bigint;
}

/**
 * Reparte un gasto entre sus titulares con `splitByShares` (acumulado por prefijos, L19-02): García 60 % y López
 * 40 % de 4.000.000 → 2.400.000 y 1.600.000 (CO-04). La suma es exactamente el monto: no queda ningún centavo
 * suelto. Un gasto de la inmobiliaria no tiene partes: devuelve `[]`. Devuelve las partes ordenadas por `personId`.
 *
 * Lanza `RangeError` si los porcentajes no son válidos (ver `splitByShares`) o si un gasto de propietario o inquilino
 * no tiene titulares.
 */
export function splitExpenseAmongOwners(
  chargedTo: ExpenseChargedTo,
  amount: bigint,
  owners: readonly ExpenseOwnerInput[],
): ExpenseOwnerShareAmount[] {
  if (!expenseHasOwnerShares(chargedTo)) return [];
  const parts: ShareAmount[] = splitByShares(
    amount,
    owners.map((o) => ({ id: o.personId, shareBp: o.shareBp })),
  );
  return parts.map((p) => ({ personId: p.id, amount: p.amount }));
}

/** Se puede pagar solo un gasto `registered` (L19-08). */
export function canPayExpense(status: ExpenseStatus): boolean {
  return status === "registered";
}

export type ExpenseVoidIssue = "INVALID_TRANSITION" | "IN_ISSUED_SETTLEMENT";

/**
 * Anular un gasto (L19-15, L19-16, L19-17): vale en `registered` y en `paid`; un gasto ya `void` es una transición
 * inválida (409 `INVALID_TRANSITION`); si alguna de sus partes está en una liquidación emitida o pagada se rechaza
 * con 409 `IN_ISSUED_SETTLEMENT` (se anula antes la liquidación). Un gasto en un **borrador** sí se puede anular:
 * el borrador se regenera sin sus partes.
 */
export function checkExpenseVoid(input: {
  readonly status: ExpenseStatus;
  readonly inIssuedOrPaidSettlement: boolean;
}): ExpenseVoidIssue | null {
  if (input.status === "void") return "INVALID_TRANSITION";
  if (input.inIssuedOrPaidSettlement) return "IN_ISSUED_SETTLEMENT";
  return null;
}

const IdSchema = z.uuid("El identificador no es válido");

/**
 * Claves idempotentes de las reversas de un gasto (`<clave del asiento>:reversal`, como `lease_payment:<id>:reversal`).
 * Anular un gasto pagado genera dos reversas encadenadas (L22-11): primero la del pago, después la del reconocimiento.
 */
export const expenseReversalKey = {
  register: (expenseId: string) =>
    `${ledgerIdempotencyKey.expenseRegister(IdSchema.parse(expenseId))}:reversal`,
  pay: (expenseId: string) =>
    `${ledgerIdempotencyKey.expensePay(IdSchema.parse(expenseId))}:reversal`,
} as const;
