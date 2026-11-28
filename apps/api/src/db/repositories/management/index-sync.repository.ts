import type { IndexSeries } from "@smartprop/shared";
import { QueryTypes, type Sequelize, type Transaction } from "sequelize";

/**
 * Consultas del job `index-sync` sobre `IndexValue` (GM3-03). `IndexValue` es GLOBAL (sin `tenantId`, receta RLS `index`): todas
 * corren dentro de una transaccion `system` ya abierta (`withSystemContext`) y reciben ESA transaccion de forma explicita. Solo leen,
 * insertan y actualizan valores `provider`; nunca borran (el rol `app` no tiene DELETE) y nunca pisan un valor `manual`.
 */
export interface StoredIndexValue {
  valueDate: string;
  valueE6: bigint;
  source: "provider" | "manual";
}

export type UpsertOutcome = "inserted" | "updated" | "unchanged";

export interface IndexSyncRepository {
  /** Ultima fecha con valor de la serie (de cualquier origen), o `null` si no hay ninguno. */
  lastValueDate(series: IndexSeries, transaction: Transaction): Promise<string | null>;
  /** Ultimo valor guardado ANTERIOR a `date` (vecino del primer valor nuevo, O-41), o `null`. */
  valueBefore(
    series: IndexSeries,
    date: string,
    transaction: Transaction,
  ): Promise<StoredIndexValue | null>;
  /** Valores guardados de la serie entre `from` y `to` (ambos incluidos). */
  valuesBetween(
    series: IndexSeries,
    from: string,
    to: string,
    transaction: Transaction,
  ): Promise<StoredIndexValue[]>;
  /** De las `dates`, las que ya tienen valor (de cualquier origen). */
  existingDates(
    series: IndexSeries,
    dates: readonly string[],
    transaction: Transaction,
  ): Promise<Set<string>>;
  /**
   * UPSERT seguro del proveedor: inserta, o actualiza SOLO si la fila existente es `provider` y el nivel cambio. Una fila `manual` o
   * un nivel igual no se tocan (`unchanged`): el `WHERE` del `ON CONFLICT` es la segunda defensa de L16-03 (la primera es la clasificacion
   * previa del job y la tercera, el disparador `index_value_guard`).
   */
  upsertProviderValue(
    input: { series: IndexSeries; valueDate: string; valueE6: bigint },
    transaction: Transaction,
  ): Promise<UpsertOutcome>;
}

export function createIndexSyncRepository(sequelize: Sequelize): IndexSyncRepository {
  return {
    async lastValueDate(series, transaction) {
      const rows = await sequelize.query<{ last: string | null }>(
        `SELECT max("valueDate")::text AS "last" FROM "IndexValue" WHERE "series" = $1`,
        { bind: [series], type: QueryTypes.SELECT, transaction },
      );
      return rows[0]?.last ?? null;
    },

    async valueBefore(series, date, transaction) {
      const rows = await sequelize.query<{
        valueDate: string;
        valueE6: string;
        source: "provider" | "manual";
      }>(
        `SELECT "valueDate"::text AS "valueDate", "valueE6"::text AS "valueE6", "source"
           FROM "IndexValue" WHERE "series" = $1 AND "valueDate" < $2::date
          ORDER BY "valueDate" DESC LIMIT 1`,
        { bind: [series, date], type: QueryTypes.SELECT, transaction },
      );
      const row = rows[0];
      return row
        ? { valueDate: row.valueDate, valueE6: BigInt(row.valueE6), source: row.source }
        : null;
    },

    async valuesBetween(series, from, to, transaction) {
      const rows = await sequelize.query<{
        valueDate: string;
        valueE6: string;
        source: "provider" | "manual";
      }>(
        `SELECT "valueDate"::text AS "valueDate", "valueE6"::text AS "valueE6", "source"
           FROM "IndexValue" WHERE "series" = $1 AND "valueDate" BETWEEN $2 AND $3`,
        { bind: [series, from, to], type: QueryTypes.SELECT, transaction },
      );
      return rows.map((row) => ({
        valueDate: row.valueDate,
        valueE6: BigInt(row.valueE6),
        source: row.source,
      }));
    },

    async existingDates(series, dates, transaction) {
      if (dates.length === 0) return new Set();
      const rows = await sequelize.query<{ valueDate: string }>(
        `SELECT "valueDate"::text AS "valueDate" FROM "IndexValue"
          WHERE "series" = $1 AND "valueDate" = ANY($2::date[])`,
        { bind: [series, [...dates]], type: QueryTypes.SELECT, transaction },
      );
      return new Set(rows.map((row) => row.valueDate));
    },

    async upsertProviderValue(input, transaction) {
      const written = await sequelize.query<{ inserted: boolean }>(
        `INSERT INTO "IndexValue" ("series", "valueDate", "valueE6", "source")
         VALUES ($1, $2, $3::bigint, 'provider')
         ON CONFLICT ("series", "valueDate") DO UPDATE
           SET "valueE6" = EXCLUDED."valueE6", "updatedAt" = now()
           WHERE "IndexValue"."source" = 'provider'
             AND "IndexValue"."valueE6" IS DISTINCT FROM EXCLUDED."valueE6"
         RETURNING (xmax = 0) AS "inserted"`,
        {
          bind: [input.series, input.valueDate, input.valueE6.toString()],
          type: QueryTypes.SELECT,
          transaction,
        },
      );
      if (written.length === 0) return "unchanged";
      return written[0]!.inserted ? "inserted" : "updated";
    },
  };
}
