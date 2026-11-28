import { randomUUID } from "node:crypto";
import type { AuthHarness } from "../../test-utils/auth-harness.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import {
  seedActiveContract,
  type SeedContractOptions,
  type SeededContract,
  type TenantKey,
} from "./installments-fixtures.js";

/**
 * Siembra de las pruebas de cobros (GM4-04): cajas, condiciones de cobro del contrato y cuotas emitidas por el job real. Va como
 * `migrator` (dueño con BYPASSRLS): es solo siembra; las aserciones usan siempre la API o el rol `app`.
 */

export interface SeedCashOptions {
  name?: string;
  kind?: "cash" | "bank";
  custody?: "third_party" | "own";
  currency?: "ARS" | "USD";
  isActive?: boolean;
}

export async function seedCashAccount(
  h: AuthHarness,
  tenant: TenantKey,
  options: SeedCashOptions = {},
): Promise<string> {
  const { rows } = await h.migrator.query<{ id: string }>(
    `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency","isActive")
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING "id"`,
    [
      h.seed[tenant].id,
      options.name ?? `Banco ${randomUUID().slice(0, 8)}`,
      options.kind ?? "bank",
      options.custody ?? "third_party",
      options.currency ?? "ARS",
      options.isActive ?? true,
    ],
  );
  return rows[0]!.id;
}

export interface ContractTerms {
  lateFeeDailyBp?: number;
  lateFeeDestination?: "owner" | "agency";
  adminFeeBp?: number;
  adminFeeBase?: "rent" | "owner_collected";
}

/** Condiciones de cobro del contrato (la siembra comun las deja en 0 bp de mora y 5 % de honorarios). */
export async function setContractTerms(
  h: AuthHarness,
  contractId: string,
  terms: ContractTerms,
): Promise<void> {
  await h.migrator.query(
    `UPDATE "LeaseContract"
        SET "lateFeeDailyBp" = COALESCE($2, "lateFeeDailyBp"),
            "lateFeeDestination" = COALESCE($3, "lateFeeDestination"),
            "adminFeeBp" = COALESCE($4, "adminFeeBp"),
            "adminFeeBase" = COALESCE($5, "adminFeeBase")
      WHERE "id" = $1`,
    [
      contractId,
      terms.lateFeeDailyBp ?? null,
      terms.lateFeeDestination ?? null,
      terms.adminFeeBp ?? null,
      terms.adminFeeBase ?? null,
    ],
  );
}

export async function setAgentsCanCollect(
  h: AuthHarness,
  tenant: TenantKey,
  value: boolean,
): Promise<void> {
  await h.migrator.query(
    `UPDATE "ManagementSettings" SET "agentsCanCollect" = $2 WHERE "tenantId" = $1`,
    [h.seed[tenant].id, value],
  );
}

export interface CollectionsContract {
  contract: SeededContract;
  /** Cuotas emitidas por el job, de la mas vieja a la mas nueva. */
  installmentIds: string[];
  cashId: string;
}

/**
 * Contrato activo con sus cuotas EMITIDAS por el job al dia `generatedAt` (el reloj queda en ese instante). Sirve para armar
 * cualquier caso de oro: el alquiler base, los cargos programados y el plazo los fija `options`; las condiciones de cobro, `terms`.
 */
export async function contractWithIssuedInstallments(
  h: AuthHarness,
  options: Omit<SeedContractOptions, "tenant"> & {
    tenant?: TenantKey;
    generatedAt: string;
    terms?: ContractTerms;
    cash?: SeedCashOptions;
  },
): Promise<CollectionsContract> {
  const tenant = options.tenant ?? "a";
  const { generatedAt, terms, cash, ...seed } = options;
  const contract = await seedActiveContract(h, { ...seed, tenant });
  if (terms) await setContractTerms(h, contract.id, terms);
  h.clock.set(generatedAt);
  await generateInstallments({ sequelize: h.sequelize }, h.clock);
  const { rows } = await h.migrator.query<{ id: string }>(
    `SELECT "id" FROM "Installment" WHERE "contractId" = $1 AND "status" = 'issued' ORDER BY "periodMonth"`,
    [contract.id],
  );
  const cashId = await seedCashAccount(h, tenant, { currency: seed.currency ?? "ARS", ...cash });
  return { contract, installmentIds: rows.map((r) => r.id), cashId };
}

/** Un asiento del libro tal como lo ven las tablas de los casos de oro: cuenta, lado e importe. */
export interface LedgerRow {
  code: string;
  direction: string;
  amount: string;
  personId: string | null;
}

export async function ledgerRows(h: AuthHarness, idempotencyKey: string): Promise<LedgerRow[]> {
  const { rows } = await h.migrator.query<LedgerRow>(
    `SELECT a."code", e."direction", e."amount"::text AS "amount", a."personId"
       FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
       JOIN "LedgerAccount" a ON a."id" = e."accountId"
      WHERE t."idempotencyKey" = $1 ORDER BY e."lineNo"`,
    [idempotencyKey],
  );
  return rows;
}

/** Saldo (con el signo de su lado normal) de cada cuenta del tenant por codigo y moneda, sumando sub-cuentas. */
export async function balancesByCode(
  h: AuthHarness,
  tenant: TenantKey,
  currency = "ARS",
): Promise<Record<string, bigint>> {
  const { rows } = await h.migrator.query<{ code: string; balance: string }>(
    `SELECT a."code", sum(b."balance")::text AS "balance"
       FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
      WHERE b."tenantId" = $1 AND b."currency" = $2 GROUP BY a."code"`,
    [h.seed[tenant].id, currency],
  );
  return Object.fromEntries(rows.map((r) => [r.code, BigInt(r.balance)]));
}
