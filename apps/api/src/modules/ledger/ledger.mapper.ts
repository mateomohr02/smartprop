import {
  LEDGER_ACCOUNT_META,
  type LedgerAccountDto,
  type LedgerEntryDto,
  type LedgerLineDto,
  type LedgerTransactionDto,
} from "@smartprop/shared";
import type {
  LedgerAccountRow,
  LedgerEntryRow,
  LedgerLineRow,
  LedgerTransactionRow,
} from "../../db/repositories/management/ledger.repository.js";
import { LedgerInputError } from "./ledger.errors.js";

/**
 * Filas del libro -> DTOs de `packages/shared`. Lista blanca de campos: ningun DTO lleva `tenantId`, `txid` ni la clave de
 * idempotencia. Los montos salen de `bigint` a `number` solo aca, y solo si caben en un entero seguro de JavaScript (los
 * topes de la gestion garantizan que un monto de movimiento cabe; un total acumulado enorme lanza en lugar de perder precision).
 */

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

export function toDtoAmount(value: bigint | string): number {
  const big = typeof value === "bigint" ? value : BigInt(value);
  if (big > MAX_SAFE || big < -MAX_SAFE) {
    throw new LedgerInputError("el importe no cabe en un entero seguro");
  }
  return Number(big);
}

/** Texto de la persona, el contrato o la caja de una sub-cuenta, por ID de cuenta (se arma al leer; no se persiste). */
export type SubjectLabels = ReadonlyMap<string, string>;

export function toAccountDto(row: LedgerAccountRow, labels: SubjectLabels): LedgerAccountDto {
  return {
    id: row.id,
    code: row.code,
    name: LEDGER_ACCOUNT_META[row.code].name,
    type: row.type,
    normalBalance: row.normalBalance,
    currency: row.currency,
    personId: row.personId,
    contractId: row.contractId,
    cashAccountId: row.cashAccountId,
    subjectLabel: labels.get(row.id) ?? null,
    isActive: row.isActive,
  };
}

export function toTransactionDto(input: {
  row: LedgerTransactionRow;
  entries: readonly LedgerEntryRow[];
  accounts: ReadonlyMap<string, LedgerAccountDto>;
  reversedByTransactionId: string | null;
}): LedgerTransactionDto {
  const { row, entries, accounts, reversedByTransactionId } = input;
  return {
    id: row.id,
    kind: row.kind,
    occurredOn: row.occurredOn,
    source: { type: row.sourceType, id: row.sourceId },
    reversesTransactionId: row.reversesTransactionId,
    reversedByTransactionId,
    reasonCode: row.reasonCode,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    entries: entries.map((entry): LedgerEntryDto => {
      const account = accounts.get(entry.accountId);
      if (!account) throw new LedgerInputError("un movimiento apunta a una cuenta que no se ve");
      return {
        lineNo: entry.lineNo,
        account,
        direction: entry.direction,
        amount: toDtoAmount(entry.amount),
        currency: entry.currency,
      };
    }),
  };
}

export function toLineDto(row: LedgerLineRow): LedgerLineDto {
  return {
    transactionId: row.transactionId,
    lineNo: row.lineNo,
    occurredOn: row.occurredOn,
    kind: row.kind,
    source: { type: row.sourceType, id: row.sourceId },
    direction: row.direction,
    amount: toDtoAmount(row.amount),
    currency: row.currency,
    createdAt: row.createdAt.toISOString(),
  };
}
