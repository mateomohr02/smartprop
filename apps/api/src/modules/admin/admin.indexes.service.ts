import {
  addMonthsToLocalDay,
  checkIndexValueDate,
  indexValueDateMessage,
  type AdminIndexSeriesDto,
  type AdminIndexValueDto,
  type IndexListQuery,
  type IndexSeries,
  type IndexValueUpsert,
} from "@smartprop/shared";
import type {
  AdminIndexesRepository,
  AdminIndexValueRow,
} from "../../db/repositories/admin-indexes.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { CodedError } from "../../shared/http/errors.js";
import type { SessionLocals } from "../../shared/http/locals.js";
import { writeAudit } from "../auth/audit.js";

/** Los indices son datos publicos argentinos: «hoy» es el dia de Buenos Aires (igual que el job `index-sync`). */
export const ADMIN_INDEX_TIMEZONE = "America/Argentina/Buenos_Aires";

/** Sin `from` ni `to`, el backoffice muestra los ultimos 24 meses. */
export const ADMIN_INDEX_DEFAULT_MONTHS = 24;
/** Tope de filas de una respuesta (los mas recientes primero): el ICL diario de dos anios entra de sobra. */
export const ADMIN_INDEX_MAX_ROWS = 1000;

/** `AuditLog.action` de la carga manual de indices (texto libre en la base; sin tenant). */
export const ADMIN_INDEX_AUDIT_ACTIONS = {
  create: "admin.index.value_create",
  correct: "admin.index.value_correct",
} as const;

/** 422 `INDEX_VALUE_INVALID`: valor, fecha o combinacion que el diseno no admite (L16-05). */
export const indexValueInvalid = (field: string, message: string): CodedError =>
  new CodedError(message, 422, "INDEX_VALUE_INVALID", [{ field, message }]);

export interface AdminIndexesServiceDeps {
  repository: AdminIndexesRepository;
  clock: Clock;
}

const toDto = (row: AdminIndexValueRow): AdminIndexValueDto => ({
  series: row.series,
  valueDate: row.valueDate,
  valueE6: row.valueE6,
  source: row.source,
  updatedAt: row.updatedAt.toISOString(),
  loadedBy: row.loadedBy,
});

/** Solo IDs y valores tecnicos: nada personal (la fila ya es publica). */
const auditSnapshot = (row: AdminIndexValueRow): Record<string, unknown> => ({
  series: row.series,
  valueDate: row.valueDate,
  valueE6: row.valueE6,
  source: row.source,
});

/**
 * Backoffice de indices (B5; GM3-08, D47.4, L16-04..06, SEC-33). Contexto `superadmin` (transaccion del request con
 * `app.user_id`). Lista los valores con su origen y quien los cargo, y carga o corrige uno a mano. No dispara nada: los ajustes
 * `pending_index` que esperaban el valor pasan a `proposed` en la proxima corrida de `adjustments-prepare`.
 */
export function createAdminIndexesService(deps: AdminIndexesServiceDeps) {
  const { repository, clock } = deps;
  const today = (): string => localDay(clock.now(), ADMIN_INDEX_TIMEZONE);

  return {
    async list(series: IndexSeries, query: IndexListQuery): Promise<AdminIndexSeriesDto> {
      const from = query.from ?? addMonthsToLocalDay(today(), -ADMIN_INDEX_DEFAULT_MONTHS);
      const [rows, lastProviderValueDate] = await Promise.all([
        repository.list({ series, from, to: query.to ?? null, limit: ADMIN_INDEX_MAX_ROWS }),
        repository.lastProviderValueDate(series),
      ]);
      return { series, values: rows.map(toDto), lastProviderValueDate };
    },

    /**
     * Alta o correccion manual de `(serie, fecha)`. La fecha no puede ser futura ni, en el IPC, distinta del dia 1. El valor queda
     * `manual` con el superadmin en `loadedBy`; si habia uno del proveedor, se convierte en manual. Repetir exactamente el mismo valor
     * manual no cambia nada ni audita.
     */
    async upsert(
      actor: SessionLocals,
      series: IndexSeries,
      valueDate: string,
      input: IndexValueUpsert,
    ): Promise<AdminIndexValueDto> {
      const issue = checkIndexValueDate(series, valueDate, { today: today() });
      if (issue !== null) throw indexValueInvalid("valueDate", indexValueDateMessage(issue));

      const result = await repository.upsertManual({
        series,
        valueDate,
        valueE6: input.valueE6,
        userId: actor.userId,
      });
      if (result.outcome !== "unchanged") {
        await writeAudit({
          userId: actor.userId,
          entity: "IndexValue",
          entityId: result.row.id,
          action:
            result.outcome === "created"
              ? ADMIN_INDEX_AUDIT_ACTIONS.create
              : ADMIN_INDEX_AUDIT_ACTIONS.correct,
          ...(result.outcome === "corrected" ? { before: auditSnapshot(result.before) } : {}),
          after: auditSnapshot(result.row),
        });
      }
      return toDto(result.row);
    },
  };
}

export type AdminIndexesService = ReturnType<typeof createAdminIndexesService>;
