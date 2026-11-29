import { randomUUID } from "node:crypto";
import type { AuthHarness } from "../../test-utils/auth-harness.js";
import { seedPerson } from "../../test-utils/management-fixtures.js";
import { seedCashAccount } from "./management-collections-fixtures.js";
import type { TenantKey } from "./installments-fixtures.js";

/**
 * Siembra de GM6-06 (alertas `owner_unsettled` y `coverage_deficit`, y `GET /overview`). Va como `migrator` (dueño con BYPASSRLS):
 * es solo siembra; las aserciones usan el job real y la API. Los asientos son balanceados y nacen en UNA transaccion (el trigger
 * diferido verifica el balance al COMMIT). `occurredOn` se fija a mano para controlar los dias sin liquidar.
 */

export type Currency = "ARS" | "USD";

type AccountSpec =
  { code: "2.1"; personId: string } | { code: "3.1" } | { code: "1.2"; cashAccountId: string };

const ACCOUNT_KIND = {
  "1.2": { type: "asset", normal: "debit" },
  "2.1": { type: "liability", normal: "credit" },
  "3.1": { type: "equity", normal: "credit" },
} as const;

async function ensureAccount(
  h: AuthHarness,
  tenantId: string,
  currency: Currency,
  spec: AccountSpec,
): Promise<string> {
  const kind = ACCOUNT_KIND[spec.code];
  const personId = "personId" in spec ? spec.personId : null;
  const cashAccountId = "cashAccountId" in spec ? spec.cashAccountId : null;
  await h.migrator.query(
    `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","personId","cashAccountId")
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [tenantId, spec.code, kind.type, kind.normal, currency, personId, cashAccountId],
  );
  const { rows } = await h.migrator.query<{ id: string }>(
    `SELECT "id" FROM "LedgerAccount"
      WHERE "tenantId" = $1 AND "code" = $2 AND "currency" = $3
        AND "personId" IS NOT DISTINCT FROM $4 AND "cashAccountId" IS NOT DISTINCT FROM $5`,
    [tenantId, spec.code, currency, personId, cashAccountId],
  );
  return rows[0]!.id;
}

export interface PostedEntry {
  debit: AccountSpec;
  credit: AccountSpec;
  amount: number;
  currency: Currency;
  occurredOn: string;
}

/** Un asiento de apertura balanceado (Debe `debit`, Haber `credit`) con la fecha de negocio indicada. */
export async function postOpening(
  h: AuthHarness,
  tenant: TenantKey,
  entry: PostedEntry,
): Promise<void> {
  const tenantId = h.seed[tenant].id;
  const { migrator } = h;
  await migrator.query("BEGIN");
  try {
    const debit = await ensureAccount(h, tenantId, entry.currency, entry.debit);
    const credit = await ensureAccount(h, tenantId, entry.currency, entry.credit);
    const tx = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
         VALUES ($1,'opening_balance',$2,'import_job',$3,$4) RETURNING "id"`,
        [tenantId, entry.occurredOn, randomUUID(), `gm606:${randomUUID()}`],
      )
    ).rows[0]!.id;
    for (const [lineNo, account, direction] of [
      [1, debit, "debit"],
      [2, credit, "credit"],
    ] as const) {
      await migrator.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [tenantId, tx, lineNo, account, direction, entry.amount, entry.currency],
      );
    }
    await migrator.query("COMMIT");
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Propietario (persona) del tenant. */
export function seedOwnerPerson(h: AuthHarness, tenant: TenantKey): Promise<string> {
  return seedPerson(h.migrator, h.seed[tenant].id, ["owner"]);
}

/** Al propietario se le acreditan `amount` en `2.1` (Debe `3.1` capital): saldo a pagar sin efectivo que lo respalde. */
export function creditOwner(
  h: AuthHarness,
  tenant: TenantKey,
  ownerId: string,
  amount: number,
  occurredOn: string,
  currency: Currency = "USD",
): Promise<void> {
  return postOpening(h, tenant, {
    debit: { code: "3.1" },
    credit: { code: "2.1", personId: ownerId },
    amount,
    currency,
    occurredOn,
  });
}

/** Se le pagan `amount` al propietario desde una caja de terceros (Debe `2.1`, Haber la caja): baja su saldo a pagar. */
export function payOwner(
  h: AuthHarness,
  tenant: TenantKey,
  ownerId: string,
  cashAccountId: string,
  amount: number,
  occurredOn: string,
  currency: Currency = "USD",
): Promise<void> {
  return postOpening(h, tenant, {
    debit: { code: "2.1", personId: ownerId },
    credit: { code: "1.2", cashAccountId },
    amount,
    currency,
    occurredOn,
  });
}

/** Una caja bancaria de terceros con `amount` de fondos (Debe la caja, Haber `3.1` capital). Devuelve el id de la caja. */
export async function seedThirdPartyCash(
  h: AuthHarness,
  tenant: TenantKey,
  amount: number,
  occurredOn: string,
  currency: Currency = "USD",
): Promise<string> {
  const cashAccountId = await seedCashAccount(h, tenant, {
    kind: "bank",
    custody: "third_party",
    currency,
  });
  if (amount > 0) await fundCash(h, tenant, cashAccountId, amount, occurredOn, currency);
  return cashAccountId;
}

export function fundCash(
  h: AuthHarness,
  tenant: TenantKey,
  cashAccountId: string,
  amount: number,
  occurredOn: string,
  currency: Currency = "USD",
): Promise<void> {
  return postOpening(h, tenant, {
    debit: { code: "1.2", cashAccountId },
    credit: { code: "3.1" },
    amount,
    currency,
    occurredOn,
  });
}

/**
 * Una liquidacion del propietario ya emitida (o anulada) el dia `issuedOn`: borrador, numero de la secuencia y emision, como el
 * servicio. Solo siembra la fila: el pago al propietario se asienta con `payOwner`.
 */
export async function seedIssuedSettlement(
  h: AuthHarness,
  tenant: TenantKey,
  ownerId: string,
  issuedOn: string,
  options: { currency?: Currency; status?: "issued" | "void" } = {},
): Promise<string> {
  const tenantId = h.seed[tenant].id;
  const userId = h.seed[tenant].ownerId;
  const { migrator } = h;
  await migrator.query("BEGIN");
  try {
    const id = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "OwnerSettlement" ("tenantId","ownerPersonId","currency","cutoffDate","createdBy")
         VALUES ($1,$2,$3,$4,$5) RETURNING "id"`,
        [tenantId, ownerId, options.currency ?? "USD", issuedOn, userId],
      )
    ).rows[0]!.id;
    const number = (
      await migrator.query<{ lastValue: number }>(
        `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'settlement',1)
         ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
         RETURNING "lastValue"`,
        [tenantId],
      )
    ).rows[0]!.lastValue;
    await migrator.query(
      `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $3, "issuedOn" = $4, "issuedBy" = $5, "updatedAt" = now()
        WHERE "id" = $1 AND "tenantId" = $2`,
      [id, tenantId, number, issuedOn, userId],
    );
    if (options.status === "void") {
      await migrator.query(
        `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = now(), "updatedAt" = now()
          WHERE "id" = $1 AND "tenantId" = $2`,
        [id, tenantId],
      );
    }
    await migrator.query("COMMIT");
    return id;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
