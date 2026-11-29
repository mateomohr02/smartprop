import { randomUUID } from "node:crypto";
import type { AuthHarness } from "../../test-utils/auth-harness.js";
import { seedPerson } from "../../test-utils/management-fixtures.js";
import {
  seedActiveContract,
  type SeededContract,
  type TenantKey,
} from "./installments-fixtures.js";
import { seedCashAccount, type SeedCashOptions } from "./management-collections-fixtures.js";

/**
 * Siembra de las pruebas de gastos (GM5-03): proveedores, inmuebles con titulares, cajas con fondos y la liquidacion emitida que
 * incluye la parte de un gasto. Va como `migrator` (dueño con BYPASSRLS): es solo siembra; las aserciones usan siempre la API o `app`.
 */

export async function seedSupplier(
  h: AuthHarness,
  tenant: TenantKey,
  roles: readonly string[] = ["supplier"],
): Promise<string> {
  return seedPerson(h.migrator, h.seed[tenant].id, roles);
}

/** Contrato activo con dos titulares (60 % y 40 %: `ownerIds[0]` y `ownerIds[1]`) y su propio inmueble. */
export async function seedTwoOwnerContract(
  h: AuthHarness,
  tenant: TenantKey = "a",
  over: Partial<Parameters<typeof seedActiveContract>[1]> = {},
): Promise<SeededContract> {
  return seedActiveContract(h, {
    tenant,
    startDate: "2026-08-01",
    endDate: "2028-07-31",
    baseRent: 50_000_000,
    first: "2026-08-01",
    shares: [6_000, 4_000],
    ...over,
  });
}

/** Inmueble del tenant (sin contrato) con titulares por `PropertyOwner` (la suma debe ser 10.000 al confirmar). */
export async function seedPropertyWithOwners(
  h: AuthHarness,
  tenant: TenantKey,
  propertyTypeId: string,
  shares: readonly number[],
): Promise<{ propertyId: string; ownerIds: string[] }> {
  const tenantId = h.seed[tenant].id;
  const propertyId = (
    await h.migrator.query<{ id: string }>(
      `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,$3) RETURNING "id"`,
      [tenantId, propertyTypeId, `Calle ${randomUUID().slice(0, 6)} 456`],
    )
  ).rows[0]!.id;
  const ownerIds: string[] = [];
  await h.migrator.query("BEGIN");
  try {
    for (const share of shares) {
      const personId = await seedPerson(h.migrator, tenantId, ["owner"]);
      ownerIds.push(personId);
      await h.migrator.query(
        `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,$4)`,
        [tenantId, propertyId, personId, share],
      );
    }
    await h.migrator.query("COMMIT");
  } catch (error) {
    await h.migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
  return { propertyId, ownerIds };
}

/** Inmueble sin titulares cargados. */
export async function seedBarePropertyId(
  h: AuthHarness,
  tenant: TenantKey,
  propertyTypeId: string,
): Promise<string> {
  return (
    await h.migrator.query<{ id: string }>(
      `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,$3) RETURNING "id"`,
      [h.seed[tenant].id, propertyTypeId, `Calle ${randomUUID().slice(0, 6)} 789`],
    )
  ).rows[0]!.id;
}

/**
 * Caja del tenant con `amount` de fondos: un asiento balanceado (Debe la caja, Haber `3.1` capital) en UNA transaccion (el sellado del
 * libro exige que asiento y movimientos nazcan juntos). Devuelve el id de la caja.
 */
export async function seedFundedCash(
  h: AuthHarness,
  tenant: TenantKey,
  amount: number,
  options: SeedCashOptions = {},
): Promise<string> {
  const cashId = await seedCashAccount(h, tenant, options);
  if (amount > 0) await fundCash(h, tenant, cashId, amount);
  return cashId;
}

export async function fundCash(
  h: AuthHarness,
  tenant: TenantKey,
  cashId: string,
  amount: number,
): Promise<void> {
  const tenantId = h.seed[tenant].id;
  const { migrator } = h;
  const cash = (
    await migrator.query<{ kind: string; custody: string; currency: string }>(
      `SELECT "kind", "custody", "currency" FROM "CashAccount" WHERE "id" = $1`,
      [cashId],
    )
  ).rows[0]!;
  const code = cash.kind === "cash" ? "1.1" : cash.custody === "third_party" ? "1.2" : "1.3";
  await migrator.query("BEGIN");
  try {
    let cashLedger = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "cashAccountId" = $2`,
        [tenantId, cashId],
      )
    ).rows[0]?.id;
    if (!cashLedger) {
      cashLedger = (
        await migrator.query<{ id: string }>(
          `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
           VALUES ($1,$2,'asset','debit',$3,$4) RETURNING "id"`,
          [tenantId, code, cash.currency, cashId],
        )
      ).rows[0]!.id;
    }
    await migrator.query(
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
       VALUES ($1,'3.1','equity','credit',$2) ON CONFLICT DO NOTHING`,
      [tenantId, cash.currency],
    );
    const equity = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '3.1' AND "currency" = $2`,
        [tenantId, cash.currency],
      )
    ).rows[0]!.id;
    const tx = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
         VALUES ($1,'opening_balance','2026-01-01','import_job',$2,$3) RETURNING "id"`,
        [tenantId, randomUUID(), `seed-funds:${randomUUID()}`],
      )
    ).rows[0]!.id;
    for (const [lineNo, account, direction] of [
      [1, cashLedger, "debit"],
      [2, equity, "credit"],
    ] as const) {
      await migrator.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [tenantId, tx, lineNo, account, direction, amount, cash.currency],
      );
    }
    await migrator.query("COMMIT");
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Saldo de una caja (suma de debitos menos creditos de sus cuentas del libro). */
export async function cashBalance(h: AuthHarness, cashId: string): Promise<bigint> {
  const { rows } = await h.migrator.query<{ balance: string }>(
    `SELECT COALESCE(sum(CASE e."direction" WHEN 'debit' THEN e."amount" ELSE -e."amount" END), 0)::text AS balance
       FROM "LedgerAccount" a JOIN "LedgerEntry" e ON e."accountId" = a."id" WHERE a."cashAccountId" = $1`,
    [cashId],
  );
  return BigInt(rows[0]!.balance);
}

