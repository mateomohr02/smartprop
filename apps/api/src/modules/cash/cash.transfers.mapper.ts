import {
  COVERAGE_LIABILITY_CODES,
  type CashTransferAccountRefDto,
  type CashTransferDto,
  type CoverageCurrencyDto,
  type CoverageResult,
} from "@smartprop/shared";
import type {
  CashTransferRow,
  CoverageSnapshot,
} from "../../db/repositories/management/cash-transfers.repository.js";

/** Filas -> DTOs de traspasos y cobertura (lista blanca: sin `tenantId`, sin ids de asientos, sin la clave de idempotencia ni el `requestHash`). */

function accountRef(row: CashTransferRow, side: "from" | "to"): CashTransferAccountRefDto {
  return side === "from"
    ? {
        id: row.fromCashAccountId,
        name: row.fromName,
        kind: row.fromKind,
        custody: row.fromCustody,
      }
    : { id: row.toCashAccountId, name: row.toName, kind: row.toKind, custody: row.toCustody };
}

export function toCashTransferDto(row: CashTransferRow): CashTransferDto {
  return {
    id: row.id,
    kind: row.kind,
    from: accountRef(row, "from"),
    to: accountRef(row, "to"),
    currency: row.currency,
    amount: Number(row.amount),
    feesRecognizedAmount: Number(row.feesRecognizedAmount),
    ownFundsAmount: Number(row.amount - row.feesRecognizedAmount),
    occurredOn: row.occurredOn,
    reference: row.reference,
    status: row.status,
    reversedAt: row.reversedAt ? row.reversedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Cobertura de una moneda: los totales salen de `computeCoverage` y las cajas y pasivos, de la misma foto. */
export function toCoverageCurrencyDto(
  snapshot: CoverageSnapshot,
  result: CoverageResult,
): CoverageCurrencyDto {
  return {
    currency: snapshot.currency,
    cashAccounts: snapshot.cashAccounts.map((account) => ({
      id: account.id,
      name: account.name,
      kind: account.kind,
      custody: "third_party" as const,
      balance: Number(account.balance),
    })),
    thirdPartyCash: Number(result.thirdPartyCash),
    liabilities: COVERAGE_LIABILITY_CODES.map((code) => ({
      code,
      amount: Number(result.liabilities[code]),
    })),
    liabilitiesTotal: Number(result.liabilitiesTotal),
    surplus: Number(result.surplus),
    covered: result.covered,
    deficit: Number(result.deficit),
    feesToWithdraw: Number(result.feesToWithdraw),
    ownFundsInCash: Number(result.ownFundsInCash),
    withdrawable: Number(result.withdrawable),
  };
}
