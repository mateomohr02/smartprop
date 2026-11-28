import type {
  LedgerAccountCode,
  LedgerDirection,
  LedgerSourceType,
  LedgerTransactionKind,
} from "@smartprop/shared";

/**
 * Etiqueta de cada fila de una cuenta corriente (GM4-07). Funcion PURA: el libro no guarda texto, asi que se arma al leer con el
 * origen del asiento (`source`), el tipo de asiento, el lado y la cuenta. Sin datos personales: solo el periodo de la cuota y el
 * numero de recibo. Una reversa invierte el lado del asiento original; la etiqueta se arma con el lado ORIGINAL y dice «Reversa».
 *
 * Cuenta corriente del inquilino (`1.4`): «Cuota 08/2026» (Debe), «Cobro R 0001-00000123» (Haber), «Punitorios del cobro R ...» (Debe).
 * Cuenta corriente del propietario: `2.2` «Cobro R ...» (baja la renta devengada) y `2.1` «Cobro R ... (con punitorios, neto de
 * honorarios)» (lo que se le debe, ya sin los honorarios de la inmobiliaria: una sola partida por cobro, O-44).
 */

export interface StatementLabelLine {
  kind: LedgerTransactionKind;
  source: { type: LedgerSourceType; id: string };
  direction: LedgerDirection;
}

/** Lo que el libro no sabe y la lectura une: periodo de cuota, recibo de cobro y partes del propietario. */
export interface StatementLabelContext {
  /** ID de cuota -> periodo (`YYYY-MM-DD`, dia 1). */
  installmentPeriods: ReadonlyMap<string, string>;
  /** ID de cobro -> numero impreso del recibo (`R 0001-00000123`). */
  receipts: ReadonlyMap<string, string>;
  /** Cuenta corriente del propietario: ID de cobro -> que tuvo en ese cobro. Vacio en la del inquilino. */
  ownerShares: ReadonlyMap<string, { hasFee: boolean; hasLateFee: boolean }>;
}

export const MAX_LABEL_LENGTH = 120;

/** Tipo de asiento original que corresponde al origen de una reversa. */
const ORIGINAL_KIND: Record<LedgerSourceType, LedgerTransactionKind> = {
  installment: "installment_issue",
  lease_payment: "lease_payment",
  expense: "expense_register",
  owner_settlement: "settlement_payment",
  cash_transfer: "cash_transfer",
  lease_contract: "deposit_received",
  import_job: "opening_balance",
};

const FIXED: Partial<Record<LedgerTransactionKind, readonly [string, string]>> = {
  expense_register: ["Gasto", "Reversa del gasto"],
  expense_payment: ["Pago de gasto", "Reversa del pago de gasto"],
  settlement_payment: ["Liquidación", "Reversa de la liquidación"],
  cash_transfer: ["Traspaso", "Reversa del traspaso"],
  deposit_received: ["Depósito en garantía", "Reversa del depósito en garantía"],
  deposit_returned: ["Devolución del depósito", "Reversa de la devolución del depósito"],
  opening_balance: ["Saldo inicial", "Reversa del saldo inicial"],
};

/** `2026-08-01` -> `08/2026`; `null` si no es un periodo. */
export function formatPeriod(periodMonth: string | undefined): string | null {
  const match = periodMonth ? /^(\d{4})-(\d{2})-\d{2}$/.exec(periodMonth) : null;
  return match ? `${match[2]}/${match[1]}` : null;
}

function installmentLabel(
  line: StatementLabelLine,
  context: StatementLabelContext,
): readonly [string, string] {
  const period = formatPeriod(context.installmentPeriods.get(line.source.id));
  return period
    ? [`Cuota ${period}`, `Reversa de la cuota ${period}`]
    : ["Cuota", "Reversa de la cuota"];
}

function paymentLabel(
  line: StatementLabelLine,
  originalDirection: LedgerDirection,
  code: LedgerAccountCode,
  context: StatementLabelContext,
): readonly [string, string] {
  const receipt = context.receipts.get(line.source.id);
  const payment = receipt ? `cobro ${receipt}` : "cobro";
  // Cuenta del inquilino: el Debe de un cobro es el punitorio que se le carga; el Haber, lo que pago.
  if (code === "1.4" && originalDirection === "debit") {
    return [`Punitorios del ${payment}`, `Reversa de punitorios del ${payment}`];
  }
  const share = context.ownerShares.get(line.source.id);
  const details: string[] = [];
  if (code === "2.1" && share?.hasLateFee) details.push("con punitorios");
  if (code === "2.1" && share?.hasFee) details.push("neto de honorarios");
  const suffix = details.length > 0 ? ` (${details.join(", ")})` : "";
  return [`Cobro${receipt ? ` ${receipt}` : ""}${suffix}`, `Reversa del ${payment}${suffix}`];
}

/** Etiqueta de una fila del extracto de la cuenta `code`. Nunca vacia y de hasta `MAX_LABEL_LENGTH` caracteres. */
export function statementLineLabel(
  line: StatementLabelLine,
  code: LedgerAccountCode,
  context: StatementLabelContext,
): string {
  const isReversal = line.kind === "reversal";
  const kind = isReversal ? ORIGINAL_KIND[line.source.type] : line.kind;
  // La reversa tiene el lado invertido: con el lado original se sabe a que movimiento del asiento B corresponde.
  const originalDirection: LedgerDirection = isReversal
    ? line.direction === "debit"
      ? "credit"
      : "debit"
    : line.direction;

  let pair: readonly [string, string];
  if (kind === "installment_issue") pair = installmentLabel(line, context);
  else if (kind === "lease_payment") pair = paymentLabel(line, originalDirection, code, context);
  else pair = FIXED[kind] ?? ["Movimiento", "Reversa de un movimiento"];

  return (isReversal ? pair[1] : pair[0]).slice(0, MAX_LABEL_LENGTH);
}
