import { BILLING_CYCLE_MONTHS, type BillingCycle } from "../enums/billing-cycle.enum.js";
import type { PlanSlug } from "../enums/plan-slug.enum.js";
import { addDays, DayKeySchema, daysInclusive, type DayKey } from "../metrics/day-key.js";
import { MAX_BILLING_AMOUNT } from "./money.js";
import { comparePlans } from "./plans.js";

/**
 * Cambios de plan y de período (D43.5). Funciones puras: sin reloj propio (`today` lo da el llamador, en el
 * calendario del tenant) y sin acceso a datos.
 */

/** Resultado de comparar lo contratado con lo pedido. */
export const PLAN_CHANGE_KINDS = [
  "same",
  "upgrade",
  "downgrade",
  "cycle_change",
  "upgrade_and_cycle_change",
] as const;
export type PlanChangeKind = (typeof PLAN_CHANGE_KINDS)[number];

export interface PlanSelection {
  planSlug: PlanSlug;
  billingCycle: BillingCycle;
}

/**
 * Clasifica el pedido. El upgrade/downgrade se define por el orden de los planes (`comparePlans`, el mismo que
 * usa el checkout). Un downgrade, con o sin cambio de período, rige al fin del período pagado: es `downgrade`
 * (no hay prorrateo). `upgrade` y `upgrade_and_cycle_change` cobran prorrateo; `cycle_change` y `downgrade` no
 * cobran nada ahora.
 */
export function classifyPlanChange(
  current: PlanSelection,
  requested: PlanSelection,
): PlanChangeKind {
  const order = comparePlans(requested.planSlug, current.planSlug);
  const sameCycle = requested.billingCycle === current.billingCycle;
  if (order < 0) return "downgrade";
  if (order > 0) return sameCycle ? "upgrade" : "upgrade_and_cycle_change";
  return sameCycle ? "same" : "cycle_change";
}

/** `true` si el cambio cobra un prorrateo ahora (D43.5). */
export function changeChargesProration(kind: PlanChangeKind): boolean {
  return kind === "upgrade" || kind === "upgrade_and_cycle_change";
}

/** `true` si el cambio (o su parte de período) rige al fin del período pagado, con una preaprobación nueva. */
export function changeAppliesAtPeriodEnd(kind: PlanChangeKind): boolean {
  return kind === "downgrade" || kind === "cycle_change" || kind === "upgrade_and_cycle_change";
}

function assertAmount(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_BILLING_AMOUNT) {
    throw new RangeError(`${name} debe ser un entero entre 0 y ${MAX_BILLING_AMOUNT}`);
  }
}

function assertDay(name: string, value: unknown): void {
  if (!DayKeySchema.safeParse(value).success) {
    throw new RangeError(`${name} debe ser una fecha válida (AAAA-MM-DD)`);
  }
}

/**
 * Prorrateo de un upgrade a mitad de un período pagado, en la unidad mínima (entero):
 * `round((newCycleAmount - currentCycleAmount) × díasRestantes / díasDelPeríodo)`, con redondeo half up.
 *
 * Convención de días (calendario del tenant, como `Subscription.currentPeriodEnd`):
 *  - `periodStart` y `periodEnd` son el primer y el último día cubiertos (ambos inclusive).
 *  - Los días restantes cuentan desde `today` inclusive hasta `periodEnd` inclusive: el día del upgrade ya se
 *    usa con el plan nuevo. En el primer día (`today === periodStart`) restan todos los días; en el último, 1.
 *  - `today` anterior a `periodStart` cuenta el período entero; posterior a `periodEnd`, 0 días.
 *
 * Devuelve 0 si no es un upgrade (`newCycleAmount <= currentCycleAmount`) o si no quedan días. El llamador decide
 * si el resultado alcanza el mínimo (`isChargeableAmount`). Lanza `RangeError` con montos inválidos o con
 * `periodEnd` anterior a `periodStart` (error de programación, no del usuario).
 */
export function computeProration(input: {
  currentCycleAmount: number;
  newCycleAmount: number;
  periodStart: DayKey;
  periodEnd: DayKey;
  today: DayKey;
}): number {
  const { currentCycleAmount, newCycleAmount, periodStart, periodEnd, today } = input;
  assertDay("El inicio del período", periodStart);
  assertDay("El fin del período", periodEnd);
  assertDay("El día de hoy", today);
  assertAmount("El monto actual", currentCycleAmount);
  assertAmount("El monto nuevo", newCycleAmount);
  if (periodEnd < periodStart) {
    throw new RangeError("El fin del período no puede ser anterior a su inicio");
  }
  const difference = newCycleAmount - currentCycleAmount;
  if (difference <= 0) return 0;
  if (today > periodEnd) return 0;
  const total = daysInclusive(periodStart, periodEnd);
  const remaining = today <= periodStart ? total : daysInclusive(today, periodEnd);
  // Half up en enteros: floor((2·d·r + t) / (2·t)). Máx. ~2e9 × 366: lejos de 2^53.
  const result = Math.floor((2 * difference * remaining + total) / (2 * total));
  if (!Number.isInteger(result) || result < 0 || result > difference) {
    throw new RangeError("El prorrateo calculado queda fuera de rango");
  }
  return result;
}

/**
 * Suma `months` meses a un día del calendario, sin pasarse de fin de mes (31/01 + 1 mes = 28/02 o 29/02).
 * `months` puede ser negativo.
 */
export function addMonthsToDay(day: DayKey, months: number): DayKey {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/**
 * Primer día del período que termina en `periodEnd` (último día cubierto): un ciclo antes del día siguiente.
 * Ej.: mensual, termina el 14/12 → el siguiente cobro es el 15/12 → empezó el 15/11. Sirve para obtener
 * `periodStart` de `computeProration` sin guardarlo. Con fines de mes cortos puede diferir en un día de lo que
 * calcule Mercado Pago; la fuente del fin del período sigue siendo `nextPaymentDay` de MP.
 */
export function billingPeriodStart(periodEnd: DayKey, cycle: BillingCycle): DayKey {
  return addMonthsToDay(addDays(periodEnd, 1), -BILLING_CYCLE_MONTHS[cycle]);
}
