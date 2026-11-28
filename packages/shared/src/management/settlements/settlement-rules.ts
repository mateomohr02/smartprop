import type { ErrorCode } from "../../enums/error-code.enum.js";
import type { CashCustody } from "../../enums/management/ledger-cash-account.enum.js";
import {
  MANAGEMENT_CURRENCIES,
  type ManagementCurrency,
} from "../../enums/management/ledger-currency.enum.js";
import type { OwnerShareKind } from "../../enums/management/payment.enums.js";
import type {
  SettlementExcludableReferenceType,
  SettlementLineKind,
  SettlementLineReferenceType,
  SettlementStatus,
} from "../../enums/management/settlement.enums.js";
import { isLocalDay, type LocalDay } from "../common/local-day.js";
import { ledgerIdempotencyKey } from "../ledger/idempotency-keys.js";
import { MAX_MANAGEMENT_AMOUNT_BIGINT } from "../money/amount.js";
import { z } from "zod";

/**
 * Cálculo de la liquidación a un propietario (I9, L18, modelo-datos §8.3.7, casos de oro CO-04 y CO-03). **Funciones
 * puras y determinísticas** sobre `bigint` (centavos): no leen el reloj ni la base. La API (servicio `settlements`),
 * el panel (vista previa del borrador) y las pruebas de los casos de oro usan **estas mismas funciones**.
 *
 * Una liquidación es **una foto por propietario y moneda**. Reúne, hasta la fecha de corte:
 *
 * - las partes de cobros sin liquidar (`PaymentOwnerShare`): línea `collection` (o `reversal` si es la parte negativa
 *   de un cobro ya liquidado revertido, L22-07), línea `late_fee` si el contrato le asigna los punitorios (sin
 *   honorarios sobre ellos) y línea `fee` con los honorarios en **negativo**;
 * - las partes de gastos sin liquidar (`ExpenseOwnerShare`): línea `expense` en **negativo**;
 * - el arrastre de liquidaciones anteriores cerradas con neto negativo (línea `carryover`, en negativo, L18-18).
 *
 * Todas las líneas llevan el importe **con signo**: `neto = Σ importes`, que es
 * `bruto + punitorios − honorarios − gastos + arrastre` de las columnas de `OwnerSettlement`. El neto puede ser
 * negativo (el propietario le debe a la inmobiliaria): se cierra sin transferencia y se arrastra a la próxima.
 */

/** Error de una regla de negocio de las liquidaciones; `code` ya está registrado en `ERROR_CODES`. */
export type SettlementRuleErrorCode = Extract<
  ErrorCode,
  | "NOTHING_TO_LIQUIDATE"
  | "INVALID_TRANSITION"
  | "SETTLEMENT_NOT_PAYABLE"
  | "INSUFFICIENT_THIRD_PARTY_FUNDS"
  | "CURRENCY_MISMATCH"
  | "CASH_ACCOUNT_CUSTODY_INVALID"
>;

// ---------------------------------------------------------------------------------------------------------------
// Entradas
// ---------------------------------------------------------------------------------------------------------------

/** Parte de un cobro (`PaymentOwnerShare`) todavía sin liquidar y no anulada. Importes con el signo de su tipo. */
export interface SettlementPaymentItem {
  /** Id del `PaymentOwnerShare`. */
  readonly id: string;
  readonly kind: OwnerShareKind;
  readonly currency: ManagementCurrency;
  readonly contractId: string;
  readonly propertyId: string;
  /** Mes de la cuota a la que se imputó, para ordenar y rotular el PDF; `null` si el cobro abarca varias. */
  readonly periodMonth: LocalDay | null;
  /** Día en que se cobró (`LeasePayment.receivedOn`): entra si es ≤ la fecha de corte. */
  readonly occurredOn: LocalDay;
  /** `collection`: ≥ 0. `reversal`: ≤ 0. */
  readonly grossAmount: bigint;
  /** Punitorios asignados al propietario (0 si van a la inmobiliaria). Mismo signo que `grossAmount`. */
  readonly lateFeeAmount: bigint;
  /** Honorarios retenidos. `collection`: ≥ 0. `reversal`: ≤ 0 (se devuelven). */
  readonly feeAmount: bigint;
}

