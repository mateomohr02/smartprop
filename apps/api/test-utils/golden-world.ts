import type { Express } from "express";
import request from "supertest";
import { expect } from "vitest";
import { runAdjustmentsPrepare } from "../src/worker/jobs/adjustments-prepare.js";
import { generateInstallments } from "../src/worker/jobs/installments-generate.js";
import { startAdminWorld, type AdminWorld } from "./admin-world.js";
import type { AuthHarness } from "./auth-harness.js";
import { diffSnapshots, snapshotTenant, type TenantSnapshot } from "./isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "./inventory-fixtures.js";
import { seedActiveContract as seedContractAsMigrator } from "../test/integration/installments-fixtures.js";

/**
 * Mundo de los casos de oro (GM3-11, D47.6, `docs/gestion-casos-de-oro.md`): la API real (panel y backoffice), los jobs reales del hito
 * (`installments-generate`, `adjustments-prepare`) y un reloj de prueba que se mueve dia por dia, sobre Postgres real con RLS y DOS
 * tenants. El caso de oro corre en A; B tiene su propio contrato y, al final, NO debe haber cambiado. Los jobs se corren siempre
 * acotados a un tenant (`tenantIds`): la suite de aislamiento ya prueba la pasada sobre todos.
 */
export interface GoldenWorld {
  readonly w: AdminWorld;
  readonly h: AuthHarness;
  readonly iw: InventoryWorld;
  readonly app: Express;
  /** `AAAA-MM-DDTHH:MM:SSZ` -> mueve el reloj de la prueba. */
  at(iso: string): void;
  /** Cabecera de un usuario del tenant (firmada con el reloj actual). */
  as(user: "ownerA" | "adminA" | "agentA" | "ownerB"): { Authorization: string };
  /** Cabecera del superadmin con 2FA (firmada con el reloj actual). */
  root(): Promise<{ Authorization: string }>;
  q<T extends object = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Carga un valor de indice a mano desde el backoffice (`PUT /admin/indexes/:series/:valueDate`). */
  loadIndex(series: "icl" | "ipc", valueDate: string, valueE6: number): Promise<request.Response>;
  /** Alta y activacion por la API (owner de A): titular al 100 %, inquilino y contrato. Devuelve los ids. */
  createActiveLease(input: {
    ownerName: string;
    lesseeName: string;
    contract: Record<string, unknown>;
  }): Promise<{ contractId: string; ownerPersonId: string; lesseeId: string; propertyId: string }>;
  /** Corre `installments-generate` solo para el tenant A. */
  generate(): Promise<Awaited<ReturnType<typeof generateInstallments>>>;
  /** Corre `adjustments-prepare` solo para el tenant A. */
  prepare(): Promise<Awaited<ReturnType<typeof runAdjustmentsPrepare>>>;
  /** Un contrato activo sembrado en B (con su propio plan): lo que el caso de oro de A no debe tocar. */
  seedTenantB(): Promise<void>;
  snapshotB(): Promise<TenantSnapshot>;
  expectBUnchanged(before: TenantSnapshot): Promise<void>;
  /** Cuotas del contrato en orden de periodo. */
  installments(contractId: string): Promise<
    {
      id: string;
      periodMonth: string;
      dueDate: string;
      status: string;
      total: string;
      issueTransactionId: string | null;
    }[]
  >;
  /** Movimientos de un asiento: cuenta, lado, importe y persona de la cuenta. */
  entries(transactionId: string): Promise<
    {
      code: string;
      direction: string;
      amount: string;
      personId: string | null;
      contractId: string | null;
    }[]
  >;
  /** Saldo (debitos - creditos, en centavos) de la cuenta de un codigo de un tenant, opcionalmente de una persona o contrato. */
  balance(
    tenant: "a" | "b",
    code: string,
    owner?: { personId?: string; contractId?: string },
  ): Promise<bigint>;
  close(): Promise<void>;
}

