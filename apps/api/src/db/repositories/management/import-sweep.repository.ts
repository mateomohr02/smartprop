import { QueryTypes, type Sequelize } from "sequelize";
import { TenancyError, type TenancyContext } from "../../../shared/tenancy/index.js";

/**
 * Barrido de las importaciones de gestion de UN tenant (D47, GM6-05; L20-16..19, O-73). SQL crudo permitido solo aca. Todo corre en la
 * transaccion del contexto que recibe (la del job de UN tenant: este repositorio NUNCA abre ni cierra una) y lleva `tenantId = $1`
 * explicito con el del contexto, ademas de RLS. Los instantes los pasa el llamador (el `Clock` inyectado): nada usa `now()` de la
 * base. Nada del usuario se interpola. NUNCA lee `ImportRow.data`: solo lo vacia.
 *
 * Los disparadores de la migracion 069 son la red de seguridad: `validated → expired` es una transicion valida, un trabajo terminado
 * no se modifica, `data` solo se vacia y las filas solo se borran con el trabajo terminado.
 */
export interface ImportSweepCounts {
  /** `validated` vencidas (`expiresAt <= ahora`) que pasaron a `expired`. */
  expired: number;
  /** Filas a las que se les vacio `data` (datos personales). */
  dataCleared: number;
  /** Filas borradas (trabajo terminado hace 30 dias o mas). */
  rowsDeleted: number;
}

export interface ImportSweepCutoffs {
  /** Instante actual del reloj inyectado. */
  now: Date;
  /** `now - 7 dias`: `completed`/`failed` terminadas antes de esto pierden `data`. */
  dataCutoff: Date;
  /** `now - 30 dias`: las filas de trabajos terminados antes de esto se borran. */
  deleteCutoff: Date;
}

/** Tenant del contexto: solo se usa desde el contexto de un tenant (jamas `system` ni `superadmin`). */
function tenantOf(ctx: TenancyContext): string {
  if (ctx.kind !== "tenant" || !ctx.tenantId) {
    throw new TenancyError("El barrido de importaciones solo corre en el contexto de un tenant");
  }
  return ctx.tenantId;
}

export function createImportSweepRepository(sequelize: Sequelize) {
  async function rowsOf(ctx: TenancyContext, sql: string, bind: unknown[]): Promise<number> {
    const rows = await sequelize.query<{ id: string }>(sql, {
      bind,
      transaction: ctx.transaction,
      type: QueryTypes.SELECT,
    });
    return rows.length;
  }

  return {
    /**
     * Vence (`expired`) las importaciones `validated` pasadas de su `expiresAt` (L20-17). Un `confirm` concurrente sobre la misma fila
     * se serializa por el bloqueo del `UPDATE`: el que llega segundo vuelve a evaluar `status = 'validated'` y no hace nada.
     */
    expireValidated(ctx: TenancyContext, now: Date): Promise<number> {
      return rowsOf(
        ctx,
        `UPDATE "ImportJob" SET "status" = 'expired', "finishedAt" = $2, "updatedAt" = $2
          WHERE "tenantId" = $1 AND "status" = 'validated' AND "expiresAt" <= $2
          RETURNING "id"`,
        [tenantOf(ctx), now],
      );
    },

    /**
     * Vacia `data` de las filas de trabajos `cancelled` o `expired` (al instante, O-73: red de seguridad de la cancelacion y del
     * vencimiento de recien) y de los `completed`/`failed` terminados hasta `dataCutoff`.
     */
    clearRowData(ctx: TenancyContext, dataCutoff: Date, now: Date): Promise<number> {
      return rowsOf(
        ctx,
        `UPDATE "ImportRow" r SET "data" = NULL, "updatedAt" = $3
          WHERE r."tenantId" = $1 AND r."data" IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM "ImportJob" j
               WHERE j."tenantId" = $1 AND j."id" = r."jobId"
                 AND (j."status" IN ('cancelled', 'expired')
                      OR (j."status" IN ('completed', 'failed') AND j."finishedAt" <= $2))
            )
          RETURNING r."id"`,
        [tenantOf(ctx), dataCutoff, now],
      );
    },

    /** Borra las filas de los trabajos terminados hasta `deleteCutoff` (el `ImportJob` queda: solo conteos). */
    deleteRows(ctx: TenancyContext, deleteCutoff: Date): Promise<number> {
      return rowsOf(
        ctx,
        `DELETE FROM "ImportRow" r
          WHERE r."tenantId" = $1
            AND EXISTS (
              SELECT 1 FROM "ImportJob" j
               WHERE j."tenantId" = $1 AND j."id" = r."jobId"
                 AND j."status" IN ('completed', 'failed', 'cancelled', 'expired')
                 AND j."finishedAt" <= $2
            )
          RETURNING r."id"`,
        [tenantOf(ctx), deleteCutoff],
      );
    },

    /** Las tres pasadas en orden: vencer, vaciar `data` y borrar. Idempotente: una segunda vez no encuentra nada. */
    async sweep(ctx: TenancyContext, cutoffs: ImportSweepCutoffs): Promise<ImportSweepCounts> {
      const expired = await this.expireValidated(ctx, cutoffs.now);
      const dataCleared = await this.clearRowData(ctx, cutoffs.dataCutoff, cutoffs.now);
      const rowsDeleted = await this.deleteRows(ctx, cutoffs.deleteCutoff);
      return { expired, dataCleared, rowsDeleted };
    },
  };
}

export type ImportSweepRepository = ReturnType<typeof createImportSweepRepository>;
