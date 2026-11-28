import { z } from "zod";
import type {
  CashTransferKind,
  CashTransferStatus,
} from "../../enums/management/cash-transfer.enums.js";
import type {
  CashAccountKind,
  CashCustody,
} from "../../enums/management/ledger-cash-account.enum.js";
import type { ManagementCurrency } from "../../enums/management/ledger-currency.enum.js";
import type { UserRole } from "../../enums/user-role.enum.js";
import { ledgerIdempotencyKey } from "../ledger/idempotency-keys.js";
import type { CoverageResult } from "./coverage.js";

/**
 * Reglas de los traspasos entre cajas y del retiro de fondos propios (asiento E; L18-22..24, L22-13; FUN-24,
 * SEC-40; casos de oro CO-03 y CO-04). Funciones **puras** sobre `bigint`: la API lee los saldos del libro y las
 * llama; el panel las usa para mostrar el máximo retirable.
 */

export interface TransferAccountInfo {
  readonly kind: CashAccountKind;
  readonly custody: CashCustody;
  readonly currency: ManagementCurrency;
}

export type CashTransferAccountsIssue =
  "CURRENCY_MISMATCH" | "CASH_ACCOUNT_CUSTODY_INVALID" | "ACCOUNT_KIND_INVALID";

/**
 * Valida el par de cajas de un traspaso y devuelve el **primer** problema o `null`: moneda (422
 * `CURRENCY_MISMATCH`), custodia (422 `CASH_ACCOUNT_CUSTODY_INVALID`) o la clase de caja (422 `VALIDATION_ERROR`,
 * `ACCOUNT_KIND_INVALID`: un depósito va de efectivo a banco).
 *
 * - `deposit`: de efectivo a banco, misma custodia.
 * - `between_accounts`: misma custodia.
 * - `own_funds_withdrawal`: de una caja `third_party` a una `own`.
 */
export function checkCashTransferAccounts(input: {
  readonly kind: CashTransferKind;
  readonly from: TransferAccountInfo;
  readonly to: TransferAccountInfo;
}): CashTransferAccountsIssue | null {
  const { kind, from, to } = input;
  if (from.currency !== to.currency) return "CURRENCY_MISMATCH";
  if (kind === "own_funds_withdrawal") {
    return from.custody === "third_party" && to.custody === "own"
      ? null
      : "CASH_ACCOUNT_CUSTODY_INVALID";
  }
  if (from.custody !== to.custody) return "CASH_ACCOUNT_CUSTODY_INVALID";
  if (kind === "deposit" && !(from.kind === "cash" && to.kind === "bank")) {
    return "ACCOUNT_KIND_INVALID";
  }
  return null;
}

/**
 * Quién puede crear un traspaso: `owner` y `admin`; el retiro de fondos propios, **solo `owner`** (FUN-24). Un
 * `agent` nunca (L18-25, 403 `FORBIDDEN`).
 */
export function canCreateCashTransfer(role: UserRole, kind: CashTransferKind): boolean {
  if (role === "owner") return true;
  return role === "admin" && kind !== "own_funds_withdrawal";
}

export type CashTransferFundsReason = "source_balance" | "fees_exceed_payable" | "coverage";

export interface CashTransferFundsIssue {
  readonly code: "INSUFFICIENT_THIRD_PARTY_FUNDS";
  /**
   * `source_balance`: la caja de origen no tiene el monto. `fees_exceed_payable`: los honorarios superan `2.7`.
   * `coverage`: después del retiro los terceros quedarían sin cobertura (INV-07).
   */
  readonly reason: CashTransferFundsReason;
}

/**
 * Fondos de un traspaso (L18-22, L18-23, SEC-40): devuelve `null` o `INSUFFICIENT_THIRD_PARTY_FUNDS` con el motivo.
 * `coverage` es la cobertura de la moneda **antes** del traspaso; `fromBalance`, el saldo de la caja de origen.
 *
 * Todo traspaso exige que la caja de origen tenga el monto. En el retiro de fondos propios además: los honorarios
 * reconocidos no superan los honorarios por retirar (`2.7`) y, como el retiro baja las cajas de terceros en
 * `amount` y los pasivos en `feesRecognizedAmount`, el excedente después es `excedente − (amount − fees)` y no
 * puede quedar negativo (el máximo es `coverage.withdrawable`; con un déficit previo no se retira nada). Entre cajas
 * de la misma custodia la cobertura no cambia.
 */