/** Parte de un gasto (`ExpenseOwnerShare`) todavía sin liquidar y no anulada. */
export interface SettlementExpenseItem {
  /** Id del `ExpenseOwnerShare`. */
  readonly id: string;
  readonly currency: ManagementCurrency;
  readonly contractId: string | null;
  readonly propertyId: string | null;
  /** Día del gasto (`Expense.incurredOn`): entra si es ≤ la fecha de corte. */
  readonly occurredOn: LocalDay;
  /** Siempre positivo; la línea sale en negativo. */
  readonly amount: bigint;
}

/**
 * Resultado negativo de una liquidación anterior cerrada sin transferencia y todavía no arrastrada
 * (`carriedIntoSettlementId` nulo). `netAmount` es **≤ 0**: un neto positivo se paga, no se arrastra.
 */
export interface SettlementCarryoverItem {
  /** Id de la `OwnerSettlement` anterior. */
  readonly settlementId: string;
  readonly currency: ManagementCurrency;
  readonly netAmount: bigint;
}

export interface SettlementItemRef {
  readonly referenceType: SettlementExcludableReferenceType;
  readonly referenceId: string;
}

export interface ComputeSettlementInput {
  readonly currency: ManagementCurrency;
  /** Se incluye lo cobrado y lo gastado hasta este día (en `Tenant.timezone`). */
  readonly cutoffDate: LocalDay;
  readonly payments: readonly SettlementPaymentItem[];
  readonly expenses: readonly SettlementExpenseItem[];
  readonly carryovers?: readonly SettlementCarryoverItem[] | undefined;
  /** Ítems que el usuario sacó del borrador para dejarlos para después (L18-04). */
  readonly excluded?: readonly SettlementItemRef[] | undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Salidas
// ---------------------------------------------------------------------------------------------------------------

/** Una línea de la liquidación (`SettlementLine`), con el importe **con signo**. `position` empieza en 1. */
export interface SettlementLineResult {
  readonly position: number;
  readonly kind: SettlementLineKind;
  readonly referenceType: SettlementLineReferenceType;
  readonly referenceId: string;
  readonly contractId: string | null;
  readonly propertyId: string | null;
  readonly periodMonth: LocalDay | null;
  /** Distinto de cero. */
  readonly amount: bigint;
}

/** Totales de `OwnerSettlement`. `net = gross + lateFee − fee − expense + carryover`. */
export interface SettlementTotals {
  /** Σ de las líneas `collection` y `reversal`. */
  readonly grossAmount: bigint;
  /** Σ de las líneas `late_fee`. */
  readonly lateFeeAmount: bigint;
  /** Honorarios retenidos: `−Σ` de las líneas `fee` (positivo; baja si hay devoluciones). */
  readonly feeAmount: bigint;
  /** Gastos: `−Σ` de las líneas `expense` (positivo). */
  readonly expenseAmount: bigint;
  /** Σ de las líneas `carryover` (≤ 0). */
  readonly carryoverAmount: bigint;
  /** Σ de todas las líneas. Puede ser negativo. */
  readonly netAmount: bigint;
}

export interface SettlementComputation {
  readonly currency: ManagementCurrency;
  readonly cutoffDate: LocalDay;
  readonly lines: readonly SettlementLineResult[];
  readonly totals: SettlementTotals;
  /** Partes que entran (se marcan con la liquidación al emitir). */
  readonly included: {
    readonly paymentShareIds: readonly string[];
    readonly expenseShareIds: readonly string[];
  };
  /** Partes dentro de la fecha de corte que el usuario excluyó: quedan libres para la próxima. */
  readonly excluded: {
    readonly paymentShareIds: readonly string[];
    readonly expenseShareIds: readonly string[];
  };
  /** Partes posteriores a la fecha de corte: quedan para otra liquidación. */
  readonly afterCutoff: {
    readonly paymentShareIds: readonly string[];
    readonly expenseShareIds: readonly string[];
  };
  /** Liquidaciones anteriores cuyo resultado se arrastra acá (todas, también las de neto cero). */
  readonly carriedSettlementIds: readonly string[];
  /**
   * `true` si hay al menos un cobro o un gasto para liquidar. Un arrastre solo no alcanza: sin nada nuevo la API
   * responde 422 `NOTHING_TO_LIQUIDATE` (L18-02).
   */
  readonly hasItems: boolean;
  /** `'pay'` si el neto es positivo (se transfiere); `'close'` si es cero o negativo (cierra sin transferencia). */
  readonly outcome: "pay" | "close";
}

// ---------------------------------------------------------------------------------------------------------------
// Cálculo
// ---------------------------------------------------------------------------------------------------------------

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assertAmount(value: bigint, label: string): void {
  if (typeof value !== "bigint") throw new TypeError(`${label} debe ser un bigint`);
  if (value > MAX_MANAGEMENT_AMOUNT_BIGINT || value < -MAX_MANAGEMENT_AMOUNT_BIGINT) {
    throw new RangeError(`${label} supera el tope de la gestión`);
  }
}

function assertPaymentItem(item: SettlementPaymentItem): void {
  assertAmount(item.grossAmount, "El bruto");
  assertAmount(item.lateFeeAmount, "Los punitorios");
  assertAmount(item.feeAmount, "Los honorarios");
  if (!isLocalDay(item.occurredOn)) throw new RangeError("La fecha del cobro no es válida");
  const signs = [item.grossAmount, item.lateFeeAmount, item.feeAmount];
  const wrongSign =
    item.kind === "collection" ? signs.some((s) => s < 0n) : signs.some((s) => s > 0n);
  if (wrongSign) {
    throw new RangeError("El signo de los importes no corresponde al tipo de parte del cobro");
  }
}

function assertExpenseItem(item: SettlementExpenseItem): void {
  assertAmount(item.amount, "El gasto");
  if (item.amount <= 0n) throw new RangeError("La parte de un gasto debe ser mayor a cero");
  if (!isLocalDay(item.occurredOn)) throw new RangeError("La fecha del gasto no es válida");
}

function assertCarryover(item: SettlementCarryoverItem): void {
  assertAmount(item.netAmount, "El arrastre");
  if (item.netAmount > 0n) {
    throw new RangeError("Solo se arrastra un resultado negativo o cero: uno positivo se paga");
  }
}

function assertUnique(ids: readonly string[], label: string): void {
  if (new Set(ids).size !== ids.length) throw new RangeError(`${label} tiene ids repetidos`);
}

/**
 * Totales de una lista de líneas (columnas de `OwnerSettlement`). Es la verificación que repite el servicio al
 * emitir y que usan las pruebas: los totales **salen de las líneas**, nunca se guardan por separado.
 */
export function settlementTotalsFromLines(
  lines: readonly Pick<SettlementLineResult, "kind" | "amount">[],
): SettlementTotals {
  let gross = 0n;
  let lateFee = 0n;
  let fee = 0n;
  let expense = 0n;
  let carryover = 0n;
  for (const line of lines) {
    switch (line.kind) {
      case "collection":
      case "reversal":
        gross += line.amount;
        break;
      case "late_fee":
        lateFee += line.amount;
        break;
      case "fee":
        fee -= line.amount;
        break;
      case "expense":
        expense -= line.amount;
        break;
      case "carryover":
        carryover += line.amount;
        break;
    }
  }
  return {
    grossAmount: gross,
    lateFeeAmount: lateFee,
    feeAmount: fee,
    expenseAmount: expense,
    carryoverAmount: carryover,
    netAmount: gross + lateFee - fee - expense + carryover,
  };
}

/**
 * Líneas y totales de la liquidación de **un propietario en una moneda** (L18-03, L18-06, L18-07, L18-17, L18-18,
 * L22-07). No toca los datos: recibe las partes ya leídas (sin liquidar y no anuladas) y devuelve qué entra, qué
 * queda para después y cuánto da el neto. Es **determinística**: el orden de entrada no cambia el resultado.
 *
 * Orden de las líneas (y `position`): cobros por inmueble, contrato, día y id (cada cobro con su `collection` o
 * `reversal`, su `late_fee` y su `fee` juntos); después los gastos por inmueble, día e id; al final el arrastre
 * por liquidación. Un importe en cero no genera línea.
 *
 * Lanza `RangeError` si algún ítem es de otra moneda, tiene ids repetidos, un signo que no corresponde a su tipo
 * o un importe fuera del tope; o si la fecha de corte no existe.
 */
export function computeSettlement(input: ComputeSettlementInput): SettlementComputation {
  if (!isLocalDay(input.cutoffDate)) throw new RangeError("La fecha de corte no es válida");
  const carryovers = input.carryovers ?? [];
  const excludedRefs = input.excluded ?? [];

  for (const item of [...input.payments, ...input.expenses, ...carryovers]) {
    if (item.currency !== input.currency) {
      throw new RangeError("Una liquidación no mezcla monedas: hay un ítem de otra moneda");
    }
  }
  input.payments.forEach(assertPaymentItem);
  input.expenses.forEach(assertExpenseItem);
  carryovers.forEach(assertCarryover);
  assertUnique(
    input.payments.map((p) => p.id),
    "Las partes de cobros",
  );
  assertUnique(
    input.expenses.map((e) => e.id),
    "Las partes de gastos",
  );
  assertUnique(
    carryovers.map((c) => c.settlementId),
    "Los arrastres",
  );

  const excludedKeys = new Set(excludedRefs.map((r) => `${r.referenceType}:${r.referenceId}`));
  const isExcluded = (type: SettlementExcludableReferenceType, id: string) =>
    excludedKeys.has(`${type}:${id}`);

  const afterCutoff = { paymentShareIds: [] as string[], expenseShareIds: [] as string[] };
  const excluded = { paymentShareIds: [] as string[], expenseShareIds: [] as string[] };
  const included = { paymentShareIds: [] as string[], expenseShareIds: [] as string[] };

  const payments: SettlementPaymentItem[] = [];
  for (const p of input.payments) {
    if (p.occurredOn > input.cutoffDate) afterCutoff.paymentShareIds.push(p.id);
    else if (isExcluded("payment_owner_share", p.id)) excluded.paymentShareIds.push(p.id);
    else payments.push(p);
  }
  const expenses: SettlementExpenseItem[] = [];
  for (const e of input.expenses) {
    if (e.occurredOn > input.cutoffDate) afterCutoff.expenseShareIds.push(e.id);
    else if (isExcluded("expense_owner_share", e.id)) excluded.expenseShareIds.push(e.id);
    else expenses.push(e);
  }

  payments.sort(
    (a, b) =>
      compareText(a.propertyId, b.propertyId) ||
      compareText(a.contractId, b.contractId) ||
      compareText(a.occurredOn, b.occurredOn) ||
      compareText(a.id, b.id),
  );
  expenses.sort(
    (a, b) =>
      compareText(a.propertyId ?? "", b.propertyId ?? "") ||
      compareText(a.occurredOn, b.occurredOn) ||
      compareText(a.id, b.id),
  );
  const carried = [...carryovers].sort((a, b) => compareText(a.settlementId, b.settlementId));

  const lines: SettlementLineResult[] = [];
  const push = (line: Omit<SettlementLineResult, "position">) => {
    if (line.amount === 0n) return;
    lines.push({ position: lines.length + 1, ...line });
  };

  for (const p of payments) {
    included.paymentShareIds.push(p.id);
    const base = {
      referenceType: "payment_owner_share" as const,
      referenceId: p.id,
      contractId: p.contractId,
      propertyId: p.propertyId,
      periodMonth: p.periodMonth,
    };
    push({
      ...base,
      kind: p.kind === "collection" ? "collection" : "reversal",
      amount: p.grossAmount,
    });
    push({ ...base, kind: "late_fee", amount: p.lateFeeAmount });
    push({ ...base, kind: "fee", amount: -p.feeAmount });
  }
  for (const e of expenses) {
    included.expenseShareIds.push(e.id);
    push({
      kind: "expense",
      referenceType: "expense_owner_share",
      referenceId: e.id,
      contractId: e.contractId,
      propertyId: e.propertyId,
      periodMonth: null,
      amount: -e.amount,
    });
  }
  for (const c of carried) {
    push({
      kind: "carryover",
      referenceType: "owner_settlement",
      referenceId: c.settlementId,
      contractId: null,
      propertyId: null,
      periodMonth: null,
      amount: c.netAmount,
    });
  }

  const totals = settlementTotalsFromLines(lines);
  return {
    currency: input.currency,
    cutoffDate: input.cutoffDate,
    lines,
    totals,
    included,
    excluded,
    afterCutoff,
    carriedSettlementIds: carried.map((c) => c.settlementId),
    hasItems: included.paymentShareIds.length + included.expenseShareIds.length > 0,
    outcome: totals.netAmount > 0n ? "pay" : "close",
  };
}

/** Entrada de `computeSettlementsByCurrency`: los ítems de un propietario, de cualquier moneda. */
export interface ComputeSettlementsByCurrencyInput {
  readonly cutoffDate: LocalDay;
  readonly payments: readonly SettlementPaymentItem[];
  readonly expenses: readonly SettlementExpenseItem[];
  readonly carryovers?: readonly SettlementCarryoverItem[] | undefined;
  readonly excluded?: readonly SettlementItemRef[] | undefined;
}

/**
 * Separa los ítems de un propietario por moneda y calcula **una liquidación por moneda** (una liquidación por
 * propietario y moneda; no hay conversión, O-4). Devuelve solo las monedas con ítems, en el orden de
 * `MANAGEMENT_CURRENCIES`.
 */
export function computeSettlementsByCurrency(
  input: ComputeSettlementsByCurrencyInput,
): SettlementComputation[] {
  const carryovers = input.carryovers ?? [];
  const result: SettlementComputation[] = [];
  for (const currency of MANAGEMENT_CURRENCIES) {
    const payments = input.payments.filter((p) => p.currency === currency);
    const expenses = input.expenses.filter((e) => e.currency === currency);
    const carry = carryovers.filter((c) => c.currency === currency);
    if (payments.length + expenses.length + carry.length === 0) continue;
    result.push(
      computeSettlement({
        currency,
        cutoffDate: input.cutoffDate,
        payments,
        expenses,
        carryovers: carry,
        excluded: input.excluded,
      }),
    );
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------------------------------------------

export type SettlementAction = "exclude" | "issue" | "pay" | "void" | "reverse_payment";

const ALLOWED_FROM: Record<SettlementAction, readonly SettlementStatus[]> = {
  exclude: ["draft"],
  issue: ["draft"],
  pay: ["issued"],
  void: ["draft", "issued"],
  reverse_payment: ["paid"],
};

/**
 * Transición permitida de la liquidación (L18, estados): editar exclusiones y emitir, solo desde `draft`; pagar,
 * solo desde `issued`; anular desde `draft` o `issued` (una `paid` se revierte primero, L18-20); revertir el pago,
 * solo desde `paid`. Devuelve `'INVALID_TRANSITION'` (409) o `null`.
 */
export function checkSettlementTransition(
  action: SettlementAction,
  status: SettlementStatus,
): "INVALID_TRANSITION" | null {
  return ALLOWED_FROM[action].includes(status) ? null : "INVALID_TRANSITION";
}

/**
 * Revertir el pago de una liquidación (L18-21, L22-12): solo desde `paid`. Una cerrada sin transferencia (neto ≤ 0)
 * cuyo resultado **ya se arrastró** a otra liquidación no se revierte (el arrastre se contaría dos veces):
 * 409 `INVALID_TRANSITION`.
 */
export function checkSettlementPaymentReversal(input: {
  readonly status: SettlementStatus;
  readonly carriedIntoSettlementId: string | null;
}): "INVALID_TRANSITION" | null {
  if (input.status !== "paid") return "INVALID_TRANSITION";
  if (input.carriedIntoSettlementId !== null) return "INVALID_TRANSITION";
  return null;
}

/**
 * Pago de una liquidación emitida (L18-14 a L18-17). Con neto positivo hace falta una caja de **terceros** de la
 * moneda de la liquidación, con saldo y con el saldo `2.1` del propietario que cubra el neto; con neto cero o
 * negativo se cierra sin transferencia (sin caja ni asiento) y el negativo se arrastra a la próxima.
 */
export function settlementPaymentKind(netAmount: bigint): "transfer" | "close" {
  return netAmount > 0n ? "transfer" : "close";
}

export type SettlementPaymentIssue = Extract<
  SettlementRuleErrorCode,
  | "INVALID_TRANSITION"
  | "CURRENCY_MISMATCH"
  | "CASH_ACCOUNT_CUSTODY_INVALID"
  | "INSUFFICIENT_THIRD_PARTY_FUNDS"
  | "SETTLEMENT_NOT_PAYABLE"
>;

/**
 * Valida el pago con transferencia y devuelve el **primer** problema o `null`, en el orden del diagrama L18:
 * estado (409), moneda (422), custodia (422), saldo de la caja (409 `INSUFFICIENT_THIRD_PARTY_FUNDS`) y saldo del
 * propietario (409 `SETTLEMENT_NOT_PAYABLE`). Pagar mueve la misma suma de `2.1` y de la caja de terceros: la
 * cobertura (INV-07) no cambia. `cashBalance` y `ownerPayableBalance` son los saldos a la fecha del pago.
 */
export function checkSettlementPayment(input: {
  readonly status: SettlementStatus;
  readonly currency: ManagementCurrency;
  readonly netAmount: bigint;
  readonly cashAccount: { readonly currency: ManagementCurrency; readonly custody: CashCustody };
  readonly cashBalance: bigint;
  readonly ownerPayableBalance: bigint;
}): SettlementPaymentIssue | null {
  if (checkSettlementTransition("pay", input.status) !== null) return "INVALID_TRANSITION";
  if (input.cashAccount.currency !== input.currency) return "CURRENCY_MISMATCH";
  if (input.cashAccount.custody !== "third_party") return "CASH_ACCOUNT_CUSTODY_INVALID";
  if (input.cashBalance < input.netAmount) return "INSUFFICIENT_THIRD_PARTY_FUNDS";
  if (input.ownerPayableBalance < input.netAmount) return "SETTLEMENT_NOT_PAYABLE";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Claves, rótulos y PDF
// ---------------------------------------------------------------------------------------------------------------

const IdSchema = z.uuid("El identificador no es válido");

/**
 * Clave idempotente del asiento D (pago de la liquidación). El **primer** pago usa la clave del diseño
 * (`settlement:<id>:pay`); si el pago se revirtió y la liquidación vuelve a `issued`, un **segundo** pago necesita
 * otra clave (`settlement:<id>:pay:2`, `:3`...): con la misma, el libro devolvería el asiento ya revertido en vez de
 * registrar el pago nuevo. `attempt` empieza en 1 y es la cantidad de pagos que tuvo la liquidación, revertidos
 * incluidos.
 */
export function settlementPayKey(settlementId: string, attempt = 1): string {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 99) {
    throw new RangeError("El intento de pago no es válido");
  }
  const base = ledgerIdempotencyKey.settlementPay(IdSchema.parse(settlementId));
  return attempt === 1 ? base : `${base}:${attempt}`;
}

/** Clave de la reversa del pago número `attempt` (`<clave del pago>:reversal`). */
export function settlementPayReversalKey(settlementId: string, attempt = 1): string {
  return `${settlementPayKey(settlementId, attempt)}:reversal`;
}

/** Leyenda del PDF de la liquidación (arquitectura «Gestión»): no es un comprobante fiscal. */
export const SETTLEMENT_PDF_LEGEND = "Liquidación de uso interno, no es un comprobante fiscal";

/** Marca del PDF de una liquidación anulada. */
export const SETTLEMENT_VOID_MARK = "ANULADA";

/** Rótulo de una liquidación emitida: «Liquidación 17» (cuentas corrientes y PDF). El borrador no tiene número. */
export function settlementLabel(number: number | null): string {
  if (number === null) return "Borrador de liquidación";
  if (!Number.isInteger(number) || number < 1) throw new RangeError("El número no es válido");
  return `Liquidación ${number}`;
}

/** Nombre del archivo del PDF de una liquidación emitida y del adjunto del email: `liquidacion-17.pdf`. */
export function settlementPdfFileName(number: number): string {
  if (!Number.isInteger(number) || number < 1) throw new RangeError("El número no es válido");
  return `liquidacion-${number}.pdf`;
}

export interface SettlementLineGroup<T> {
  /** `null` agrupa lo que no tiene inmueble (el arrastre). */
  readonly propertyId: string | null;
  readonly lines: readonly T[];
  /** Subtotal con signo del grupo. */
  readonly subtotal: bigint;
}

/**
 * Agrupa las líneas por inmueble para el PDF (L18-05: un propietario con varios contratos ve todo agrupado por
 * inmueble). Conserva el orden de `position` dentro de cada grupo y el orden de primera aparición entre grupos; el
 * grupo sin inmueble (arrastre) va al final.
 */
export function groupSettlementLinesByProperty<
  T extends {
    readonly propertyId: string | null;
    readonly amount: bigint;
    readonly position: number;
  },
>(lines: readonly T[]): SettlementLineGroup<T>[] {
  const sorted = [...lines].sort((a, b) => a.position - b.position);
  const groups = new Map<string | null, T[]>();
  for (const line of sorted) {
    const list = groups.get(line.propertyId) ?? [];
    list.push(line);
    groups.set(line.propertyId, list);
  }
  const result: SettlementLineGroup<T>[] = [...groups.entries()].map(([propertyId, list]) => ({
    propertyId,
    lines: list,
    subtotal: list.reduce((sum, l) => sum + l.amount, 0n),
  }));
  return [
    ...result.filter((g) => g.propertyId !== null),
    ...result.filter((g) => g.propertyId === null),
  ];
}
