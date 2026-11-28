import type { IndexSeries, IndexValueSource } from "@smartprop/shared";
import { QueryTypes, type Sequelize } from "sequelize";
import { requireContext } from "../../shared/tenancy/index.js";

/**
 * `IndexValue` para el backoffice (GM3-08, D47.4, L16-04..06; SEC-33). Tabla GLOBAL (sin `tenantId`): se lee y se escribe dentro de la
 * transaccion del contexto `superadmin` del request, pasandola de forma EXPLICITA (el guard del ORM no aplica a un modelo global). El
 * superadmin solo escribe valores `manual` con su `User.id` en `loadedBy` (lo exige el disparador `index_value_guard`, que lee
 * `app.user_id`). Nunca se borra (el rol `app` no tiene DELETE).
 */
export interface AdminIndexValueRow {
  id: string;
  series: IndexSeries;
  valueDate: string;
  valueE6: number;
  source: IndexValueSource;
  loadedBy: string | null;
  updatedAt: Date;
}

export interface AdminIndexListFilter {
  series: IndexSeries;
  from: string;
  to: string | null;
  limit: number;
}

/** Lo que paso al guardar a mano un valor. */
export type ManualUpsertResult =
  | { outcome: "created"; row: AdminIndexValueRow }
  | { outcome: "corrected"; row: AdminIndexValueRow; before: AdminIndexValueRow }
  /** Ya habia exactamente ese valor cargado a mano: no se toca ni se audita. */
  | { outcome: "unchanged"; row: AdminIndexValueRow };

interface RawRow {
  id: string;
  series: IndexSeries;
  valueDate: string;
  valueE6: string;
  source: IndexValueSource;
  loadedBy: string | null;
  updatedAt: Date;
}

const COLUMNS = `"id", "series", "valueDate"::text AS "valueDate", "valueE6"::text AS "valueE6", "source", "loadedBy", "updatedAt"`;

const toRow = (raw: RawRow): AdminIndexValueRow => ({
  id: raw.id,
  series: raw.series,
  valueDate: raw.valueDate,
  valueE6: Number(raw.valueE6),
  source: raw.source,
  loadedBy: raw.loadedBy,
  updatedAt: raw.updatedAt,
});

export interface AdminIndexesRepository {
  /** Valores del rango, del mas reciente al mas viejo, hasta `limit`. */
  list(filter: AdminIndexListFilter): Promise<AdminIndexValueRow[]>;
  /** Fecha del ultimo valor del PROVEEDOR de la serie (de todo su historial), o `null`. */
  lastProviderValueDate(series: IndexSeries): Promise<string | null>;
  /**
   * Alta o correccion manual. Bloquea la fila (`FOR UPDATE`) para que dos cargas del mismo dia se serialicen; una correccion de un
   * valor `provider` lo convierte en `manual` (el job no lo vuelve a pisar, L16-03).
   */
  upsertManual(input: {
    series: IndexSeries;
    valueDate: string;
    valueE6: number;
    userId: string;
  }): Promise<ManualUpsertResult>;
}

export function createAdminIndexesRepository(sequelize: Sequelize): AdminIndexesRepository {
  function select<T extends object>(sql: string, bind: unknown[]): Promise<T[]> {
    const { transaction } = requireContext();
    return sequelize.query<T>(sql, { bind, type: QueryTypes.SELECT, transaction });
  }

  return {
    async list(filter) {
      const bind: unknown[] = [filter.series, filter.from];
      let to = "";
      if (filter.to !== null) {
        bind.push(filter.to);
        to = `AND "valueDate" <= $3::date`;
      }
      bind.push(filter.limit);
      const rows = await select<RawRow>(
        `SELECT ${COLUMNS} FROM "IndexValue"
          WHERE "series" = $1 AND "valueDate" >= $2::date ${to}
          ORDER BY "valueDate" DESC LIMIT $${bind.length}`,
        bind,
      );
      return rows.map(toRow);
    },

    async lastProviderValueDate(series) {
      const rows = await select<{ last: string | null }>(
        `SELECT max("valueDate")::text AS "last" FROM "IndexValue" WHERE "series" = $1 AND "source" = 'provider'`,
        [series],
      );
      return rows[0]?.last ?? null;
    },

    async upsertManual(input) {
      const created = await select<RawRow>(
        `INSERT INTO "IndexValue" ("series", "valueDate", "valueE6", "source", "loadedBy")
         VALUES ($1, $2::date, $3::bigint, 'manual', $4::uuid)
         ON CONFLICT ("series", "valueDate") DO NOTHING
         RETURNING ${COLUMNS}`,
        [input.series, input.valueDate, String(input.valueE6), input.userId],
      );
      if (created[0]) return { outcome: "created", row: toRow(created[0]) };

      const [existing] = await select<RawRow>(
        `SELECT ${COLUMNS} FROM "IndexValue" WHERE "series" = $1 AND "valueDate" = $2::date FOR UPDATE`,
        [input.series, input.valueDate],
      );
      // Sin DELETE: si hubo conflicto, la fila existe.
      const before = toRow(existing!);
      if (before.source === "manual" && before.valueE6 === input.valueE6) {
        return { outcome: "unchanged", row: before };
      }
      const [updated] = await select<RawRow>(
        `UPDATE "IndexValue"
            SET "valueE6" = $2::bigint, "source" = 'manual', "loadedBy" = $3::uuid, "updatedAt" = now()
          WHERE "id" = $1
          RETURNING ${COLUMNS}`,
        [before.id, String(input.valueE6), input.userId],
      );
      return { outcome: "corrected", row: toRow(updated!), before };
    },
  };
}
