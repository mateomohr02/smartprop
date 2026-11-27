import type { LeaseIndexType, LeaseRegime } from "../../enums/management/lease.enums.js";
import { addMonthsToLocalDay } from "../common/calendar.js";
import { isLocalDay } from "../common/local-day.js";

/**
 * Reglas de dominio de un contrato de locación (modelo-datos §8.3.3). **Un solo lugar** para todo lo que depende
 * de la norma: si cambia una ley, se corrige este archivo (*expand*) y no se migra ningún dato, porque no son
 * `CHECK` de la base (D47.7, D48 O-17).
 */

// ---------------------------------------------------------------------------------------------------------------
// Régimen
// ---------------------------------------------------------------------------------------------------------------

export interface LeaseRegimeRule {
  /** Índices que el régimen admite. */
  readonly indexTypes: readonly LeaseIndexType[];
  /**
   * Periodicidad del ajuste, en meses, que **la norma fija**. `null` = libre: la elige el contrato (1 a 12) cuando
   * hay índice, y no existe cuando no lo hay.
   */
  readonly fixedAdjustEveryMonths: number | null;
}

/**
 * **A VALIDAR por un abogado antes de liberar** (D47.6, D48 O-17; el informe cita fuentes no oficiales):
 * - `law27551`: ajuste anual por ICL.
 * - `law27737`: ajuste cuatrimestral por ICL (regla rígida de la v1).
 * - `dnu70_2023`: libre; ICL, IPC o monto fijo y cualquier periodicidad de 1 a 12 meses.
 */
export const LEASE_REGIME_RULES = {
  law27551: { indexTypes: ["icl"], fixedAdjustEveryMonths: 12 },
  law27737: { indexTypes: ["icl"], fixedAdjustEveryMonths: 4 },
  dnu70_2023: { indexTypes: ["icl", "ipc", "none"], fixedAdjustEveryMonths: null },
} as const satisfies Record<LeaseRegime, LeaseRegimeRule>;

/** Por qué un régimen no admite el índice o la periodicidad (422 `LEASE_REGIME_MISMATCH`). */
export type LeaseRegimeIssue = "index_type_not_allowed" | "adjust_every_months_fixed";

/**
 * Compatibilidad del régimen con el índice y la periodicidad. Devuelve el problema o `null`. Supone una
 * periodicidad ya coherente con el índice (`checkAdjustPeriodicity`): con `adjustEveryMonths = null` solo mira
 * si el índice es admisible.
 */
export function checkLeaseRegime(terms: {
  regime: LeaseRegime;
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
}): LeaseRegimeIssue | null {
  const rule: LeaseRegimeRule = LEASE_REGIME_RULES[terms.regime];
  if (!rule.indexTypes.includes(terms.indexType)) return "index_type_not_allowed";
  if (
    rule.fixedAdjustEveryMonths !== null &&
    terms.indexType !== "none" &&
    terms.adjustEveryMonths !== rule.fixedAdjustEveryMonths
  ) {
    return "adjust_every_months_fixed";
  }
  return null;
}

/** Mensaje en español de un problema de régimen. Con `fixed` indica la periodicidad que la norma exige. */
export function leaseRegimeMessage(issue: LeaseRegimeIssue, regime: LeaseRegime): string {
  if (issue === "index_type_not_allowed") {
    return "El régimen del contrato no admite ese índice de ajuste";
  }
  const fixed = LEASE_REGIME_RULES[regime].fixedAdjustEveryMonths;
  return `El régimen del contrato exige ajustar cada ${fixed} meses`;
}

/**
 * Periodicidad coherente con el índice (`CHECK` de la base): sin índice (`none`) no hay periodicidad; con índice
 * es obligatoria. No depende del régimen.
 */
