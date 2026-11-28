import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { AuthHarness } from "../../test-utils/auth-harness.js";
import { seedPerson } from "../../test-utils/management-fixtures.js";

/**
 * Siembra de contratos activos con su plan de cuotas para las pruebas de GM3-04 (cuotas y job `installments-generate`). Va como
 * `migrator` (dueño con BYPASSRLS): es solo siembra; las aserciones usan siempre el rol `app` o la API. Un contrato activo se
 * inserta con sus titulares al firmar en UNA transaccion (los disparadores diferidos exigen que sumen 100 %).
 */

export type TenantKey = "a" | "b";

export interface SeedTemplate {
  kind: "expenses" | "utilities" | "charge" | "discount";
  description: string;
  /** Monto positivo (el descuento tambien); `null` = variable. */
  amount: number | null;
  fromPeriod: string;
  toPeriod?: string | null;
  reimbursesExpenseId?: string | null;
}

export interface SeedContractOptions {
  tenant: TenantKey;
  startDate: string;
  endDate: string;
  baseRent: number;
  /** Primer periodo con cuota (dia 1). */
  first: string;
  dueDay?: number;
  regime?: "law27551" | "law27737" | "dnu70_2023";
  indexType?: "icl" | "ipc" | "none";
  adjustEveryMonths?: number | null;
  /** `adjustmentAnchor`; por defecto `startDate`. */
  anchor?: string;
  status?: "active" | "terminated";
  terminatedOn?: string | null;
  /** Titulares al firmar en basis points (por defecto uno solo al 100 %). */
  shares?: readonly number[];
  templates?: readonly SeedTemplate[];
  currency?: "ARS" | "USD";
  lesseeName?: string;
}

export interface SeededContract {
  id: string;
  number: number;
  ownerIds: string[];
  lesseeId: string;
  propertyId: string;
}

export async function seedActiveContract(
  h: AuthHarness,
  options: SeedContractOptions,
): Promise<SeededContract> {
  const migrator: Client = h.migrator;
  const tenantId = h.seed[options.tenant].id;
  const type = (
    await migrator.query<{ id: string }>(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ($1,'Casa') RETURNING "id"`,
      [`casa-${randomUUID().slice(0, 8)}`],
    )
  ).rows[0]!.id;
  const propertyId = (
    await migrator.query<{ id: string }>(
      `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,$3) RETURNING "id"`,
      [tenantId, type, `Calle ${randomUUID().slice(0, 6)} 123`],
    )
  ).rows[0]!.id;
  const shares = options.shares ?? [10_000];
  const ownerIds: string[] = [];
  for (let index = 0; index < shares.length; index += 1) {
    ownerIds.push(await seedPerson(migrator, tenantId, ["owner"]));
  }
  const lesseeId = await seedPerson(migrator, tenantId, ["lessee"]);
  if (options.lesseeName !== undefined) {
    await migrator.query(`UPDATE "Person" SET "name" = $2 WHERE "id" = $1`, [
      lesseeId,
      options.lesseeName,
    ]);
  }
  const number =
    1 +
    Number(
      (
        await migrator.query<{ n: string }>(
          `SELECT COALESCE(max("number"), 0) AS n FROM "LeaseContract" WHERE "tenantId" = $1`,
          [tenantId],
        )
      ).rows[0]!.n,
    );
  const indexType = options.indexType ?? "none";
  const status = options.status ?? "active";
  await migrator.query("BEGIN");
  try {
    const contractId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LeaseContract"
           ("tenantId","number","propertyId","lesseeId","regime","startDate","endDate","currency","baseRentAmount",
            "currentRentAmount","indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination","adminFeeBp",
            "adminFeeBase","status","firstInstallmentPeriod","adjustmentAnchor","activatedAt","terminatedOn","terminationReason")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$10,$11,$12,0,'owner',500,'rent',$13,$14,$15,now(),$16,$17)
         RETURNING "id"`,
        [
          tenantId,
          number,
          propertyId,
          lesseeId,
          options.regime ?? "dnu70_2023",
          options.startDate,
          options.endDate,
          options.currency ?? "ARS",
          options.baseRent,
          indexType,
          indexType === "none" ? null : (options.adjustEveryMonths ?? 6),
          options.dueDay ?? 10,
          status,
          options.first,
          options.anchor ?? options.startDate,
          status === "terminated" ? (options.terminatedOn ?? null) : null,
          status === "terminated" ? "other" : null,
        ],
      )
    ).rows[0]!.id;
    for (let index = 0; index < shares.length; index += 1) {
      await migrator.query(
        `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,$4)`,
        [tenantId, contractId, ownerIds[index], shares[index]],
      );
    }
    for (const template of options.templates ?? []) {
      await migrator.query(
        `INSERT INTO "ContractLineTemplate"
           ("tenantId","contractId","kind","description","amount","fromPeriod","toPeriod","reimbursesExpenseId")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          tenantId,
          contractId,
          template.kind,
          template.description,
          template.amount,
          template.fromPeriod,
          template.toPeriod ?? null,
          template.reimbursesExpenseId ?? null,
        ],
      );
    }
    await migrator.query("COMMIT");
    return { id: contractId, number, ownerIds, lesseeId, propertyId };
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Habilita la feature `management` del tenant (add-on). */
export async function enableManagement(h: AuthHarness, tenant: TenantKey): Promise<void> {
  await h.migrator.query(
    `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')
     ON CONFLICT DO NOTHING`,
    [h.seed[tenant].id],
  );
}

/** Ajuste de alquiler ya resuelto sembrado como `migrator` (el ciclo de los ajustes es de GM3-05). */
export async function seedAdjustment(
  h: AuthHarness,
  tenant: TenantKey,
  contractId: string,
  input: {
    effectivePeriod: string;
    status: "pending_index" | "proposed" | "applied" | "skipped" | "reverted";
    previousAmount: number;
    newAmount?: number | null;
  },
): Promise<string> {
  const withAmounts = input.status !== "pending_index" && input.status !== "skipped";
  const { rows } = await h.migrator.query<{ id: string }>(
    `INSERT INTO "RentAdjustment"
       ("tenantId","contractId","effectivePeriod","status","source","previousAmount","newAmount","startIndexDate","endIndexDate",
        "startIndexE6","endIndexE6","skipReason")
     VALUES ($1,$2,$3,$4,'index',$5,$6,$3,$3,$7,$8,$9) RETURNING "id"`,
    [
      h.seed[tenant].id,
      contractId,
      input.effectivePeriod,
      input.status,
      input.previousAmount,
      input.status === "pending_index" || input.status === "skipped"
        ? null
        : (input.newAmount ?? input.previousAmount),
      withAmounts ? 100_000_000 : null,
      withAmounts ? 106_000_000 : null,
      input.status === "skipped" ? "other" : null,
    ],
  );
  return rows[0]!.id;
}
