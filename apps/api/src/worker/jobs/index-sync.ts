import {
  INDEX_SERIES,
  INDEX_VALUE_MISSING_ALERT_TEMPLATE,
  IndexObservationSchema,
  indexValueMissingAlertIdempotencyKey,
  type IndexObservation,
  type IndexSeries,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import { createIndexSyncRepository } from "../../db/repositories/management/index-sync.repository.js";
import {
  IndexProviderError,
  addDays,
  addMonths,
  firstOfMonth,
  assessIndexBatch,
  indexValueSuspectAlertIdempotencyKey,
  INDEX_VALUE_SUSPECT_ALERT_TEMPLATE,
  overdueExpectedValues,
  type ExpectedValuesOptions,
  type IndexProviders,
} from "../../integrations/index-provider/index.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { enqueue, type RunnerLogger } from "../../shared/outbox/index.js";
import { withSystemContext } from "../../shared/tenancy/index.js";

/** Los indices son datos publicos argentinos: «hoy» es el dia de Buenos Aires, no el de un tenant. */
export const INDEX_TIMEZONE = "America/Argentina/Buenos_Aires";
/** El ICL se vuelve a pedir desde `ultimo valor - 7 dias` (cubre huecos y el plazo O-35 de D+3). */
export const ICL_OVERLAP_DAYS = 7;
/** Sin ningun valor guardado, el ICL se trae de los ultimos 120 dias. */
export const ICL_INITIAL_BACKFILL_DAYS = 120;
/** Tope de retroceso del ICL (una caida larga del job no pide mas que esto). */
export const ICL_MAX_BACKFILL_DAYS = 1500;
/** El IPC se vuelve a pedir desde 3 meses antes del ultimo guardado. */
export const IPC_OVERLAP_MONTHS = 3;
/** Sin ningun valor guardado, el IPC se trae de los ultimos 24 meses. */
export const IPC_INITIAL_BACKFILL_MONTHS = 24;

export type IndexSyncStatus =
  "ok" | "not_configured" | "unavailable" | "invalid_response" | "error";

export interface IndexSeriesSummary {
  status: IndexSyncStatus;
  /** Rango pedido al proveedor. */
  from: string | null;
  to: string | null;
  fetched: number;
  inserted: number;
  /** Valores del proveedor que cambiaron (revisiones de la fuente). */
  updated: number;
  /** Ya estaban iguales. */
  unchanged: number;
  /** Habia un valor `manual`: no se toca (L16-03). */
  skippedManual: number;
  /** Fecha posterior a hoy: no se guarda. */
  skippedFuture: number;
  /** Fecha anterior al rango pedido (el proveedor devolvio de mas): no se guarda. */
  skippedOutOfRange: number;
}

export interface MissingIndexValue {
  series: IndexSeries;
  valueDate: string;
  /** Ultimo dia del plazo O-35. */
  expectedBy: string;
  /** Dias pasados desde el plazo (>= 1). */
  overdueDays: number;
}

export interface IndexSyncSummary {
  today: string;
  series: Record<IndexSeries, IndexSeriesSummary>;
  /** Valores esperados cuyo plazo vencio y que siguen sin existir (los consume el modulo de alertas, GM3-06). */
  missing: MissingIndexValue[];
}

export interface IndexSyncDeps {
  sequelize: Sequelize;
  /** Un proveedor por serie configurada; las que faltan no se sincronizan. */
  providers: IndexProviders;
  logger?: RunnerLogger;
  /** Ventanas vigiladas para `missing` (por defecto las de `overdueExpectedValues`). */
  watch?: ExpectedValuesOptions;
}

function emptySummary(status: IndexSyncStatus): IndexSeriesSummary {
  return {
    status,
    from: null,
    to: null,
    fetched: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    skippedManual: 0,
    skippedFuture: 0,
    skippedOutOfRange: 0,
  };
}

/** Rango que se pide en esta pasada: lo nuevo mas un solape para cubrir huecos y revisiones. */
export function syncRange(
  series: IndexSeries,
  today: string,
  lastKnown: string | null,
): { from: string; to: string } {
  if (series === "icl") {
    const from =
      lastKnown === null
        ? addDays(today, -ICL_INITIAL_BACKFILL_DAYS)
        : addDays(lastKnown, -ICL_OVERLAP_DAYS);
    const floor = addDays(today, -ICL_MAX_BACKFILL_DAYS);
    return { from: from < floor ? floor : from, to: today };
  }
  const from =
    lastKnown === null
      ? addMonths(firstOfMonth(today), -IPC_INITIAL_BACKFILL_MONTHS)
      : addMonths(firstOfMonth(lastKnown), -IPC_OVERLAP_MONTHS);
  return { from, to: today };
}

/**
 * Valida el lote completo: una observacion invalida (o de otra serie) es `invalid_response` y NO se guarda nada de ese lote
 * (una fuente que cambia de formato no debe dejar medio lote adentro).
 */
function validateBatch(
  series: IndexSeries,
  batch: readonly IndexObservation[],
): IndexObservation[] {
  const seen = new Set<string>();
  const result: IndexObservation[] = [];
  for (const observation of batch) {
    const parsed = IndexObservationSchema.safeParse(observation);
    if (!parsed.success || parsed.data.series !== series) {
      throw new IndexProviderError(
        "invalid_response",
        "el proveedor devolvio una observacion invalida",
      );
    }
    if (seen.has(parsed.data.valueDate)) {
      throw new IndexProviderError("invalid_response", "el proveedor devolvio una fecha repetida");
    }
    seen.add(parsed.data.valueDate);
    result.push(parsed.data);
  }
  return result;
}

async function syncSeries(
  deps: IndexSyncDeps,
  series: IndexSeries,
  today: string,
  clock: Clock,
): Promise<IndexSeriesSummary> {
  const provider = deps.providers[series];
  if (!provider) return emptySummary("not_configured");
  const { sequelize, logger } = deps;
  const summary = emptySummary("ok");
  // O-41: hay algo que el superadmin debe mirar (lote rechazado por implausible, o revisiones aceptadas).
  let suspect = false;
  try {
    const repository = createIndexSyncRepository(sequelize);
    const lastKnown = await withSystemContext(sequelize, ({ transaction }) =>
      repository.lastValueDate(series, transaction),
    );
    const range = syncRange(series, today, lastKnown);
    summary.from = range.from;
    summary.to = range.to;
    // Red FUERA de toda transaccion.
    const fetched = validateBatch(series, await provider.fetch(series, range));
    summary.fetched = fetched.length;
    // Solo el rango pedido: un adaptador que devuelva historia (o futuro) no cuela revisiones sin pasar por el tope de O-41.
    summary.skippedFuture = fetched.filter((o) => o.valueDate > today).length;
    summary.skippedOutOfRange = fetched.filter((o) => o.valueDate < range.from).length;
    const current = fetched.filter((o) => o.valueDate >= range.from && o.valueDate <= today);

    await withSystemContext(sequelize, async ({ transaction }) => {
      const stored = await repository.valuesBetween(series, range.from, range.to, transaction);
      const byDate = new Map(stored.map((row) => [row.valueDate, row]));
      // O-41: ANTES de escribir nada. Un lote implausible se rechaza entero (la transaccion no escribio todavia).
      const verdict = assessIndexBatch({
        series,
        observations: current,
        stored,
        before: await repository.valueBefore(series, range.from, transaction),
      });
      if (!verdict.ok) {
        suspect = true;
        throw new IndexProviderError(
          "invalid_response",
          `el proveedor devolvio un valor implausible (${verdict.reason})`,
        );
      }
      for (const observation of current) {
        const existing = byDate.get(observation.valueDate);
        if (existing?.source === "manual") {
          summary.skippedManual += 1;
          continue;
        }
        if (existing && existing.valueE6 === observation.valueE6) {
          summary.unchanged += 1;
          continue;
        }
        // UPSERT seguro: el `WHERE` del repositorio impide pisar un valor `manual` aunque aparezca entre la lectura y la escritura (L16-03).
        const outcome = await repository.upsertProviderValue(observation, transaction);
        summary[outcome] += 1;
      }
      // O-41: una revision aceptada (<= 1 %) tambien se avisa; el aviso va en la misma transaccion que el dato.
      if (summary.updated > 0) {
        suspect = true;
        await enqueueSuspectAlert(series, today, clock);
      }
    });
    if (summary.updated > 0) {
      logger?.warn({ series, updated: summary.updated }, "index-sync: la fuente reviso valores");
    }
  } catch (error) {
    if (error instanceof IndexProviderError) {
      summary.status = error.code;
      logger?.warn({ series, errorCode: error.code }, "index-sync: proveedor sin respuesta util");
    } else {
      summary.status = "error";
      logger?.error(
        { series, errorName: error instanceof Error ? error.name : "unknown" },
        "index-sync: fallo inesperado",
      );
    }
    // Un lote rechazado por implausible no escribio nada (ni el aviso): se avisa en una transaccion propia.
    if (suspect) await notifySuspectIndexValues(deps, series, today, clock);
  }
  return summary;
}

/** O-41: `admin_alert` GLOBAL (solo la serie; ningun tenant ni dato personal), uno por serie y dia. Corre en el contexto `system` abierto. */
async function enqueueSuspectAlert(series: IndexSeries, day: string, clock: Clock): Promise<void> {
  await enqueue(
    {
      type: "admin_alert",
      idempotencyKey: indexValueSuspectAlertIdempotencyKey({ series, day }),
      payload: { template: INDEX_VALUE_SUSPECT_ALERT_TEMPLATE, kind: series },
    },
    clock,
  );
}

async function notifySuspectIndexValues(
  deps: Pick<IndexSyncDeps, "sequelize" | "logger">,
  series: IndexSeries,
  day: string,
  clock: Clock,
): Promise<void> {
  try {
    await withSystemContext(deps.sequelize, () => enqueueSuspectAlert(series, day, clock));
  } catch (error) {
    deps.logger?.error(
      { series, errorName: error instanceof Error ? error.name : "unknown" },
      "index-sync: no se pudo encolar el aviso de valor sospechoso",
    );
  }
}

/**
 * Valores esperados (O-35) cuyo plazo YA vencio a `today` y que no existen en `IndexValue`. Es la «constancia» que consume el
 * modulo de alertas (GM3-06) para avisar al superadmin (`admin_alert`): este modulo NO escribe en `Alert`. Solo lee, con
 * `app.role = 'system'`, datos publicos (sin tenant). Un valor `manual` cuenta como presente. `today` lo pasa quien llama (del `Clock`).
 * Ordenado por serie y fecha. Ventanas: `ExpectedValuesOptions` (ICL 30 dias, IPC 6 meses por defecto).
 */
export async function missingIndexValues(
  sequelize: Sequelize,
  today: string,
  options: ExpectedValuesOptions = {},
): Promise<MissingIndexValue[]> {
  const expected = overdueExpectedValues(today, options);
  if (expected.length === 0) return [];
  const repository = createIndexSyncRepository(sequelize);
  const present = await withSystemContext(sequelize, async ({ transaction }) => {
    const found = new Set<string>();
    for (const series of INDEX_SERIES) {
      const dates = expected.filter((e) => e.series === series).map((e) => e.valueDate);
      for (const date of await repository.existingDates(series, dates, transaction)) {
        found.add(`${series}|${date}`);
      }
    }
    return found;
  });
  return expected
    .filter((e) => !present.has(`${e.series}|${e.valueDate}`))
    .map((e) => ({
      series: e.series,
      valueDate: e.valueDate,
      expectedBy: e.expectedBy,
      overdueDays: Math.round(
        (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${e.expectedBy}T00:00:00Z`)) / 86_400_000,
      ),
    }))
    .sort((a, b) => a.series.localeCompare(b.series) || a.valueDate.localeCompare(b.valueDate));
}

/**
 * O-38: avisa al superadmin (`admin_alert` GLOBAL, por outbox) de los valores esperados que siguen sin cargar. Como maximo UN aviso
 * por serie y por dia (de Buenos Aires): la clave `index-missing:<serie>:<dia>:notify-admin` agrupa todos los valores faltantes de
 * la serie y evita repetirlo en cada corrida del dia (una instalacion nueva no manda decenas de emails). El payload lleva solo la plantilla y la serie (datos publicos): ningun tenant ni dato personal.
 * Si encolar falla, no rompe la sincronizacion: se registra (solo el nombre del error) y la proxima corrida lo reintenta.
 */
export async function notifyMissingIndexValues(
  deps: Pick<IndexSyncDeps, "sequelize" | "logger">,
  missing: readonly MissingIndexValue[],
  today: string,
  clock: Clock,
): Promise<void> {
  try {
    await withSystemContext(deps.sequelize, async () => {
      for (const series of new Set(missing.map((item) => item.series))) {
        await enqueue(
          {
            type: "admin_alert",
            idempotencyKey: indexValueMissingAlertIdempotencyKey({ series, day: today }),
            payload: { template: INDEX_VALUE_MISSING_ALERT_TEMPLATE, kind: series },
          },
          clock,
        );
      }
    });
  } catch (error) {
    deps.logger?.error(
      { errorName: error instanceof Error ? error.name : "unknown" },
      "index-sync: no se pudo encolar el aviso de indice faltante",
    );
  }
}

/**
 * INDEX-SYNC (cron `index-sync`, L16-01..03, D47.4; arquitectura «Jobs»). GLOBAL: corre con `app.role = 'system'` y sin tenant, porque
 * `IndexValue` es publico. Por cada serie con proveedor configurado: pide lo nuevo (con un solape que cubre huecos y revisiones),
 * valida el lote y hace `UPSERT` solo de `source = 'provider'` (nunca pisa un valor manual). Si un proveedor falla, lo anota y sigue
 * con la otra serie; el ajuste que dependia del valor queda `pending_index` (el job NUNCA inventa un valor). IDEMPOTENTE: una segunda
 * pasada sin cambios no escribe nada. Al final calcula `missing` con `missingIndexValues` y encola un `admin_alert` al superadmin por serie y dia (O-38, agrupado). El reloj se inyecta;
 * los logs llevan series, fechas publicas y conteos, nunca cuerpos de respuesta ni URLs.
 */
export async function runIndexSync(deps: IndexSyncDeps, clock: Clock): Promise<IndexSyncSummary> {
  const today = localDay(clock.now(), INDEX_TIMEZONE);
  const series = {} as Record<IndexSeries, IndexSeriesSummary>;
  for (const name of INDEX_SERIES) {
    series[name] = await syncSeries(deps, name, today, clock);
  }
  const missing = await missingIndexValues(deps.sequelize, today, deps.watch);
  if (missing.length > 0) {
    deps.logger?.warn(
      { missing: missing.length, series: [...new Set(missing.map((m) => m.series))] },
      "index-sync: valores esperados sin cargar",
    );
    await notifyMissingIndexValues(deps, missing, today, clock);
  }
  return { today, series, missing };
}
