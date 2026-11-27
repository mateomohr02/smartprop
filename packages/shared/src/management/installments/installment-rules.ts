import {
  INSTALLMENT_LINE_KINDS,
  type InstallmentLineKind,
  type InstallmentReviewReason,
  type InstallmentStatus,
} from "../../enums/management/installment.enums.js";
import type { ContractLineKind } from "../../enums/management/lease.enums.js";
import {
  addDaysToLocalDay,
  addMonthsToLocalDay,
  lastDayOfMonth,
  periodMonthOf,
} from "../common/calendar.js";
import { localDaysBetween, type LocalDay } from "../common/local-day.js";
import { MAX_MANAGEMENT_AMOUNT } from "../money/amount.js";
import { splitByShares, type ShareInput } from "../money/split.js";

/**
 * Reglas de las cuotas (I5, L15, modelo-datos §8.3.5). Funciones puras: «hoy» llega como argumento (el `Clock` se
 * inyecta en la API y el día local sale de `Tenant.timezone`) y nada lee la base. Las usan el job
 * `installments-generate`, el servicio de cuotas y las pruebas de los casos de oro.
 */

// ---------------------------------------------------------------------------------------------------------------
// Líneas
// ---------------------------------------------------------------------------------------------------------------

/** Máximo de líneas de una cuota: el alquiler, hasta 30 cargos programados y los reintegros de gastos. */
export const MAX_INSTALLMENT_LINES = 50;

/** Descripción de la línea de alquiler que genera el contrato (la de los demás sale del cargo programado). */
export const RENT_LINE_DESCRIPTION = "Alquiler";

/** Lugar de cada tipo en una cuota y en la imputación de un cobro (D48 O-9): alquiler, expensas, servicios, cargos. */
export function installmentLineKindOrder(kind: InstallmentLineKind): number {
  return INSTALLMENT_LINE_KINDS.indexOf(kind);
}

/**
 * Signo de una línea (`CHECK` de la base): un `discount` es **negativo** (≤ −1) y las demás positivas (≥ 1). Un
 * cargo programado guarda el descuento en positivo (`ContractLineTemplate`); la línea de la cuota, con signo.
 */
export function isValidInstallmentLineAmount(kind: InstallmentLineKind, amount: number): boolean {
  if (!Number.isSafeInteger(amount) || Math.abs(amount) > MAX_MANAGEMENT_AMOUNT) return false;
  return kind === "discount" ? amount <= -1 : amount >= 1;
}

/** Pasa el monto positivo de un cargo programado al monto con signo de la línea (`discount` → negativo). */
export function signedLineAmount(kind: InstallmentLineKind, magnitude: number): number {
  if (!Number.isSafeInteger(magnitude) || magnitude < 1 || magnitude > MAX_MANAGEMENT_AMOUNT) {
    throw new RangeError("El monto del cargo no es válido");
  }
  return kind === "discount" ? -magnitude : magnitude;
}

/** Total de una cuota: Σ de las líneas con signo (descuentos incluidos). Lanza si una línea no es un entero seguro. */
export function computeInstallmentTotal(lines: readonly { amount: number | bigint }[]): bigint {
  let total = 0n;
  for (const line of lines) {
    if (typeof line.amount === "number" && !Number.isSafeInteger(line.amount)) {
      throw new RangeError("El monto de la línea no es válido");
    }
    total += BigInt(line.amount);
  }
  return total;
}

export interface InstallmentOwnerShare {
  /** `personId` del propietario: define el orden del reparto. */
  readonly personId: string;
  readonly shareBp: number;
}

