import type pg from "pg";

/** Superficie minima de `pg.Client` que usa el reencolado (permite probarlo sin base). */
export type Queryable = Pick<pg.Client, "query">;

/**
 * Reencola las revalidaciones fallidas de los tenants de la demo LOCAL (el cliente apunta siempre al Postgres local de
 * la demo: `dbUrls(state, ...)`; staging no pasa por aca). Solo `revalidate`: reenviar emails fallidos tendria efectos
 * visibles, y revalidar es idempotente. Cada tenant va en su propia transaccion con `SET LOCAL app.tenant_id` (RLS).
 * Devuelve cuantos jobs se reencolaron.
 */
export async function requeueFailedRevalidations(
  db: Queryable,
  tenantIds: readonly string[],
): Promise<number> {
  let total = 0;
  for (const tenantId of tenantIds) {
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const result = await db.query(
        `UPDATE "OutboxJob"
            SET "status" = 'pending', "attempts" = 0, "nextRunAt" = now(), "lastError" = NULL, "updatedAt" = now()
          WHERE "tenantId" = $1 AND "type" = 'revalidate' AND "status" = 'failed'`,
        [tenantId],
      );
      await db.query("COMMIT");
      total += result.rowCount ?? 0;
    } catch (error) {
      await db.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
  return total;
}