export function checkAdjustPeriodicity(
  indexType: LeaseIndexType,
  adjustEveryMonths: number | null,
): "required" | "must_be_empty" | null {
  if (indexType === "none") return adjustEveryMonths === null ? null : "must_be_empty";
  return adjustEveryMonths === null ? "required" : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Ventana de los índices (D48 O-1)
// ---------------------------------------------------------------------------------------------------------------

/** Desfase por defecto de la ventana del índice (valores **a validar** con un abogado y los pilotos). */
export const DEFAULT_INDEX_LAG_MONTHS = 2;
export const DEFAULT_INDEX_LAG_DAYS = 0;
/** `indexLagMonths`: 0 a 3 (solo IPC). `indexLagDays`: 0 a 31 (solo ICL). */
export const MAX_INDEX_LAG_MONTHS = 3;
export const MAX_INDEX_LAG_DAYS = 31;

/**
 * Desfase que se guarda según el índice: el IPC usa meses (por defecto 2) y el ICL usa días (por defecto 0); la
 * otra columna queda en 0 porque no se usa. Con `none` ambas quedan en 0.
 */
export function resolveIndexLag(
  indexType: LeaseIndexType,
  given: { indexLagMonths?: number | undefined; indexLagDays?: number | undefined },
): { indexLagMonths: number; indexLagDays: number } {
  if (indexType === "ipc") {
    return { indexLagMonths: given.indexLagMonths ?? DEFAULT_INDEX_LAG_MONTHS, indexLagDays: 0 };
  }
  if (indexType === "icl") {
    return { indexLagMonths: 0, indexLagDays: given.indexLagDays ?? DEFAULT_INDEX_LAG_DAYS };
  }
  return { indexLagMonths: 0, indexLagDays: 0 };
}

// ---------------------------------------------------------------------------------------------------------------
// Plazo
// ---------------------------------------------------------------------------------------------------------------

/** Plazo máximo de un contrato: 120 meses desde `startDate`. */
export const MAX_LEASE_TERM_MONTHS = 120;
/** Rango del día de vencimiento (vence ese día del mes del período): 1 a 28, así existe en todos los meses. */
export const LEASE_DUE_DAY_MIN = 1;
export const LEASE_DUE_DAY_MAX = 28;
/** Tasa punitoria diaria máxima, en basis points por día (10 = 0,10 %). */
export const LATE_FEE_DAILY_BP_MAX = 100;
/** Honorarios de administración máximos, en basis points (2500 = 25 %). */
export const ADMIN_FEE_BP_MAX = 2500;

/** Problema de fechas de un contrato: `endDate` no posterior al inicio, o plazo mayor a 120 meses. */
export function checkLeaseDates(
  startDate: string,
  endDate: string,
): "end_not_after_start" | "term_too_long" | null {
  if (!isLocalDay(startDate) || !isLocalDay(endDate)) throw new RangeError("La fecha no es válida");
  if (endDate <= startDate) return "end_not_after_start";
  let limit: string | null;
  try {
    limit = addMonthsToLocalDay(startDate, MAX_LEASE_TERM_MONTHS);
  } catch {
    limit = null; // el tope cae fuera del calendario de la gestión (año 2999): ninguna fecha válida lo supera
  }
  if (limit !== null && endDate > limit) return "term_too_long";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reglas de todo el contrato juntas
// ---------------------------------------------------------------------------------------------------------------

/** Los datos del contrato que las reglas cruzadas necesitan (el contrato entero ya fusionado en una edición). */
export interface LeaseTermsInput {
  regime: LeaseRegime;
  startDate: string;
  endDate: string;
  indexType: LeaseIndexType;
  adjustEveryMonths: number | null;
  lateFeeDailyBp: number;
}

export interface LeaseTermsIssue {
  /** Campo del cuerpo al que se refiere. */
  readonly path: string;
  readonly message: string;
  /** Código de error de la API si no es un `VALIDATION_ERROR` común (hoy solo `LEASE_REGIME_MISMATCH`). */
  readonly code?: "LEASE_REGIME_MISMATCH";
}

/**
 * Reglas cruzadas de un contrato **completo**: fechas, periodicidad según el índice y compatibilidad con el
 * régimen. El alta las ejecuta en el schema; una edición parcial debe correrlas la API sobre el contrato ya
 * fusionado (el schema de la edición no ve los campos que no se enviaron).
 */
export function validateLeaseTerms(terms: LeaseTermsInput): LeaseTermsIssue[] {
  const issues: LeaseTermsIssue[] = [];
  // Una fecha que no existe ya la rechaza `LocalDaySchema` en su propio campo: acá no se vuelve a juzgar.
  const dates =
    isLocalDay(terms.startDate) && isLocalDay(terms.endDate)
      ? checkLeaseDates(terms.startDate, terms.endDate)
      : null;
  if (dates === "end_not_after_start") {
    issues.push({ path: "endDate", message: "La fecha de fin debe ser posterior a la de inicio" });
  } else if (dates === "term_too_long") {
    issues.push({
      path: "endDate",
      message: `El plazo del contrato no puede superar los ${MAX_LEASE_TERM_MONTHS} meses`,
    });
  }

  const periodicity = checkAdjustPeriodicity(terms.indexType, terms.adjustEveryMonths);
  if (periodicity === "required") {
    issues.push({
      path: "adjustEveryMonths",
      message: "Indicá cada cuántos meses se ajusta el alquiler",
    });
  } else if (periodicity === "must_be_empty") {
    issues.push({
      path: "adjustEveryMonths",
      message: "Un contrato sin índice no tiene periodicidad de ajuste",
    });
  } else {
    const regime = checkLeaseRegime(terms);
    if (regime !== null) {
      issues.push({
        path: regime === "index_type_not_allowed" ? "indexType" : "adjustEveryMonths",
        message: leaseRegimeMessage(regime, terms.regime),
        code: "LEASE_REGIME_MISMATCH",
      });
    }
  }
  return issues;
}