export function checkCashTransferFunds(input: {
  readonly kind: CashTransferKind;
  readonly amount: bigint;
  readonly feesRecognizedAmount: bigint;
  readonly fromBalance: bigint;
  readonly coverage: CoverageResult;
}): CashTransferFundsIssue | null {
  const fail = (reason: CashTransferFundsReason): CashTransferFundsIssue => ({
    code: "INSUFFICIENT_THIRD_PARTY_FUNDS",
    reason,
  });
  if (input.amount <= 0n || input.feesRecognizedAmount < 0n) {
    throw new RangeError("El monto del traspaso no es válido");
  }
  if (input.kind === "own_funds_withdrawal") {
    if (input.feesRecognizedAmount > input.amount) {
      throw new RangeError("Los honorarios no pueden superar el monto del traspaso");
    }
    if (input.feesRecognizedAmount > input.coverage.feesToWithdraw)
      return fail("fees_exceed_payable");
  } else if (input.feesRecognizedAmount !== 0n) {
    throw new RangeError("Solo el retiro de fondos propios reconoce honorarios");
  }
  if (input.fromBalance < input.amount) return fail("source_balance");
  if (input.kind === "own_funds_withdrawal") {
    const surplusAfter = input.coverage.surplus - (input.amount - input.feesRecognizedAmount);
    if (surplusAfter < 0n) return fail("coverage");
  }
  return null;
}

export type CashTransferReversalIssue = "ALREADY_REVERSED" | "INSUFFICIENT_THIRD_PARTY_FUNDS";

/**
 * Revertir un traspaso (L22-13): ya revertido → 409 `ALREADY_REVERSED`; la caja de destino debe conservar el monto
 * (si ya se gastó, 409 `INSUFFICIENT_THIRD_PARTY_FUNDS`). Revertir un retiro de fondos propios devuelve el dinero a
 * terceros y reinstala `2.7`: la cobertura no empeora.
 */
export function checkCashTransferReversal(input: {
  readonly status: CashTransferStatus;
  readonly amount: bigint;
  readonly toBalance: bigint;
}): CashTransferReversalIssue | null {
  if (input.status === "reversed") return "ALREADY_REVERSED";
  if (input.toBalance < input.amount) return "INSUFFICIENT_THIRD_PARTY_FUNDS";
  return null;
}

/** Papel de cada movimiento del asiento de un traspaso; la API lo resuelve a la cuenta del libro. */
export type CashTransferLineRole =
  "destination_cash" | "source_cash" | "fees_payable" | "fee_income";

export interface CashTransferEntryPlan {
  readonly role: CashTransferLineRole;
  /** `2.7` y `4.1` son fijas; las cajas se resuelven con `cashAccountLedgerCode` de la caja elegida. */
  readonly ledgerCode: "2.7" | "4.1" | null;
  readonly direction: "debit" | "credit";
  readonly amount: bigint;
}

/**
 * Movimientos del asiento de un traspaso, balanceados. Un depósito o un traspaso entre cajas: Debe la caja de
 * destino, Haber la de origen. El **retiro de fondos propios** (asiento E) suma, si reconoce honorarios, Debe `2.7`
 * y Haber `4.1` por esos honorarios (los honorarios son ingreso recién al retirarlos, D47.6): CO-03 retira 3.805.000
 * con 3.000.000 de honorarios; CO-04, 3.000.000 con 3.000.000.
 */
export function planCashTransferEntries(input: {
  readonly kind: CashTransferKind;
  readonly amount: bigint;
  readonly feesRecognizedAmount: bigint;
}): CashTransferEntryPlan[] {
  if (input.amount <= 0n) throw new RangeError("El monto del traspaso debe ser mayor a cero");
  if (input.feesRecognizedAmount < 0n || input.feesRecognizedAmount > input.amount) {
    throw new RangeError("Los honorarios no pueden superar el monto del traspaso");
  }
  if (input.kind !== "own_funds_withdrawal" && input.feesRecognizedAmount !== 0n) {
    throw new RangeError("Solo el retiro de fondos propios reconoce honorarios");
  }
  const plan: CashTransferEntryPlan[] = [
    { role: "destination_cash", ledgerCode: null, direction: "debit", amount: input.amount },
    { role: "source_cash", ledgerCode: null, direction: "credit", amount: input.amount },
  ];
  if (input.feesRecognizedAmount > 0n) {
    plan.push(
      {
        role: "fees_payable",
        ledgerCode: "2.7",
        direction: "debit",
        amount: input.feesRecognizedAmount,
      },
      {
        role: "fee_income",
        ledgerCode: "4.1",
        direction: "credit",
        amount: input.feesRecognizedAmount,
      },
    );
  }
  return plan;
}

const IdSchema = z.uuid("El identificador no es válido");

/** Clave idempotente de la reversa de un traspaso (`cash_transfer:<id>:reversal`). */
export function cashTransferReversalKey(transferId: string): string {
  return `${ledgerIdempotencyKey.cashTransfer(IdSchema.parse(transferId))}:reversal`;
}
