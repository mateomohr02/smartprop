import type { IndexSeries } from "../../enums/management/index-value.enums.js";
import { addDaysToLocalDay, addMonthsToLocalDay } from "../common/calendar.js";
import { isLocalDay, type LocalDay } from "../common/local-day.js";
import { MAX_INDEX_LAG_DAYS, MAX_INDEX_LAG_MONTHS } from "../leases/lease-rules.js";

/**
 * Ventana de los índices de un ajuste (modelo-datos §8.3.4, D48 O-1; casos de oro §0). **Un solo lugar**: si el
 * abogado o los pilotos cambian la ventana (GM0-02), se corrige este archivo (*expand*) y no se migra ningún
 * dato, porque cada ajuste guarda una **copia** de las fechas y los niveles que usó.
 *
 * - **IPC** (nivel mensual, siempre el día 1): `fin = mes(effectivePeriod) − indexLagMonths` meses,
 *   `inicio = fin − adjustEveryMonths` meses. Es independiente de cuántos días tiene cada mes.
 * - **ICL** (valor diario): `inicio = adjustmentAnchor` (el día de inicio del contrato o el período del último
 *   ajuste aplicado), `fin = effectivePeriod − indexLagDays` días.
 *
 * **A validar con un abogado y los pilotos** (los desfases por defecto son 2 meses para el IPC y 0 días para el ICL).
 */

export interface AdjustmentWindowInput {
  /** Serie del contrato (`none` no tiene ventana: no hay ajustes). */
  readonly series: IndexSeries;
  /** Día 1 del mes desde el que rige el alquiler nuevo (`RentAdjustment.effectivePeriod`). */
  readonly effectivePeriod: LocalDay;
  /** Periodicidad del contrato (1 a 12 meses). La usa el IPC para el inicio de la ventana. */
  readonly adjustEveryMonths: number;
  /** Desfase del IPC en meses (0 a 3); el ICL lo ignora. */
  readonly indexLagMonths: number;
  /** Desfase del ICL en días (0 a 31); el IPC lo ignora. */
  readonly indexLagDays: number;
  /** `LeaseContract.adjustmentAnchor`: el ICL lo usa como inicio de la ventana; el IPC lo ignora. */
  readonly adjustmentAnchor: LocalDay;
}

/** Las dos fechas cuyos niveles necesita el ajuste. En el IPC son días 1; en el ICL, días cualquiera. */
export interface AdjustmentWindow {
  readonly series: IndexSeries;
  readonly startDate: LocalDay;
  readonly endDate: LocalDay;
}

function assertInteger(value: number, min: number, max: number, label: string): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${label} no es válido`);
  }
}

/**
 * Calcula la ventana de un ajuste. Lanza `RangeError` si `effectivePeriod` no es el día 1 de un mes, si la
 * periodicidad o el desfase están fuera de rango, o si (ICL) el inicio no es anterior al fin.
 */
export function computeAdjustmentWindow(input: AdjustmentWindowInput): AdjustmentWindow {
  if (!isLocalDay(input.effectivePeriod) || !input.effectivePeriod.endsWith("-01")) {
    throw new RangeError("El período del ajuste debe ser el día 1 de un mes");
  }
  assertInteger(input.adjustEveryMonths, 1, 12, "La periodicidad del ajuste");

  if (input.series === "ipc") {
    assertInteger(input.indexLagMonths, 0, MAX_INDEX_LAG_MONTHS, "El desfase en meses");
    const endDate = addMonthsToLocalDay(input.effectivePeriod, -input.indexLagMonths);
    const startDate = addMonthsToLocalDay(endDate, -input.adjustEveryMonths);
    return { series: "ipc", startDate, endDate };
  }

  assertInteger(input.indexLagDays, 0, MAX_INDEX_LAG_DAYS, "El desfase en días");
  if (!isLocalDay(input.adjustmentAnchor))
    throw new RangeError("El inicio del período no es válido");
  const endDate = addDaysToLocalDay(input.effectivePeriod, -input.indexLagDays);
  const startDate = input.adjustmentAnchor;
  if (startDate >= endDate) {
    throw new RangeError("El inicio de la ventana del ICL debe ser anterior al fin");
  }
  return { series: "icl", startDate, endDate };
}

/** Un valor conocido de un índice. `valueE6` acepta `bigint` (cálculo) o `number` (DTO). */
export interface IndexLevelPoint {
  readonly valueDate: LocalDay;
  readonly valueE6: bigint | number;
}

/** Un valor que falta para completar la ventana (se muestra en la alerta y en el backoffice). */
export interface MissingIndexValue {
  readonly series: IndexSeries;
  readonly valueDate: LocalDay;
}

export type WindowLevels =
  | { readonly complete: true; readonly startIndexE6: bigint; readonly endIndexE6: bigint }
  | { readonly complete: false; readonly missing: readonly MissingIndexValue[] };

function toBigint(value: bigint | number): bigint {
  if (typeof value === "bigint") return value;
  if (!Number.isSafeInteger(value)) throw new RangeError("El valor del índice no es un entero");
  return BigInt(value);
}

/**
 * Busca en `points` los niveles de las **dos** fechas de la ventana, por fecha **exacta**: si falta uno, el ajuste
 * queda `pending_index` y **no se inventa** (ni se interpola ni se arrastra el valor anterior; L16-08, FUN-18).
 * Devuelve `complete: false` con todos los valores que faltan, en orden de fecha.
 */
export function resolveWindowLevels(
  window: AdjustmentWindow,
  points: readonly IndexLevelPoint[],
): WindowLevels {
  const find = (day: LocalDay): bigint | null => {
    const point = points.find((p) => p.valueDate === day);
    return point === undefined ? null : toBigint(point.valueE6);
  };
  const start = find(window.startDate);
  const end = find(window.endDate);
  if (start !== null && end !== null) {
    return { complete: true, startIndexE6: start, endIndexE6: end };
  }
  const missing: MissingIndexValue[] = [];
  if (start === null) missing.push({ series: window.series, valueDate: window.startDate });
  if (end === null) missing.push({ series: window.series, valueDate: window.endDate });
  return { complete: false, missing };
}
