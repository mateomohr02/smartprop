import type { AdjustmentStatus } from "../../enums/management/adjustment.enums.js";
import { addMonthsToLocalDay, periodMonthOf } from "../common/calendar.js";
import { localDaysBetween, type LocalDay } from "../common/local-day.js";

/**
 * Reglas del ciclo de un ajuste de alquiler (L16, modelo-datos §8.3.4). Funciones puras: «hoy» llega siempre
 * como argumento (el `Clock` se inyecta en la API) y nada lee la base.
 */

// ---------------------------------------------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------------------------------------------

/**
 * Transiciones permitidas de un ajuste. `applied → reverted` solo si la cuota de ese período no se emitió (si se
 * emitió, se anula antes: 409 `ADJUSTMENT_PERIOD_ISSUED`; lo verifica la API). `skipped` y `reverted` son finales.
 * Un ajuste `pending_index` puede aplicarse a mano (monto manual con nota) o omitirse sin esperar al índice.
 */
export const ADJUSTMENT_STATUS_TRANSITIONS: Readonly<
  Record<AdjustmentStatus, readonly AdjustmentStatus[]>
> = {
  pending_index: ["proposed", "applied", "skipped"],
  proposed: ["applied", "skipped"],
  applied: ["reverted"],
  skipped: [],
  reverted: [],
};

export function canTransitionAdjustment(from: AdjustmentStatus, to: AdjustmentStatus): boolean {
  return ADJUSTMENT_STATUS_TRANSITIONS[from].includes(to);
}

/** Ajuste «sin resolver»: bloquea la cuota de su período y los ajustes posteriores (`ADJUSTMENT_ORDER`). */
export const ADJUSTMENT_OPEN_STATUSES = [
  "pending_index",
  "proposed",
] as const satisfies readonly AdjustmentStatus[];

/** Ajuste resuelto: el alquiler ya cambió o se decidió que no cambia (L15-08). */
export const ADJUSTMENT_RESOLVED_STATUSES = [
  "applied",
  "skipped",
] as const satisfies readonly AdjustmentStatus[];

export function isAdjustmentOpen(status: AdjustmentStatus): boolean {
  return (ADJUSTMENT_OPEN_STATUSES as readonly AdjustmentStatus[]).includes(status);
}

/**
 * Primer ajuste anterior a `effectivePeriod` que sigue sin resolver (`pending_index` o `proposed`), o `null`.
 * Los ajustes se aplican **en orden** (409 `ADJUSTMENT_ORDER`): el monto «anterior» de uno es el nuevo del previo.
 */
export function findUnresolvedEarlierAdjustment<
  T extends { effectivePeriod: LocalDay; status: AdjustmentStatus },
>(adjustments: readonly T[], effectivePeriod: LocalDay): T | null {
  const earlier = adjustments
    .filter((a) => a.effectivePeriod < effectivePeriod && isAdjustmentOpen(a.status))
    .sort((a, b) => (a.effectivePeriod < b.effectivePeriod ? -1 : 1));
  return earlier[0] ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Períodos de ajuste
// ---------------------------------------------------------------------------------------------------------------

/**
 * Cuántos días antes del período puede estar `today` para que ya se prepare la propuesta: `effectivePeriod` está
 * dentro de `leadDays` (`ManagementSettings.adjustmentLeadDays`, 1 a 90). Un período ya empezado también cuenta.
 */
export function isAdjustmentLeadReached(
  effectivePeriod: LocalDay,
  today: LocalDay,
  leadDays: number,
): boolean {
  return localDaysBetween(today, effectivePeriod) <= leadDays;
}

/**
 * `true` si la cuota de `effectivePeriod` ya debería generarse (`today` está en ese mes o después) y por lo tanto
 * el ajuste sin resolver **bloquea** la cuota (L15-08, L16-23): alerta crítica.
 */
export function adjustmentBlocksInstallment(effectivePeriod: LocalDay, today: LocalDay): boolean {
  return periodMonthOf(today) >= effectivePeriod;
}

export interface AdjustmentPeriodsInput {
  /** `LeaseContract.adjustmentAnchor`: `startDate` o el `effectivePeriod` del último ajuste aplicado. */
  readonly adjustmentAnchor: LocalDay;
  readonly adjustEveryMonths: number;
  readonly endDate: LocalDay;
  /** Si el contrato se rescindió: no hay ajustes después de esa fecha. */
  readonly terminatedOn: LocalDay | null;
  readonly today: LocalDay;
  readonly leadDays: number;
  /** Períodos que ya tienen un `RentAdjustment` (de cualquier estado: `UNIQUE (contractId, effectivePeriod)`). */
  readonly existingPeriods: readonly LocalDay[];
  /**
   * Si se informa (p. ej. `firstInstallmentPeriod`), no se proponen períodos anteriores: un contrato activado a
   * mitad de vida no genera ajustes de períodos sin cuota.
   */
  readonly notBefore?: LocalDay | undefined;
}

/**
 * Períodos de ajuste que el job `adjustments-prepare` debe crear hoy (L16): la grilla `mes(anchor) + k ×
 * adjustEveryMonths` (k ≥ 1; el período 0 es el alquiler base), dentro del plazo del contrato (el período no
 * puede ser posterior a `endDate` ni a la rescisión: CO-02, el ajuste de marzo de 2028 de un contrato que vence
 * el 2028-02-29 no existe), dentro de `leadDays` y sin ajuste previo. En orden ascendente.
 */
export function adjustmentPeriodsDue(input: AdjustmentPeriodsInput): LocalDay[] {
  if (
    !Number.isInteger(input.adjustEveryMonths) ||
    input.adjustEveryMonths < 1 ||
    input.adjustEveryMonths > 12
  ) {
    throw new RangeError("La periodicidad del ajuste no es válida");
  }
  const limit =
    input.terminatedOn !== null && input.terminatedOn < input.endDate
      ? input.terminatedOn
      : input.endDate;
  const existing = new Set(input.existingPeriods);
  const base = periodMonthOf(input.adjustmentAnchor);
  const due: LocalDay[] = [];
  // Con periodicidad 1 y 120 meses de plazo máximo no hay más de 120 períodos.
  for (let k = 1; k <= 120; k += 1) {
    const period = addMonthsToLocalDay(base, k * input.adjustEveryMonths);
    if (period > limit) break;
    if (!isAdjustmentLeadReached(period, input.today, input.leadDays)) break;
    if (input.notBefore !== undefined && period < input.notBefore) continue;
    if (!existing.has(period)) due.push(period);
  }
  return due;
}

// ---------------------------------------------------------------------------------------------------------------
// Confirmación
// ---------------------------------------------------------------------------------------------------------------

/**
 * `true` si el índice cambió entre la vista previa y la confirmación (409 `INDEX_CHANGED`): los niveles que el
 * cliente vio (`expected*`) ya no son los vigentes. El ajuste se recalcula y se vuelve a mostrar.
 */
export function adjustmentLevelsChanged(
  current: { startIndexE6: bigint; endIndexE6: bigint },
  expected: { expectedStartIndexE6: number; expectedEndIndexE6: number },
): boolean {
  return (
    current.startIndexE6 !== BigInt(expected.expectedStartIndexE6) ||
    current.endIndexE6 !== BigInt(expected.expectedEndIndexE6)
  );
}
