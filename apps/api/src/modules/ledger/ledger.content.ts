import type {
  LedgerDirection,
  LedgerSourceType,
  LedgerTransactionKind,
  ManagementCurrency,
  ReversalReasonCode,
} from "@smartprop/shared";

/** Un movimiento tal como se compara y se invierte: sin numero de linea (el orden no es parte del contenido). */
export interface EntryShape {
  accountId: string;
  direction: LedgerDirection;
  amount: bigint;
  currency: ManagementCurrency;
}

/**
 * Lo que identifica el CONTENIDO de un asiento para la idempotencia (modelo-datos §8.3.1): que operacion es, de que entidad
 * viene, a que transaccion revierte y con que movimientos. Quedan fuera `occurredOn` y `createdBy`: un reintento (de red o de
 * un job) puede llegar otro dia o de otro usuario y sigue siendo el mismo asiento; si cambiara el dia, devolver 409 haria
 * fallar un reintento legitimo.
 */
export interface ContentShape {
  kind: LedgerTransactionKind;
  sourceType: LedgerSourceType;
  sourceId: string;
  reversesTransactionId: string | null;
  reasonCode: ReversalReasonCode | null;
  entries: readonly EntryShape[];
}

function entryKey(entry: EntryShape): string {
  return `${entry.accountId}|${entry.direction}|${entry.amount.toString()}|${entry.currency}`;
}

/** Los movimientos como multiconjunto: el mismo asiento con las lineas en otro orden es el mismo contenido. */
export function canonicalEntries(entries: readonly EntryShape[]): string[] {
  return entries.map(entryKey).sort();
}

export function sameContent(a: ContentShape, b: ContentShape): boolean {
  if (
    a.kind !== b.kind ||
    a.sourceType !== b.sourceType ||
    a.sourceId !== b.sourceId ||
    a.reversesTransactionId !== b.reversesTransactionId ||
    a.reasonCode !== b.reasonCode ||
    a.entries.length !== b.entries.length
  ) {
    return false;
  }
  const left = canonicalEntries(a.entries);
  const right = canonicalEntries(b.entries);
  return left.every((value, index) => value === right[index]);
}

/** Los mismos movimientos con el lado invertido (la reversa, L22): cada debito pasa a credito y al reves. */
export function invertEntries(entries: readonly EntryShape[]): EntryShape[] {
  return entries.map((entry) => ({
    accountId: entry.accountId,
    direction: entry.direction === "debit" ? "credit" : "debit",
    amount: entry.amount,
    currency: entry.currency,
  }));
}