/**
 * Lo que se acredita a cada propietario al emitir la cuota (asiento A: Haber `2.2` de cada propietario): **por
 * línea**, con `splitByShares` (acumulado por prefijos), y sumado por propietario. Así la cuota y el cobro usan la
 * misma función por línea y no quedan centavos sueltos (modelo-datos §8.3.6). La suma de todo lo devuelto es
 * exactamente el total de la cuota. Un descuento se reparte en valor absoluto y se resta.
 *
 * Un propietario con una parte mínima puede recibir 0: el asiento omite ese movimiento (un movimiento es ≥ 1).
 * Devuelve a los propietarios ordenados por `personId`. Lanza `RangeError` si una línea no tiene monto o si el
 * reparto no es válido (`splitByShares`).
 */
export function splitInstallmentByOwners(
  lines: readonly { amount: number | bigint | null }[],
  owners: readonly InstallmentOwnerShare[],
): { personId: string; amount: bigint }[] {
  const shares: ShareInput[] = owners.map((o) => ({ id: o.personId, shareBp: o.shareBp }));
  const totals = new Map<string, bigint>();
  for (const share of [...shares].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    totals.set(share.id, 0n);
  }
  if (totals.size === 0) throw new RangeError("Falta al menos un propietario");
  for (const line of lines) {
    if (line.amount === null) throw new RangeError("Una línea de la cuota no tiene monto");
    const amount = BigInt(line.amount);
    const sign = amount < 0n ? -1n : 1n;
    for (const part of splitByShares(amount < 0n ? -amount : amount, shares)) {
      totals.set(part.id, (totals.get(part.id) ?? 0n) + sign * part.amount);
    }
  }
  return [...totals].map(([personId, amount]) => ({ personId, amount }));
}

// ---------------------------------------------------------------------------------------------------------------
// Estado y vencimiento
// ---------------------------------------------------------------------------------------------------------------

/**
 * Estado de una cuota **emitida** según lo cobrado (INV-10): `issued` sin cobros, `partial` con cobro parcial y
 * `paid` cuando `paidAmount = totalAmount`. Lanza `RangeError` si lo pagado supera el total o los montos no son
 * enteros no negativos. Las cuotas `draft` y `void` no pasan por acá.
 */
export function deriveInstallmentStatus(
  paidAmount: number | bigint,
  totalAmount: number | bigint,
): Extract<InstallmentStatus, "issued" | "partial" | "paid"> {
  const paid = BigInt(paidAmount);
  const total = BigInt(totalAmount);
  if (paid < 0n || total < 0n || paid > total)
    throw new RangeError("Los montos de la cuota no son válidos");
  if (paid === 0n) return "issued";
  return paid === total ? "paid" : "partial";
}

/** «Vencida» se deduce: cuota `issued` o `partial` cuyo `dueDate` es anterior a `today` (día local del tenant). */
export function isInstallmentOverdue(
  installment: { status: InstallmentStatus; dueDate: LocalDay },
  today: LocalDay,
): boolean {
  return (
    (installment.status === "issued" || installment.status === "partial") &&
    installment.dueDate < today
  );
}

/** Días de atraso de una cuota: 0 si no está vencida; el día siguiente al vencimiento es 1. */
export function installmentDaysOverdue(
  installment: { status: InstallmentStatus; dueDate: LocalDay },
  today: LocalDay,
): number {
  return isInstallmentOverdue(installment, today)
    ? localDaysBetween(installment.dueDate, today)
    : 0;
}

/** Vencimiento de una cuota: `periodMonth` + (`dueDay` − 1) días. `dueDay` va de 1 a 28, así existe en todos los meses. */
export function installmentDueDate(periodMonth: LocalDay, dueDay: number): LocalDay {
  if (!periodMonth.endsWith("-01")) throw new RangeError("El período debe ser el día 1 de un mes");
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
    throw new RangeError("El día de vencimiento debe ser de 1 a 28");
  }
  return addDaysToLocalDay(periodMonth, dueDay - 1);
}

// ---------------------------------------------------------------------------------------------------------------
// Generación (L15)
// ---------------------------------------------------------------------------------------------------------------