/**
 * Emite una liquidacion del propietario con la parte `expenseShareId` de un gasto (borrador con su linea `expense` negativa, numero
 * de la secuencia, emision y marca de la parte), como el servicio de liquidaciones. Devuelve la liquidacion.
 */
export async function issueSettlementWithExpenseShare(
  h: AuthHarness,
  tenant: TenantKey,
  expenseShareId: string,
): Promise<string> {
  const tenantId = h.seed[tenant].id;
  const userId = h.seed[tenant].ownerId;
  const { migrator } = h;
  await migrator.query("BEGIN");
  try {
    const share = (
      await migrator.query<{
        ownerPersonId: string;
        amount: string;
        currency: string;
        contractId: string | null;
        propertyId: string | null;
      }>(
        `SELECT s."ownerPersonId", s."amount"::text AS amount, e."currency", e."contractId", e."propertyId"
           FROM "ExpenseOwnerShare" s JOIN "Expense" e ON e."id" = s."expenseId" AND e."tenantId" = s."tenantId"
          WHERE s."id" = $1 AND s."tenantId" = $2`,
        [expenseShareId, tenantId],
      )
    ).rows[0]!;
    const settlementId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "OwnerSettlement"
           ("tenantId","ownerPersonId","currency","cutoffDate","expenseAmount","netAmount","createdBy")
         VALUES ($1,$2,$3,CURRENT_DATE,$4,$5,$6) RETURNING "id"`,
        [tenantId, share.ownerPersonId, share.currency, share.amount, `-${share.amount}`, userId],
      )
    ).rows[0]!.id;
    await migrator.query(
      `INSERT INTO "SettlementLine"
         ("tenantId","settlementId","position","kind","referenceType","referenceId","contractId","propertyId","amount")
       VALUES ($1,$2,1,'expense','expense_owner_share',$3,$4,$5,$6)`,
      [
        tenantId,
        settlementId,
        expenseShareId,
        share.contractId,
        share.propertyId,
        `-${share.amount}`,
      ],
    );
    const number = (
      await migrator.query<{ lastValue: number }>(
        `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'settlement',1)
         ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
         RETURNING "lastValue"`,
        [tenantId],
      )
    ).rows[0]!.lastValue;
    await migrator.query(
      `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $3, "issuedOn" = CURRENT_DATE, "issuedBy" = $4,
              "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
      [settlementId, tenantId, number, userId],
    );
    await migrator.query(
      `UPDATE "ExpenseOwnerShare" SET "settlementId" = $2, "updatedAt" = now() WHERE "id" = $1`,
      [expenseShareId, settlementId],
    );
    await migrator.query("COMMIT");
    return settlementId;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/**
 * Un gasto REAL (de la inmobiliaria, sin partes) con su asiento de reconocimiento, como `migrator`. Desde la migracion 067,
 * `ContractLineTemplate.reimbursesExpenseId` e `InstallmentLine.reimbursesExpenseId` llevan FK compuesta a `Expense`: una prueba que
 * necesita «una linea que reintegra un gasto» ya no puede inventar un uuid.
 */