export async function startGoldenWorld(): Promise<GoldenWorld> {
  const w = await startAdminWorld();
  const { h } = w;
  const iw = await prepareInventoryWorld(h);
  for (const tenant of ["a", "b"] as const) {
    await h.migrator.query(
      `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')
       ON CONFLICT DO NOTHING`,
      [h.seed[tenant].id],
    );
  }
  await w.signInRoot();
  // Las sesiones sembradas vencen a los 30 dias reales: se extienden para poder mover el reloj a 2027 y 2028.
  await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
  await h.migrator.query(`DELETE FROM "IndexValue"`);
  const rootId = (
    await h.migrator.query<{ id: string }>(`SELECT "id" FROM "User" WHERE "role" = 'superadmin'`)
  ).rows[0]!.id;

  const q = async <T extends object = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> => (await h.migrator.query(sql, params)).rows as T[];

  const world: GoldenWorld = {
    w,
    h,
    iw,
    app: w.app,
    at: (iso) => h.clock.set(iso),
    as: (user) => iw.as(user),
    async root() {
      // Las sesiones sembradas vencen a los 30 dias reales: se extienden para poder mover el reloj a 2027 y 2028.
      await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
      const family = (
        await q<{ familyId: string }>(
          `SELECT "familyId" FROM "RefreshToken"
            WHERE "userId" = $1 AND "mfaVerifiedAt" IS NOT NULL AND "revokedAt" IS NULL ORDER BY "createdAt" DESC LIMIT 1`,
          [rootId],
        )
      )[0]!.familyId;
      const token = h.jwt.sign({
        sub: rootId,
        sid: family,
        tid: null,
        role: "superadmin",
        mfa: true,
      });
      return { Authorization: `Bearer ${token}` };
    },
    q,
    async createActiveLease({ ownerName, lesseeName, contract }) {
      const MGMT = "/api/v1/management";
      const person = async (name: string, role: string): Promise<string> => {
        const res = await iw.post("ownerA", `${MGMT}/people`, {
          kind: "natural",
          name,
          roles: [role],
        });
        expect(res.status, res.text).toBe(201);
        return res.body.data.id as string;
      };
      const ownerPersonId = await person(ownerName, "owner");
      const lesseeId = await person(lesseeName, "lessee");
      const propertyId = await iw.createProperty("ownerA");
      const owners = await iw.put("ownerA", `${MGMT}/properties/${propertyId}/owners`, {
        owners: [{ personId: ownerPersonId, shareBp: 10_000 }],
      });
      expect(owners.status, owners.text).toBe(200);
      const created = await iw.post("ownerA", `${MGMT}/contracts`, {
        propertyId,
        lesseeId,
        currency: "ARS",
        dueDay: 10,
        lateFeeDailyBp: 0,
        lateFeeDestination: "owner",
        adminFeeBase: "rent",
        ...contract,
      });
      expect(created.status, created.text).toBe(201);
      const contractId = created.body.data.id as string;
      const activated = await iw.post("ownerA", `${MGMT}/contracts/${contractId}/activate`, {});
      expect(activated.status, activated.text).toBe(200);
      return { contractId, ownerPersonId, lesseeId, propertyId };
    },
    async loadIndex(series, valueDate, valueE6) {
      return request(w.app)
        .put(`/api/v1/admin/indexes/${series}/${valueDate}`)
        .set(await world.root())
        .send({ valueE6 });
    },
    generate: () =>
      generateInstallments({ sequelize: h.sequelize }, h.clock, { tenantIds: [h.seed.a.id] }),
    prepare: () =>
      runAdjustmentsPrepare({ sequelize: h.sequelize }, h.clock, { tenantIds: [h.seed.a.id] }),
    async seedTenantB() {
      await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
      await seedContractAsMigrator(h, {
        tenant: "b",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 31_000_000,
        first: "2026-01-01",
        regime: "dnu70_2023",
        indexType: "ipc",
        adjustEveryMonths: 3,
      });
    },
    snapshotB: () => snapshotTenant(h.migrator, h.seed.b.id),
    async expectBUnchanged(before) {
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    },
    installments: (contractId) =>
      q(
        `SELECT "id", to_char("periodMonth",'YYYY-MM-DD') AS "periodMonth", to_char("dueDate",'YYYY-MM-DD') AS "dueDate",
                "status", "totalAmount"::text AS "total", "issueTransactionId"
           FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth"`,
        [contractId],
      ),
    entries: (transactionId) =>
      q(
        `SELECT a."code", e."direction", e."amount"::text AS "amount", a."personId", a."contractId"
           FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
          WHERE e."transactionId" = $1 ORDER BY e."lineNo"`,
        [transactionId],
      ),
    async balance(tenant, code, owner = {}) {
      const rows = await q<{ net: string }>(
        `SELECT COALESCE(sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END), 0)::text AS net
           FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
          WHERE a."tenantId" = $1 AND a."code" = $2
            AND ($3::uuid IS NULL OR a."personId" = $3) AND ($4::uuid IS NULL OR a."contractId" = $4)`,
        [h.seed[tenant].id, code, owner.personId ?? null, owner.contractId ?? null],
      );
      return BigInt(rows[0]!.net);
    },
    close: () => w.close(),
  };
  return world;
}