/** Tope de períodos que el job genera por corrida y por contrato (L15-10). */
export const MAX_INSTALLMENT_PERIODS_PER_RUN = 12;

export interface InstallmentPeriodsInput {
  /** `LeaseContract.firstInstallmentPeriod`: los períodos anteriores no se generan. */
  readonly firstInstallmentPeriod: LocalDay;
  readonly endDate: LocalDay;
  /** Si se rescindió: no hay cuotas desde el mes siguiente a la rescisión. */
  readonly terminatedOn: LocalDay | null;
  /** Hoy en el día local del tenant (`Tenant.timezone` y `Clock`): la cuota de un mes se emite al empezar ese mes **local**. */
  readonly today: LocalDay;
  /** Períodos que ya tienen una cuota **no anulada** (una cuota `void` se puede volver a emitir). */
  readonly existingPeriods: readonly LocalDay[];
  readonly maxPeriods?: number | undefined;
}

/**
 * Períodos a generar ahora (L15): desde `firstInstallmentPeriod` hasta el mes de hoy, sin pasar del mes de
 * `endDate` ni del de la rescisión, **en orden** y sin las cuotas que ya existen. Idempotente (una segunda
 * corrida con las cuotas creadas devuelve vacío) y se pone al día tras una caída (L15-10), hasta
 * `maxPeriods` (12) por corrida.
 */
export function installmentPeriodsDue(input: InstallmentPeriodsInput): LocalDay[] {
  const max = input.maxPeriods ?? MAX_INSTALLMENT_PERIODS_PER_RUN;
  if (!input.firstInstallmentPeriod.endsWith("-01")) {
    throw new RangeError("El primer período debe ser el día 1 de un mes");
  }
  const todayMonth = periodMonthOf(input.today);
  const lastContractMonth = periodMonthOf(
    input.terminatedOn !== null && input.terminatedOn < input.endDate
      ? input.terminatedOn
      : input.endDate,
  );
  const limit = todayMonth < lastContractMonth ? todayMonth : lastContractMonth;
  const existing = new Set(input.existingPeriods);
  const due: LocalDay[] = [];
  for (
    let period = input.firstInstallmentPeriod;
    period <= limit && due.length < max;
    period = addMonthsToLocalDay(period, 1)
  ) {
    if (!existing.has(period)) due.push(period);
  }
  return due;
}

/**
 * `true` si el período es **incompleto** (el contrato empieza después del día 1 o termina antes del último día del
 * mes): la cuota queda en borrador con `partial_period` y **sin prorrateo automático** (L15-07). El fin es la
 * rescisión, si la hay y es anterior al vencimiento del contrato.
 */
export function isPartialInstallmentPeriod(
  periodMonth: LocalDay,
  terms: { startDate: LocalDay; endDate: LocalDay; terminatedOn: LocalDay | null },
): boolean {
  const effectiveEnd =
    terms.terminatedOn !== null && terms.terminatedOn < terms.endDate
      ? terms.terminatedOn
      : terms.endDate;
  return terms.startDate > periodMonth || effectiveEnd < lastDayOfMonth(periodMonth);
}

export interface InstallmentTemplateInput {
  readonly id: string;
  readonly kind: ContractLineKind;
  readonly description: string;
  /** `null` = variable (se carga cada mes: las expensas). Siempre positivo; el descuento se firma al armar la línea. */
  readonly amount: number | null;
  readonly fromPeriod: LocalDay;
  readonly toPeriod: LocalDay | null;
}

/** Cargo programado vigente en un período: `fromPeriod ≤ período ≤ toPeriod` (sin `toPeriod`, sin fin). */
export function isTemplateActiveInPeriod(
  template: { fromPeriod: LocalDay; toPeriod: LocalDay | null },
  periodMonth: LocalDay,
): boolean {
  return (
    template.fromPeriod <= periodMonth &&
    (template.toPeriod === null || periodMonth <= template.toPeriod)
  );
}

