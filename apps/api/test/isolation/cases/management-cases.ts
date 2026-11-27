import { randomUUID } from "node:crypto";
import type { IsolationWorld, TenantKey } from "../../../test-utils/isolation-world.js";
import type { ParamFixtures, RouteCase } from "../engine/cases.js";

/**
 * Siembra (como `migrator`, en UNA transaccion: el trigger de sellado exige que asiento y movimientos nazcan juntos) un asiento
 * balanceado de pesos en un tenant: caja de terceros, su cuenta `1.1` y la cuenta `4.1`. Devuelve el ID del asiento.
 */
async function seedLedgerTransaction(world: IsolationWorld, tenant: TenantKey): Promise<string> {
  const tenantId = world.seed[tenant].id;
  const { migrator } = world;
  await migrator.query("BEGIN");
  try {
    const cash = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
         VALUES ($1,$2,'cash','third_party','ARS') RETURNING "id"`,
        [tenantId, `Caja ${randomUUID().slice(0, 8)}`],
      )
    ).rows[0]!.id;
    const cashAccount = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
         VALUES ($1,'1.1','asset','debit','ARS',$2) RETURNING "id"`,
        [tenantId, cash],
      )
    ).rows[0]!.id;
    await migrator.query(
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
       VALUES ($1,'4.1','income','credit','ARS') ON CONFLICT DO NOTHING`,
      [tenantId],
    );
    const income = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '4.1' AND "currency" = 'ARS'`,
        [tenantId],
      )
    ).rows[0]!.id;
    const transactionId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
         VALUES ($1,'lease_payment',(now() AT TIME ZONE 'UTC')::date,'lease_payment',$2,$3) RETURNING "id"`,
        [tenantId, randomUUID(), `iso:${randomUUID()}`],
      )
    ).rows[0]!.id;
    for (const [lineNo, account, direction] of [
      [1, cashAccount, "debit"],
      [2, income, "credit"],
    ] as const) {
      await migrator.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,123456,'ARS')`,
        [tenantId, transactionId, lineNo, account, direction],
      );
    }
    await migrator.query("COMMIT");
    return transactionId;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

const ledgerTransactions = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: {
    own: await seedLedgerTransaction(world, "a"),
    foreign: await seedLedgerTransaction(world, "b"),
  },
});

/**
 * GESTION (D47, GM1-04): SEC-01 con las rutas REALES de `/api/v1/management`. El mundo de aislamiento habilita todas las
 * features (incluida `management`) y siembra los ajustes de A y B. El motor pide cada ruta con un usuario de A: la edicion
 * solo cambia los ajustes de A (la suite verifica que B no cambio) y ninguna respuesta contiene datos de B. La cobertura
 * completa del hito (SEC-19, SEC-20, SEC-35 sobre el libro) la agrega GM1-05; los nuevos modulos de gestion suman aca sus rutas.
 */
export const MANAGEMENT_CASES: Record<string, RouteCase> = {
  "GET /api/v1/management/settings": { kind: "panel", ownStatus: [200] },
  "PUT /api/v1/management/settings": {
    kind: "panel",
    body: { receiptPointOfSale: 2 },
    ownStatus: [200],
  },
  // Libro (GM1-03): solo lectura. El asiento de B se pide con un usuario de A: 404 identico al de un ID inexistente.
  "GET /api/v1/management/ledger/transactions": { kind: "panel", ownStatus: [200] },
  "GET /api/v1/management/ledger/transactions/:id": {
    kind: "panel",
    params: ledgerTransactions,
    ownStatus: [200],
  },
  "GET /api/v1/management/ledger/trial-balance": { kind: "panel", ownStatus: [200] },
};