export async function seedAgencyExpenseId(h: AuthHarness, tenant: TenantKey): Promise<string> {
  const tenantId = h.seed[tenant].id;
  const { migrator } = h;
  const id = randomUUID();
  await migrator.query("BEGIN");
  try {
    for (const [code, type, normal] of [
      ["5.2", "expense", "debit"],
      ["3.1", "equity", "credit"],
    ] as const) {
      await migrator.query(
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
         VALUES ($1,$2,$3,$4,'ARS') ON CONFLICT DO NOTHING`,
        [tenantId, code, type, normal],
      );
    }
    const account = async (code: string): Promise<string> =>
      (
        await migrator.query<{ id: string }>(
          `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = $2 AND "currency" = 'ARS'`,
          [tenantId, code],
        )
      ).rows[0]!.id;
    const tx = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
         VALUES ($1,'expense_register','2026-01-01','expense',$2,$3) RETURNING "id"`,
        [tenantId, id, `expense:${id}:register`],
      )
    ).rows[0]!.id;
    for (const [lineNo, code, direction] of [
      [1, "5.2", "debit"],
      [2, "3.1", "credit"],
    ] as const) {
      await migrator.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,1000,'ARS')`,
        [tenantId, tx, lineNo, await account(code), direction],
      );
    }
    await migrator.query(
      `INSERT INTO "Expense"
         ("id","tenantId","chargedTo","category","description","amount","currency","incurredOn","registerTransactionId",
          "idempotencyKey","requestHash")
       VALUES ($1,$2,'agency','other','Gasto de siembra',1000,'ARS','2026-01-01',$3,$4,$5)`,
      [id, tenantId, tx, `seed-expense-${id}`, "a".repeat(64)],
    );
    await migrator.query("COMMIT");
    return id;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/**
 * Un pasivo de terceros sin efectivo que lo respalde: un asiento balanceado (Debe `3.1` capital, Haber `2.1` del propietario) en UNA
 * transaccion. Sirve para armar un excedente de cobertura (INV-07) ajustado: la plata de ese propietario no esta en ninguna caja.
 */
export async function seedOwnerLiability(
  h: AuthHarness,
  tenant: TenantKey,
  ownerPersonId: string,
  amount: number,
): Promise<void> {
  const tenantId = h.seed[tenant].id;
  const { migrator } = h;
  await migrator.query("BEGIN");
  try {
    await migrator.query(
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
       VALUES ($1,'3.1','equity','credit','ARS') ON CONFLICT DO NOTHING`,
      [tenantId],
    );
    const equity = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '3.1' AND "currency" = 'ARS'`,
        [tenantId],
      )
    ).rows[0]!.id;
    const owner = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","personId")
         VALUES ($1,'2.1','liability','credit','ARS',$2) ON CONFLICT DO NOTHING RETURNING "id"`,
        [tenantId, ownerPersonId],
      )
    ).rows[0]?.id;
    const ownerAccount =
      owner ??
      (
        await migrator.query<{ id: string }>(
          `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '2.1' AND "personId" = $2`,
          [tenantId, ownerPersonId],
        )
      ).rows[0]!.id;
    const tx = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
         VALUES ($1,'opening_balance','2026-01-01','import_job',$2,$3) RETURNING "id"`,
        [tenantId, randomUUID(), `seed-liability:${randomUUID()}`],
      )
    ).rows[0]!.id;
    for (const [lineNo, account, direction] of [
      [1, equity, "debit"],
      [2, ownerAccount, "credit"],
    ] as const) {
      await migrator.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,$6,'ARS')`,
        [tenantId, tx, lineNo, account, direction, amount],
      );
    }
    await migrator.query("COMMIT");
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
