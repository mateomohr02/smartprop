import type { LedgerDirection } from "../../enums/management/ledger-direction.enum.js";
import type { LedgerNormalBalance } from "../../enums/management/ledger-normal-balance.enum.js";

/**
 * Saldo de una cuenta (INV-04): suma de sus movimientos, nunca guardado a mano. Con saldo normal deudor es
 * `Σ débitos − Σ créditos`; con saldo normal acreedor, `Σ créditos − Σ débitos`. Puede ser negativo (p. ej.
 * tras una reversa). Es la misma cuenta que hace la vista `LedgerBalance`.
 */
export function accountBalance(
  normalBalance: LedgerNormalBalance,
  debitTotal: bigint,
  creditTotal: bigint,
): bigint {
  return normalBalance === "debit" ? debitTotal - creditTotal : creditTotal - debitTotal;
}

/** Cuánto cambia el saldo de una cuenta un movimiento: `+amount` si va del lado normal, `−amount` si no. */
export function entryEffectOnBalance(
  normalBalance: LedgerNormalBalance,
  direction: LedgerDirection,
  amount: bigint,
): bigint {
  return normalBalance === direction ? amount : -amount;
}

/**
 * Columnas del balance de comprobación: el saldo neto de la cuenta va a la columna del lado en que quedó.
 * `Σ debitBalance = Σ creditBalance` en cada moneda cuando el libro está balanceado (INV-01).
 */
export function trialBalanceColumns(
  debitTotal: bigint,
  creditTotal: bigint,
): { debitBalance: bigint; creditBalance: bigint } {
  const net = debitTotal - creditTotal;
  return net >= 0n
    ? { debitBalance: net, creditBalance: 0n }
    : { debitBalance: 0n, creditBalance: -net };
}