/**
 * Línea planeada de una cuota. `amount` es `null` cuando el operador debe cargarlo (línea variable sin monto, o
 * el alquiler de un período incompleto); en una cuota `issued` nunca es `null`.
 */
export interface PlannedInstallmentLine {
  readonly kind: InstallmentLineKind;
  readonly description: string;
  readonly amount: number | null;
  readonly templateId: string | null;
}

export interface PlanInstallmentInput {
  readonly periodMonth: LocalDay;
  readonly dueDay: number;
  /** Alquiler vigente en `periodMonth` (con los ajustes aplicados hasta ese período). */
  readonly rentAmount: number;
  readonly startDate: LocalDay;
  readonly endDate: LocalDay;
  readonly terminatedOn: LocalDay | null;
  readonly templates: readonly InstallmentTemplateInput[];
}

export interface PlannedInstallment {
  readonly periodMonth: LocalDay;
  readonly dueDate: LocalDay;
  /** Ordenadas como la cuota: alquiler, expensas, servicios, cargos y descuentos. */
  readonly lines: readonly PlannedInstallmentLine[];
  /** Σ de las líneas con monto (provisional si `draft`). */
  readonly totalAmount: number;
  /** `issued` si se puede emitir sola; `draft` si necesita revisión (`reviewReason`). */
  readonly status: Extract<InstallmentStatus, "draft" | "issued">;
  readonly reviewReason: InstallmentReviewReason | null;
}

/**
 * Arma la cuota de un período (L15): línea de alquiler con el alquiler vigente, más los cargos programados
 * vigentes (los descuentos con signo negativo). Va en **borrador** si el período es incompleto
 * (`partial_period`: el alquiler queda sin monto para que lo cargue el operador, sin prorrateo automático) o si
 * hay una línea variable sin monto (`variable_amount`); con las dos, el motivo es `partial_period`. Lanza
 * `RangeError` si el total queda negativo («el total nunca queda negativo», L15-14).
 */
export function planInstallment(input: PlanInstallmentInput): PlannedInstallment {
  if (!Number.isSafeInteger(input.rentAmount) || input.rentAmount < 1) {
    throw new RangeError("El alquiler vigente no es válido");
  }
  const partial = isPartialInstallmentPeriod(input.periodMonth, input);

  const lines: PlannedInstallmentLine[] = [
    {
      kind: "rent",
      description: RENT_LINE_DESCRIPTION,
      amount: partial ? null : input.rentAmount,
      templateId: null,
    },
  ];
  for (const template of input.templates) {
    if (!isTemplateActiveInPeriod(template, input.periodMonth)) continue;
    lines.push({
      kind: template.kind,
      description: template.description,
      amount: template.amount === null ? null : signedLineAmount(template.kind, template.amount),
      templateId: template.id,
    });
  }
  // Orden estable por tipo: respeta el orden de los cargos dentro de cada tipo.
  const ordered = lines
    .map((line, index) => ({ line, index }))
    .sort(
      (a, b) =>
        installmentLineKindOrder(a.line.kind) - installmentLineKindOrder(b.line.kind) ||
        a.index - b.index,
    )
    .map((x) => x.line);

  const totalAmount = Number(
    computeInstallmentTotal(
      ordered.filter((l) => l.amount !== null).map((l) => ({ amount: l.amount as number })),
    ),
  );
  if (totalAmount < 0) throw new RangeError("El total de la cuota no puede ser negativo");

  const hasVariable = ordered.some((l) => l.amount === null && l.kind !== "rent");
  const reviewReason: InstallmentReviewReason | null = partial
    ? "partial_period"
    : hasVariable
      ? "variable_amount"
      : null;

  return {
    periodMonth: input.periodMonth,
    dueDate: installmentDueDate(input.periodMonth, input.dueDay),
    lines: ordered,
    totalAmount,
    status: reviewReason === null ? "issued" : "draft",
    reviewReason,
  };
}
