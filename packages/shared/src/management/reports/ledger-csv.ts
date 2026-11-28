import { z } from "zod";
import { LedgerAccountCodeSchema } from "../../enums/management/ledger-account-code.enum.js";
import { LedgerDirectionSchema } from "../../enums/management/ledger-direction.enum.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { ReversalReasonCodeSchema } from "../../enums/management/ledger-reversal-reason.enum.js";
import { LedgerSourceTypeSchema } from "../../enums/management/ledger-source-type.enum.js";
import { LedgerTransactionKindSchema } from "../../enums/management/ledger-transaction-kind.enum.js";
import type { ManagementCurrency } from "../../enums/management/ledger-currency.enum.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema } from "../money/amount.js";
import { csvAmountCell, type CsvColumn } from "./csv.js";

/**
 * Libro diario en CSV para el contador (`GET /reports/ledger.csv?from&to`, FUN-31, SEC-32). Una fila por **movimiento**
 * (`LedgerEntry`) de las transacciones del rango, ordenadas por día, transacción y `lineNo`. Con las columnas
 * `debe` y `haber` en importes decimales, la suma de cada columna por moneda coincide (INV-01) y el balance de
 * comprobación se reconstruye agrupando por cuenta (`ledgerCsvTrialBalance`).
 *
 * El texto que arma el servidor al leer (`accountLabel`, p. ej. «Propietario – a pagar · García») lleva datos
 * personales y se neutraliza con `csvSafeCell` como toda celda de texto. El libro no guarda texto libre: la
 * descripción nunca sale de acá.
 */

/** Una fila del libro diario: un movimiento con los datos de su transacción. */
export const LedgerCsvRowSchema = z.object({
  occurredOn: LocalDaySchema,
  transactionId: z.uuid(),
  lineNo: z.number().int().min(1),
  kind: LedgerTransactionKindSchema,
  sourceType: LedgerSourceTypeSchema,
  sourceId: z.uuid(),
  accountCode: LedgerAccountCodeSchema,
  /** Nombre de la cuenta con su sub-cuenta (persona, contrato o caja), armado al leer. */
  accountLabel: z.string().min(1),
  currency: ManagementCurrencySchema,
  direction: LedgerDirectionSchema,
  /** Importe del movimiento en la unidad mínima; siempre positivo. */
  amount: AmountSchema,
  /** Si la transacción es una reversa: la que revierte. */
  reversesTransactionId: z.uuid().nullable(),
  reasonCode: ReversalReasonCodeSchema.nullable(),
});
export type LedgerCsvRow = z.infer<typeof LedgerCsvRowSchema>;

/** Columnas del libro diario, en este orden (el encabezado va en español, sin acentos para las planillas). */
export const LEDGER_CSV_COLUMNS: readonly CsvColumn<LedgerCsvRow>[] = [
  { header: "fecha", cell: (r) => r.occurredOn },
  { header: "asiento", cell: (r) => r.transactionId },
  { header: "linea", cell: (r) => r.lineNo },
  { header: "tipo", cell: (r) => r.kind },
  { header: "origen", cell: (r) => r.sourceType },
  { header: "origen_id", cell: (r) => r.sourceId },
  { header: "cuenta", cell: (r) => r.accountCode },
  { header: "descripcion_cuenta", cell: (r) => r.accountLabel },
  { header: "moneda", cell: (r) => r.currency },
  { header: "debe", cell: (r) => (r.direction === "debit" ? csvAmountCell(r.amount) : null) },
  { header: "haber", cell: (r) => (r.direction === "credit" ? csvAmountCell(r.amount) : null) },
  { header: "revierte", cell: (r) => r.reversesTransactionId },
  { header: "motivo", cell: (r) => r.reasonCode },
];

export interface LedgerCsvCurrencyTotals {
  readonly currency: ManagementCurrency;
  readonly debit: bigint;
  readonly credit: bigint;
  readonly balanced: boolean;
}

/** Suma de `debe` y de `haber` por moneda de las filas exportadas; `balanced` si coinciden (INV-01, FUN-31). */
export function summarizeLedgerCsvRows(rows: readonly LedgerCsvRow[]): LedgerCsvCurrencyTotals[] {
  const totals = new Map<ManagementCurrency, { debit: bigint; credit: bigint }>();
  for (const row of rows) {
    const acc = totals.get(row.currency) ?? { debit: 0n, credit: 0n };
    if (row.direction === "debit") acc.debit += BigInt(row.amount);
    else acc.credit += BigInt(row.amount);
    totals.set(row.currency, acc);
  }
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([currency, t]) => ({ currency, ...t, balanced: t.debit === t.credit }));
}

export interface LedgerCsvTrialBalanceRow {
  readonly accountCode: string;
  readonly accountLabel: string;
  readonly currency: ManagementCurrency;
  readonly debit: bigint;
  readonly credit: bigint;
  /** `debit − credit`; positivo = saldo deudor. */
  readonly net: bigint;
}

/**
 * Reconstruye el balance de comprobación del rango a partir de las filas del CSV: el débito, el crédito y el neto
 * por cuenta y moneda, ordenados por código, descripción y moneda. Es lo que el contador hace con la planilla.
 */
export function ledgerCsvTrialBalance(rows: readonly LedgerCsvRow[]): LedgerCsvTrialBalanceRow[] {
  const map = new Map<string, { row: LedgerCsvRow; debit: bigint; credit: bigint }>();
  for (const row of rows) {
    const key = `${row.accountCode}\u0000${row.accountLabel}\u0000${row.currency}`;
    const acc = map.get(key) ?? { row, debit: 0n, credit: 0n };
    if (row.direction === "debit") acc.debit += BigInt(row.amount);
    else acc.credit += BigInt(row.amount);
    map.set(key, acc);
  }
  return [...map.values()]
    .map(({ row, debit, credit }) => ({
      accountCode: row.accountCode,
      accountLabel: row.accountLabel,
      currency: row.currency,
      debit,
      credit,
      net: debit - credit,
    }))
    .sort(
      (a, b) =>
        (a.accountCode < b.accountCode ? -1 : a.accountCode > b.accountCode ? 1 : 0) ||
        (a.accountLabel < b.accountLabel ? -1 : a.accountLabel > b.accountLabel ? 1 : 0) ||
        (a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0),
    );
}
