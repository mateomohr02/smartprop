import { randomUUID } from "node:crypto";
import {
  CASH_TRANSFER_KINDS,
  CASH_TRANSFER_STATUSES,
  EXPENSE_CATEGORIES,
  EXPENSE_CHARGED_TO,
  EXPENSE_STATUSES,
  SETTLEMENT_LINE_KINDS,
  SETTLEMENT_LINE_REFERENCE_TYPES,
  SETTLEMENT_STATUSES,
} from "@smartprop/shared";
import type { Client } from "pg";
import type { Model, ModelStatic, Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigrator } from "../../src/db/migrator.js";
import {
  CashTransferModel,
  ExpenseModel,
  ExpenseOwnerShareModel,
  OwnerSettlementModel,
  SettlementLineModel,
  initModels,
} from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY, type ModelRegistration } from "../../src/db/tenant-models.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { inContext } from "../../test-utils/db-context.js";
import { seedDraftContract, seedPerson } from "../../test-utils/management-fixtures.js";
import { connectSequelize, migrationsFrom, revertedDownTo } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";
import { seedTwoTenants, type SeededTenant, type SeedResult } from "../../test-utils/seed.js";

const NAME = "067-management-settlements-cash";
const TENANT_TABLES = [
  "CashTransfer",
  "Expense",
  "ExpenseOwnerShare",
  "OwnerSettlement",
  "SettlementLine",
] as const;
const FUNCTIONS = [
  "cash_transfer_complete_check",
  "cash_transfer_guard",
  "expense_complete_check",
  "expense_guard",
  "expense_owner_share_guard",
  "owner_settlement_coherent",
  "owner_settlement_complete_check",
  "owner_settlement_guard",
  "owner_settlement_number_check",
  "owner_share_mark_guard",
  "settlement_line_guard",
];
const REGISTRY = MODEL_REGISTRY as Record<string, ModelRegistration>;
const CHECK = "23514";
const APPEND_ONLY = "23001";
const FK = "23503";
const UNIQUE = "23505";
const PRIVILEGE = "42501";

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

/**
 * Migración 067 (D47, D48, GM5-02): `Expense`, `ExpenseOwnerShare`, `OwnerSettlement`, `SettlementLine` y `CashTransfer`, contra un
 * Postgres real con RLS. Cubre SEC-20 (esquema, RLS, privilegios, guard del ORM y registro), SEC-21 (FK compuestas: nada de A apunta a un
 * recurso de B), SEC-22 (`SettlementLine` append-only desde que se emite), INV-12 (un ítem en una sola liquidación no anulada, con el
 * diferido que exige que las marcas y las líneas coincidan), la numeración de liquidaciones sin saltos, la máquina de estados de L18, el
 * intento de pago (O-57), el arrastre (O-59) y las reglas de gastos (L19) y traspasos (L18-22..24, L22-13). Los módulos `expenses`,
 * `settlements` y `cash` (GM5-03 a GM5-05) y la suite de aislamiento del hito (GM5-11) lo repiten sobre los servicios y los endpoints.
 */
describe("migración 067 · gastos, liquidaciones, líneas y traspasos de la gestión (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let app: Client;
  let sequelize: Sequelize;
  let appSequelize: Sequelize;
  let seed: SeedResult;
  let a: SeededTenant;
  let b: SeededTenant;
  /** Cajas de A que la siembra común no trae: efectivo propio, banco propio y efectivo de terceros en USD. */
  let ownCashId: string;
  let ownBankId: string;
  let usdCashId: string;

  const scalar = async <T>(sql: string, params: unknown[] = []): Promise<T> =>
    (await migrator.query<{ v: T }>(sql, params)).rows[0]!.v;

  interface Ctx {
    tenantId?: string;
    role?: "system" | "superadmin";
    userId?: string;
  }

  /** Transacción real de `app` con el contexto dado: `fn` y COMMIT (los diferidos corren acá); un fallo hace ROLLBACK y se relanza. */
  async function commit<T>(ctx: Ctx, fn: (client: Client) => Promise<T>): Promise<T> {
    await app.query("BEGIN");
    try {
      await app.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.role', $2, true),
                set_config('app.user_id', $3, true)`,
        [ctx.tenantId ?? "", ctx.role ?? "", ctx.userId ?? ""],
      );
      const result = await fn(app);
      await app.query("COMMIT");
      return result;
    } catch (error) {
      await app.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  const commitAs = <T>(tenantId: string, fn: (client: Client) => Promise<T>): Promise<T> =>
    commit({ tenantId }, fn);

  /** Transacción del `migrator` (dueño con BYPASSRLS): siembra y arreglos. */
  async function commitMigrator<T>(fn: (client: Client) => Promise<T>): Promise<T> {
    await migrator.query("BEGIN");
    try {
      const result = await fn(migrator);
      await migrator.query("COMMIT");
      return result;
    } catch (error) {
      await migrator.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  async function failure(operation: Promise<unknown>): Promise<PgError | null> {
    try {
      await operation;
      return null;
    } catch (error) {
      return error as PgError;
    }
  }

  async function expectFails(
    operation: Promise<unknown>,
    code: string,
    constraint?: string,
  ): Promise<void> {
    const error = await failure(operation);
    expect(error, `se esperaba el error ${code} ${constraint ?? ""}`).not.toBeNull();
    expect(error?.code, error?.message).toBe(code);
    if (constraint) expect(error?.constraint, error?.message).toBe(constraint);
  }

  async function insertRow(
    client: Client,
    table: string,
    values: Record<string, unknown>,
  ): Promise<string> {
    const columns = Object.keys(values);
    const placeholders = columns.map((_, index) => `$${String(index + 1)}`);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(",")})
       VALUES (${placeholders.join(",")}) RETURNING "id"`,
      columns.map((column) => values[column]),
    );
    return rows[0]!.id;
  }

  /** Asiento balanceado del tenant (caja contra ingreso) con el origen dado, sembrado como lo hace el libro. */
  async function ledgerTx(
    w: SeededTenant,
    kind: string,
    sourceType: string,
    sourceId: string = randomUUID(),
  ): Promise<string> {
    const incomeId = await scalar<string>(
      `SELECT "id" AS v FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '4.1'`,
      [w.id],
    );
    return commitMigrator(async (client) => {
      const txId = await insertRow(client, "LedgerTransaction", {
        tenantId: w.id,
        kind,
        occurredOn: "2040-01-15",
        sourceType,
        sourceId,
        idempotencyKey: `m067:${randomUUID()}`,
      });
      await client.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,1,$3,'debit',100,'ARS'), ($1,$2,2,$4,'credit',100,'ARS')`,
        [w.id, txId, w.ledgerAccountId, incomeId],
      );
      return txId;
    });
  }

  /** Reversa del asiento dado: mismo origen, movimientos con el lado invertido. */
  async function reversalTx(
    w: SeededTenant,
    originalId: string,
    sourceType: string,
    sourceId: string,
  ): Promise<string> {
    const incomeId = await scalar<string>(
      `SELECT "id" AS v FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '4.1'`,
      [w.id],
    );
    return commitMigrator(async (client) => {
      const txId = await insertRow(client, "LedgerTransaction", {
        tenantId: w.id,
        kind: "reversal",
        occurredOn: "2040-01-16",
        sourceType,
        sourceId,
        idempotencyKey: `m067:${randomUUID()}`,
        reversesTransactionId: originalId,
        reasonCode: "duplicate",
      });
      await client.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,1,$3,'credit',100,'ARS'), ($1,$2,2,$4,'debit',100,'ARS')`,
        [w.id, txId, w.ledgerAccountId, incomeId],
      );
      return txId;
    });
  }

  const newOwner = (w: SeededTenant): Promise<string> => seedPerson(migrator, w.id, ["owner"]);

  /** Parte de cobro (sobre el cobro sembrado) de un propietario nuevo: la unidad que entra a una liquidación. */
  async function payShare(
    w: SeededTenant,
    ownerPersonId: string,
    amounts: {
      gross?: number;
      lateFee?: number;
      fee?: number;
      kind?: "collection" | "reversal";
    } = {},
  ): Promise<string> {
    const sign = amounts.kind === "reversal" ? -1 : 1;
    return commitAs(w.id, (client) =>
      insertRow(client, "PaymentOwnerShare", {
        tenantId: w.id,
        paymentId: w.leasePaymentId,
        ownerPersonId,
        kind: amounts.kind ?? "collection",
        grossAmount: sign * (amounts.gross ?? 100_000),
        lateFeeAmount: sign * (amounts.lateFee ?? 0),
        feeAmount: sign * (amounts.fee ?? 6_000),
      }),
    );
  }

  interface Owned {
    propertyId: string;
    contractId: string;
  }

  /** Inmueble y contrato (en borrador) propios con esos titulares: `[personaId, shareBp]`, que suman 10000. */
  async function ownedContract(
    w: SeededTenant,
    owners: readonly (readonly [string, number])[],
  ): Promise<Owned> {
    const contractId = await seedDraftContract(migrator, w.id);
    const propertyId = await scalar<string>(
      `SELECT "propertyId" AS v FROM "LeaseContract" WHERE "id" = $1`,
      [contractId],
    );
    await commitMigrator(async (client) => {
      for (const [personId, shareBp] of owners) {
        await insertRow(client, "PropertyOwner", { tenantId: w.id, propertyId, personId, shareBp });
        await insertRow(client, "LeaseContractOwner", {
          tenantId: w.id,
          contractId,
          personId,
          shareBp,
        });
      }
    });
    return { propertyId, contractId };
  }

  const supplierOf = (w: SeededTenant): string => w.supplierPersonId;

  function expenseValues(
    w: SeededTenant,
    id: string,
    txId: string,
    owned: Owned,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id,
      tenantId: w.id,
      chargedTo: "owner",
      propertyId: owned.propertyId,
      contractId: owned.contractId,
      supplierId: supplierOf(w),
      category: "repair",
      description: "Arreglo de la caldera",
      amount: 100_000,
      currency: "ARS",
      incurredOn: "2026-03-01",
      registerTransactionId: txId,
      idempotencyKey: `expense-${randomUUID()}`,
      requestHash: "a".repeat(64),
      createdBy: w.ownerId,
      ...extra,
    };
  }

  interface CreatedExpense {
    id: string;
    txId: string;
    owned: Owned;
    shareIds: string[];
  }

  /**
   * Flujo del servicio de gastos con `app`, en UNA transacción: el gasto (registrado) y una parte por titular. Por defecto, a cargo del
   * propietario, con un titular al 100 %. El asiento de reconocimiento se siembra antes (lo postea el libro).
   */
  async function createExpense(
    w: SeededTenant,
    options: {
      splits: readonly (readonly [personId: string, amount: number])[];
      owned: Owned;
      extra?: Record<string, unknown>;
    },
  ): Promise<CreatedExpense> {
    const id = randomUUID();
    const txId = await ledgerTx(w, "expense_register", "expense", id);
    const amount = options.splits.reduce((sum, [, part]) => sum + part, 0);
    const shareIds = await commitAs(w.id, async (client) => {
      await insertRow(
        client,
        "Expense",
        expenseValues(w, id, txId, options.owned, { amount, ...options.extra }),
      );
      const ids: string[] = [];
      for (const [ownerPersonId, part] of options.splits) {
        ids.push(
          await insertRow(client, "ExpenseOwnerShare", {
            tenantId: w.id,
            expenseId: id,
            ownerPersonId,
            amount: part,
          }),
        );
      }
      return ids;
    });
    return { id, txId, owned: options.owned, shareIds };
  }

  /** Pagar un gasto registrado, como el servicio: el asiento de pago se siembra antes y el UPDATE lo hace `app`. */
  async function payExpense(
    w: SeededTenant,
    expenseId: string,
    cashAccountId: string,
  ): Promise<void> {
    const txId = await ledgerTx(w, "expense_payment", "expense", expenseId);
    await commitAs(w.id, (client) =>
      client.query(
        `UPDATE "Expense" SET "status" = 'paid', "paidOn" = '2026-03-05', "paidCashAccountId" = $3, "payTransactionId" = $4,
                "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
        [expenseId, w.id, cashAccountId, txId],
      ),
    );
  }

  /** Próximo número de liquidación: avanza `ManagementSequence('settlement')` de a uno, como el servicio. */
  async function nextSettlementNumber(client: Client, w: SeededTenant): Promise<number> {
    const { rows } = await client.query<{ lastValue: number }>(
      `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'settlement',1)
       ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
       RETURNING "lastValue"`,
      [w.id],
    );
    return rows[0]!.lastValue;
  }

  interface LineSpec {
    kind: string;
    referenceType: string;
    referenceId: string;
    contractId: string | null;
    propertyId: string | null;
    amount: number;
  }

  interface ItemSet {
    payShareIds?: readonly string[];
    expenseShareIds?: readonly string[];
    /** Liquidaciones cerradas anteriores cuyo resultado negativo se arrastra. */
    carryIds?: readonly string[];
  }

  /** Líneas y totales de los ítems, como los calcula el servicio (importes con signo; un importe nulo no genera línea). */
  async function linesFor(
    client: Client,
    w: SeededTenant,
    items: ItemSet,
  ): Promise<{
    lines: LineSpec[];
    totals: Record<string, number>;
  }> {
    const lines: LineSpec[] = [];
    const pay = await client.query<{
      id: string;
      kind: string;
      gross: number;
      late: number;
      fee: number;
    }>(
      `SELECT "id", "kind", "grossAmount"::int AS gross, "lateFeeAmount"::int AS late, "feeAmount"::int AS fee
         FROM "PaymentOwnerShare" WHERE "id" = ANY($1::uuid[]) ORDER BY "id"`,
      [items.payShareIds ?? []],
    );
    for (const p of pay.rows) {
      const base = {
        referenceType: "payment_owner_share",
        referenceId: p.id,
        contractId: w.contractId,
        propertyId: w.propertyId,
      };
      if (p.gross !== 0) {
        lines.push({
          ...base,
          kind: p.kind === "collection" ? "collection" : "reversal",
          amount: p.gross,
        });
      }
      if (p.late !== 0) lines.push({ ...base, kind: "late_fee", amount: p.late });
      if (p.fee !== 0) lines.push({ ...base, kind: "fee", amount: -p.fee });
    }
    const exp = await client.query<{
      id: string;
      amount: number;
      contractId: string | null;
      propertyId: string | null;
    }>(
      `SELECT x."id", x."amount"::int AS amount, e."contractId", e."propertyId"
         FROM "ExpenseOwnerShare" x JOIN "Expense" e ON e."id" = x."expenseId" AND e."tenantId" = x."tenantId"
        WHERE x."id" = ANY($1::uuid[]) ORDER BY x."id"`,
      [items.expenseShareIds ?? []],
    );
    for (const e of exp.rows) {
      lines.push({
        kind: "expense",
        referenceType: "expense_owner_share",
        referenceId: e.id,
        contractId: e.contractId,
        propertyId: e.propertyId,
        amount: -e.amount,
      });
    }
    const carry = await client.query<{ id: string; net: number }>(
      `SELECT "id", "netAmount"::int AS net FROM "OwnerSettlement" WHERE "id" = ANY($1::uuid[]) ORDER BY "id"`,
      [items.carryIds ?? []],
    );
    for (const c of carry.rows) {
      if (c.net === 0) continue;
      lines.push({
        kind: "carryover",
        referenceType: "owner_settlement",
        referenceId: c.id,
        contractId: null,
        propertyId: null,
        amount: c.net,
      });
    }
    const sum = (kinds: string[]): number =>
      lines.filter((l) => kinds.includes(l.kind)).reduce((total, l) => total + l.amount, 0);
    const grossAmount = sum(["collection", "reversal"]);
    const lateFeeAmount = sum(["late_fee"]);
    const feeAmount = -sum(["fee"]);
    const expenseAmount = -sum(["expense"]);
    const carryoverAmount = sum(["carryover"]);
    return {
      lines,
      totals: {
        grossAmount,
        lateFeeAmount,
        feeAmount,
        expenseAmount,
        carryoverAmount,
        netAmount: grossAmount + lateFeeAmount - feeAmount - expenseAmount + carryoverAmount,
      },
    };
  }

  /** Borrador con sus líneas (flujo del servicio al crear o recalcular). No marca nada: un borrador es una vista previa. */
  async function draftOf(
    client: Client,
    w: SeededTenant,
    ownerPersonId: string,
    items: ItemSet,
    currency = "ARS",
  ): Promise<{ id: string; lines: LineSpec[]; totals: Record<string, number> }> {
    const { lines, totals } = await linesFor(client, w, items);
    const id = await insertRow(client, "OwnerSettlement", {
      tenantId: w.id,
      ownerPersonId,
      currency,
      cutoffDate: "2026-03-31",
      createdBy: w.ownerId,
      ...totals,
    });
    for (const [index, line] of lines.entries()) {
      await insertRow(client, "SettlementLine", {
        tenantId: w.id,
        settlementId: id,
        position: index + 1,
        ...line,
      });
    }
    return { id, lines, totals };
  }

  /** Emite el borrador y marca sus partes y arrastres, como el servicio, en la MISMA transacción. */
  async function issueDraft(
    client: Client,
    w: SeededTenant,
    settlementId: string,
    items: ItemSet,
  ): Promise<number> {
    const number = await nextSettlementNumber(client, w);
    await client.query(
      `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $3, "issuedOn" = '2026-04-01', "issuedBy" = $4,
              "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
      [settlementId, w.id, number, w.ownerId],
    );
    await client.query(
      `UPDATE "PaymentOwnerShare" SET "settlementId" = $2, "updatedAt" = now() WHERE "id" = ANY($1::uuid[])`,
      [items.payShareIds ?? [], settlementId],
    );
    await client.query(
      `UPDATE "ExpenseOwnerShare" SET "settlementId" = $2, "updatedAt" = now() WHERE "id" = ANY($1::uuid[])`,
      [items.expenseShareIds ?? [], settlementId],
    );
    await client.query(
      `UPDATE "OwnerSettlement" SET "carriedIntoSettlementId" = $2, "updatedAt" = now() WHERE "id" = ANY($1::uuid[])`,
      [items.carryIds ?? [], settlementId],
    );
    return number;
  }

  /** Crea y emite una liquidación completa (borrador, líneas, número y marcas) en una transacción de `app`. */
  async function issuedSettlement(
    w: SeededTenant,
    ownerPersonId: string,
    items: ItemSet,
  ): Promise<{ id: string; number: number; net: number }> {
    return commitAs(w.id, async (client) => {
      const draft = await draftOf(client, w, ownerPersonId, items);
      const number = await issueDraft(client, w, draft.id, items);
      return { id: draft.id, number, net: draft.totals.netAmount! };
    });
  }

  /** Paga (o cierra, con neto <= 0) una liquidación emitida, como el servicio. */
  async function paySettlement(
    w: SeededTenant,
    settlementId: string,
    net: number,
    cashAccountId: string = w.cashAccountId,
  ): Promise<void> {
    const txId = net > 0 ? await ledgerTx(w, "settlement_payment", "owner_settlement") : null;
    await commitAs(w.id, (client) =>
      client.query(
        `UPDATE "OwnerSettlement"
            SET "status" = 'paid', "paidOn" = '2026-04-02', "paidBy" = $3, "paidCashAccountId" = $4, "payTransactionId" = $5,
                "payAttempt" = "payAttempt" + 1, "updatedAt" = now()
          WHERE "id" = $1 AND "tenantId" = $2`,
        [settlementId, w.id, w.ownerId, net > 0 ? cashAccountId : null, txId],
      ),
    );
  }

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    app = await pg.connect("app");
    sequelize = connectSequelize(pg.migratorUri);
    appSequelize = connectSequelize(pg.appUri);
    initModels(appSequelize);
    seed = await seedTwoTenants(migrator);
    a = seed.a;
    b = seed.b;
    const account = (name: string, kind: string, custody: string, currency: string) =>
      insertRow(migrator, "CashAccount", {
        tenantId: a.id,
        name,
        kind,
        custody,
        currency,
      });
    ownCashId = await account("Caja propia a", "cash", "own", "ARS");
    ownBankId = await account("Banco propio a", "bank", "own", "ARS");
    usdCashId = await account("Caja USD a", "cash", "third_party", "USD");
  }, 240_000);

  afterAll(async () => {
    await appSequelize?.close();
    await sequelize?.close();
    await app?.end();
    await migrator?.end();
    await pg?.stop();
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("esquema, RLS y privilegios (SEC-20)", () => {
    it("las cinco tablas tienen RLS ENABLE + FORCE y tenantId NOT NULL", async () => {
      const { rows } = await migrator.query<{ relname: string; rls: boolean; force: boolean }>(
        `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class
          WHERE relname = ANY($1) AND relkind = 'r' ORDER BY relname`,
        [[...TENANT_TABLES]],
      );
      expect(rows.map((r) => [r.relname, r.rls, r.force])).toEqual(
        [...TENANT_TABLES].sort().map((table) => [table, true, true]),
      );
      for (const table of TENANT_TABLES) {
        expect(
          await scalar<string>(
            `SELECT is_nullable AS v FROM information_schema.columns
              WHERE table_name = $1 AND column_name = 'tenantId'`,
            [table],
          ),
          table,
        ).toBe("NO");
      }
    });

    it("Expense, ExpenseOwnerShare, OwnerSettlement y CashTransfer: UNA política tenant_isolation, sin nada para superadmin ni system (D47.5)", async () => {
      for (const table of ["Expense", "ExpenseOwnerShare", "OwnerSettlement", "CashTransfer"]) {
        const { rows } = await migrator.query<{
          policyname: string;
          cmd: string;
          qual: string;
          with_check: string;
        }>(
          `SELECT policyname, cmd, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND tablename = $1`,
          [table],
        );
        expect(
          rows.map((r) => [r.policyname, r.cmd]),
          table,
        ).toEqual([["tenant_isolation", "ALL"]]);
        for (const expr of [rows[0]!.qual, rows[0]!.with_check]) {
          expect(expr).toContain("NULLIF");
          expect(expr).toContain("app.role");
          expect(expr).not.toMatch(/superadmin|system/);
        }
      }
    });

    it("SettlementLine: políticas solo de SELECT, INSERT y DELETE; ninguna de UPDATE (capa 2 de §8.6)", async () => {
      const { rows } = await migrator.query<{
        policyname: string;
        cmd: string;
        qual: string | null;
      }>(
        `SELECT policyname, cmd, qual FROM pg_policies
          WHERE schemaname = 'public' AND tablename = 'SettlementLine' ORDER BY policyname`,
      );
      expect(rows.map((r) => [r.policyname, r.cmd])).toEqual([
        ["tenant_isolation_delete", "DELETE"],
        ["tenant_isolation_insert", "INSERT"],
        ["tenant_isolation_select", "SELECT"],
      ]);
      expect(rows.find((r) => r.cmd === "SELECT")!.qual).not.toMatch(/superadmin|system/);
    });

    it("privilegios de app exactos y coherentes con MODEL_REGISTRY: sin DELETE (salvo las líneas), sin TRUNCATE, REFERENCES ni TRIGGER", async () => {
      for (const table of TENANT_TABLES) {
        const { rows } = await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants
            WHERE table_name = $1 AND grantee = 'app' ORDER BY 1`,
          [table],
        );
        const expected =
          table === "SettlementLine"
            ? ["DELETE", "INSERT", "SELECT"]
            : ["INSERT", "SELECT", "UPDATE"];
        expect(
          rows.map((r) => r.privilege_type),
          table,
        ).toEqual(expected);
        expect(REGISTRY[table]!.scope, table).toBe("tenant-column");
        expect([...(REGISTRY[table]!.appPrivileges ?? [])].sort(), table).toEqual(expected);
        expect(REGISTRY[table]!.superadminRead).toBeUndefined();
        expect(REGISTRY[table]!.nullInsert).toBeUndefined();
      }
      const readonlyGrants = await scalar<number>(
        `SELECT count(*)::int AS v FROM information_schema.role_table_grants
          WHERE table_name = ANY($1) AND grantee = 'readonly'`,
        [[...TENANT_TABLES]],
      );
      expect(readonlyGrants).toBe(0);
    });

    it("sin funciones SECURITY DEFINER nuevas: las de la 067 son SECURITY INVOKER con search_path fijo", async () => {
      const { rows } = await migrator.query<{
        proname: string;
        prosecdef: boolean;
        config: string[] | null;
      }>(
        `SELECT proname, prosecdef, proconfig AS config FROM pg_proc WHERE proname = ANY($1) ORDER BY 1`,
        [FUNCTIONS],
      );
      expect(rows.map((r) => r.proname)).toEqual([...FUNCTIONS].sort());
      for (const row of rows) {
        expect(row.prosecdef, row.proname).toBe(false);
        expect(row.config?.join(","), row.proname).toContain("search_path=pg_catalog, pg_temp");
      }
      // Siguen siendo exactamente las cinco de D20 ampliada.
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );
    });

    it("todos los disparadores de la 067 están en ENABLE ALWAYS y los diferidos son DEFERRABLE INITIALLY DEFERRED", async () => {
      const { rows } = await migrator.query<{
        tgname: string;
        tgenabled: string;
        tgdeferrable: boolean;
        tginitdeferred: boolean;
      }>(
        `SELECT t.tgname, t.tgenabled, t.tgdeferrable, t.tginitdeferred FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
          WHERE (c.relname = ANY($1) OR t.tgname IN ('PaymentOwnerShare_mark_guard', 'PaymentOwnerShare_settlement_complete'))
            AND NOT t.tgisinternal ORDER BY 1`,
        [[...TENANT_TABLES]],
      );
      expect(rows.map((r) => r.tgname)).toEqual([
        "CashTransfer_complete",
        "CashTransfer_guard",
        "ExpenseOwnerShare_complete",
        "ExpenseOwnerShare_guard",
        "ExpenseOwnerShare_mark_guard",
        "ExpenseOwnerShare_settlement_complete",
        "Expense_complete",
        "Expense_guard",
        "OwnerSettlement_complete",
        "OwnerSettlement_guard",
        "OwnerSettlement_no_delete",
        "OwnerSettlement_no_truncate",
        "OwnerSettlement_number",
        "PaymentOwnerShare_mark_guard",
        "PaymentOwnerShare_settlement_complete",
        "SettlementLine_complete",
        "SettlementLine_guard",
        "SettlementLine_no_truncate",
      ]);
      for (const row of rows) expect(row.tgenabled, row.tgname).toBe("A");
      expect(rows.filter((r) => r.tgdeferrable && r.tginitdeferred).map((r) => r.tgname)).toEqual([
        "CashTransfer_complete",
        "ExpenseOwnerShare_complete",
        "ExpenseOwnerShare_settlement_complete",
        "Expense_complete",
        "OwnerSettlement_complete",
        "OwnerSettlement_number",
        "PaymentOwnerShare_settlement_complete",
        "SettlementLine_complete",
      ]);
    });

    it("app no puede apagar un disparador (no es dueño de la tabla)", async () => {
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`ALTER TABLE "SettlementLine" DISABLE TRIGGER "SettlementLine_guard"`),
        ),
        PRIVILEGE,
      );
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(
            `ALTER TABLE "PaymentOwnerShare" DISABLE TRIGGER "PaymentOwnerShare_settlement_complete"`,
          ),
        ),
        PRIVILEGE,
      );
    });

    it("cada tabla tiene un índice que empieza por tenantId; unicidades de clave, número, partes y único borrador", async () => {
      for (const table of TENANT_TABLES) {
        const { rows } = await migrator.query<{ first: string }>(
          `SELECT (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = i.indkey[0]) AS first
             FROM pg_index i WHERE i.indrelid = $1::regclass`,
          [`"${table}"`],
        );
        expect(
          rows.some((r) => r.first === "tenantId"),
          table,
        ).toBe(true);
      }
      const { rows } = await migrator.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = ANY($1) AND indexdef LIKE 'CREATE UNIQUE%'`,
        [[...TENANT_TABLES]],
      );
      const byName = Object.fromEntries(rows.map((r) => [r.indexname, r.indexdef]));
      expect(Object.keys(byName)).toEqual(
        expect.arrayContaining([
          "Expense_idempotencyKey_key",
          "Expense_registerTransactionId_key",
          "ExpenseOwnerShare_expense_owner_key",
          "OwnerSettlement_number_key",
          "OwnerSettlement_one_draft_key",
          "SettlementLine_position_key",
          "SettlementLine_reference_key",
          "CashTransfer_idempotencyKey_key",
        ]),
      );
      expect(byName.OwnerSettlement_one_draft_key).toContain(
        `("tenantId", "ownerPersonId", currency)`,
      );
      expect(byName.OwnerSettlement_one_draft_key).toContain("status = 'draft'");
      expect(byName.OwnerSettlement_number_key).toContain('("tenantId", number)');
    });

    it("los CHECK de enums coinciden con packages/shared", async () => {
      const defs = await migrator.query<{ conname: string; def: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conname IN ('Expense_chargedTo_check','Expense_category_check','Expense_status_check','OwnerSettlement_status_check',
                            'SettlementLine_kind_check','SettlementLine_referenceType_check','CashTransfer_kind_check',
                            'CashTransfer_status_check')`,
      );
      const by = Object.fromEntries(defs.rows.map((r) => [r.conname, r.def]));
      const cases: [string, readonly string[]][] = [
        ["Expense_chargedTo_check", EXPENSE_CHARGED_TO],
        ["Expense_category_check", EXPENSE_CATEGORIES],
        ["Expense_status_check", EXPENSE_STATUSES],
        ["OwnerSettlement_status_check", SETTLEMENT_STATUSES],
        ["SettlementLine_kind_check", SETTLEMENT_LINE_KINDS],
        ["SettlementLine_referenceType_check", SETTLEMENT_LINE_REFERENCE_TYPES],
        ["CashTransfer_kind_check", CASH_TRANSFER_KINDS],
        ["CashTransfer_status_check", CASH_TRANSFER_STATUSES],
      ];
      for (const [name, values] of cases) {
        expect(by[name], name).toBeDefined();
        for (const value of values) expect(by[name], `${name} ${value}`).toContain(`'${value}'`);
      }
    });

    it("la 067 cierra las FK que las anteriores dejaron abiertas (PaymentOwnerShare, ContractLineTemplate, InstallmentLine)", async () => {
      const { rows } = await migrator.query<{ conname: string; def: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conname IN ('PaymentOwnerShare_settlement_fkey','ContractLineTemplate_reimbursesExpense_fkey',
                            'InstallmentLine_reimbursesExpense_fkey') ORDER BY 1`,
      );
      expect(rows.map((r) => r.conname)).toEqual([
        "ContractLineTemplate_reimbursesExpense_fkey",
        "InstallmentLine_reimbursesExpense_fkey",
        "PaymentOwnerShare_settlement_fkey",
      ]);
      expect(rows[0]!.def).toContain(`("reimbursesExpenseId", "tenantId") REFERENCES "Expense"`);
      expect(rows[2]!.def).toContain(`("settlementId", "tenantId") REFERENCES "OwnerSettlement"`);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("RLS de las tablas de tenant (SEC-10, SEC-11, SEC-12)", () => {
    it("sin app.tenant_id las cinco tablas devuelven 0 filas (falla cerrado)", async () => {
      for (const table of TENANT_TABLES) {
        const rows = await inContext(
          app,
          null,
          async (client) => (await client.query(`SELECT 1 FROM "${table}"`)).rowCount,
        );
        expect(rows, table).toBe(0);
      }
    });

    it("con el tenant A solo ven filas de A; con superadmin o system, ninguna (aunque lleven app.tenant_id)", async () => {
      for (const table of TENANT_TABLES) {
        const own = await inContext(
          app,
          { tenantId: a.id },
          async (client) =>
            (await client.query<{ tenantId: string }>(`SELECT "tenantId" FROM "${table}"`)).rows,
        );
        expect(own.length, table).toBeGreaterThan(0);
        expect(
          own.every((row) => row.tenantId === a.id),
          table,
        ).toBe(true);
        for (const role of ["superadmin", "system"] as const) {
          const rows = await inContext(
            app,
            { role, tenantId: a.id },
            async (client) => (await client.query(`SELECT 1 FROM "${table}"`)).rowCount,
          );
          expect(rows, `${table} como ${role}`).toBe(0);
        }
      }
    });

    it("no se inserta una fila de otro tenant (42501), un UPDATE o DELETE de una fila ajena no toca nada y la del vecino no se lee por id", async () => {
      await expectFails(
        commitAs(a.id, (client) =>
          insertRow(
            client,
            "Expense",
            expenseValues(b, randomUUID(), b.ledgerTransactionId, {
              propertyId: b.propertyId,
              contractId: b.contractId,
            }),
          ),
        ),
        PRIVILEGE,
      );
      const touched = await commitAs(a.id, async (client) => {
        const updates = await Promise.all([
          client.query(`UPDATE "OwnerSettlement" SET "updatedAt" = now() WHERE "tenantId" = $1`, [
            b.id,
          ]),
          client.query(`UPDATE "Expense" SET "updatedAt" = now() WHERE "tenantId" = $1`, [b.id]),
          client.query(`DELETE FROM "SettlementLine" WHERE "tenantId" = $1`, [b.id]),
        ]);
        return updates.map((u) => u.rowCount);
      });
      expect(touched).toEqual([0, 0, 0]);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "SettlementLine" WHERE "tenantId" = $1`,
          [b.id],
        ),
      ).toBeGreaterThan(0);
      const seen = await inContext(
        app,
        { tenantId: a.id },
        async (client) =>
          (await client.query(`SELECT 1 FROM "Expense" WHERE "id" = $1`, [b.expenseId])).rowCount,
      );
      expect(seen).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("FK compuestas: nada de A apunta a un recurso de B (SEC-21)", () => {
    it("un gasto de A no usa el inmueble, el contrato, el proveedor, la caja ni el asiento de B", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const tx = await ledgerTx(a, "expense_register", "expense");
      const cases: [string, Record<string, unknown>, string][] = [
        ["propertyId", { propertyId: b.propertyId, contractId: null }, "Expense_property_fkey"],
        ["contractId", { contractId: b.contractId }, "Expense_contract_fkey"],
        ["supplierId", { supplierId: b.supplierPersonId }, "Expense_supplier_fkey"],
        [
          "registerTransactionId",
          { registerTransactionId: b.ledgerTransactionId },
          "Expense_registerTransaction_fkey",
        ],
      ];
      for (const [label, extra, constraint] of cases) {
        // `migrator` salta las guardas de INSERT de `app` pero no las FK: el padre de B no existe para A.
        await expectFails(
          commitMigrator((client) =>
            insertRow(client, "Expense", expenseValues(a, randomUUID(), tx, owned, extra)),
          ),
          FK,
          constraint,
        );
        expect(label).toBeTruthy();
      }
    });

    it("una parte de gasto, una liquidación, una línea y un traspaso de A no usan la fila de B", async () => {
      await expectFails(
        commitAs(a.id, (client) =>
          insertRow(client, "ExpenseOwnerShare", {
            tenantId: a.id,
            expenseId: b.expenseId,
            ownerPersonId: a.ownerPersonId,
            amount: 1,
          }),
        ),
        FK,
        "ExpenseOwnerShare_expense_fkey",
      );
      await expectFails(
        commitAs(a.id, (client) =>
          insertRow(client, "OwnerSettlement", {
            tenantId: a.id,
            ownerPersonId: b.ownerPersonId,
            currency: "ARS",
            cutoffDate: "2026-03-31",
          }),
        ),
        FK,
        "OwnerSettlement_owner_fkey",
      );
      await expectFails(
        commitAs(a.id, (client) =>
          insertRow(client, "SettlementLine", {
            tenantId: a.id,
            settlementId: b.ownerSettlementId,
            position: 9,
            kind: "collection",
            referenceType: "payment_owner_share",
            referenceId: a.paymentOwnerShareId,
            contractId: a.contractId,
            propertyId: a.propertyId,
            amount: 1,
          }),
        ),
        FK,
        "SettlementLine_settlement_fkey",
      );
      const freshTx = await ledgerTx(a, "cash_transfer", "cash_transfer");
      await expectFails(
        commitAs(a.id, (client) =>
          insertRow(client, "CashTransfer", {
            tenantId: a.id,
            kind: "between_accounts",
            fromCashAccountId: a.cashAccountId,
            toCashAccountId: b.bankCashAccountId,
            amount: 1,
            occurredOn: "2026-03-01",
            idempotencyKey: `tr-${randomUUID()}`,
            requestHash: "a".repeat(64),
            transactionId: freshTx,
          }),
        ),
        FK,
        "CashTransfer_toCashAccount_fkey",
      );
    });

    it("una línea de A no referencia una parte de cobro, de gasto ni una liquidación de B (referencia polimórfica)", async () => {
      const owner = await newOwner(a);
      const draft = await commitAs(a.id, (client) => draftOf(client, a, owner, {}));
      for (const [kind, referenceType, referenceId, amount] of [
        ["collection", "payment_owner_share", b.paymentOwnerShareId, 100_000],
        ["expense", "expense_owner_share", b.expenseOwnerShareId, -b.expenseAmount],
        ["carryover", "owner_settlement", b.ownerSettlementId, -1],
      ] as const) {
        await expectFails(
          commitAs(a.id, (client) =>
            insertRow(client, "SettlementLine", {
              tenantId: a.id,
              settlementId: draft.id,
              position: 1,
              kind,
              referenceType,
              referenceId,
              contractId: kind === "carryover" ? null : a.contractId,
              propertyId: kind === "carryover" ? null : a.propertyId,
              amount,
            }),
          ),
          CHECK,
          "SettlementLine_reference_check",
        );
      }
    });

    it("las FK que cierra la 067 también son compuestas: la parte de cobro, el cargo programado y la línea de cuota no apuntan a B", async () => {
      await expectFails(
        commitMigrator((client) =>
          client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            a.paymentOwnerShareId,
            b.ownerSettlementId,
          ]),
        ),
        FK,
        "PaymentOwnerShare_settlement_fkey",
      );
      await expectFails(
        commitMigrator((client) =>
          client.query(
            `UPDATE "ContractLineTemplate" SET "reimbursesExpenseId" = $2 WHERE "id" = $1`,
            [a.lineTemplateId, b.expenseId],
          ),
        ),
        FK,
        "ContractLineTemplate_reimbursesExpense_fkey",
      );
      const draftLineId = await scalar<string>(
        `SELECT "id" AS v FROM "InstallmentLine" WHERE "installmentId" = $1 LIMIT 1`,
        [a.draftInstallmentId],
      );
      await expectFails(
        commitMigrator((client) =>
          client.query(`UPDATE "InstallmentLine" SET "reimbursesExpenseId" = $2 WHERE "id" = $1`, [
            draftLineId,
            b.expenseId,
          ]),
        ),
        FK,
        "InstallmentLine_reimbursesExpense_fkey",
      );
      // Con el gasto del mismo tenant, sí.
      await commitMigrator((client) =>
        client.query(
          `UPDATE "ContractLineTemplate" SET "reimbursesExpenseId" = $2 WHERE "id" = $1`,
          [a.lineTemplateId, a.expenseId],
        ),
      );
      await commitMigrator((client) =>
        client.query(
          `UPDATE "ContractLineTemplate" SET "reimbursesExpenseId" = NULL WHERE "id" = $1`,
          [a.lineTemplateId],
        ),
      );
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("Expense y ExpenseOwnerShare (L19)", () => {
    it("CHECK: a cargo del propietario exige inmueble y proveedor; del inquilino, además contrato; monto, descripción y clave válidos", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const tx = await ledgerTx(a, "expense_register", "expense");
      const insert = (extra: Record<string, unknown>) =>
        commitMigrator((client) =>
          insertRow(client, "Expense", expenseValues(a, randomUUID(), tx, owned, extra)),
        );
      await expectFails(insert({ supplierId: null }), CHECK, "Expense_chargedTo_shape_check");
      await expectFails(
        insert({ propertyId: null, contractId: null }),
        CHECK,
        "Expense_chargedTo_shape_check",
      );
      await expectFails(
        insert({ chargedTo: "lessee", contractId: null }),
        CHECK,
        "Expense_chargedTo_shape_check",
      );
      await expectFails(insert({ amount: 0 }), CHECK, "Expense_amount_check");
      await expectFails(insert({ amount: 9_000_000_000_000_001 }), CHECK, "Expense_amount_check");
      await expectFails(insert({ description: "" }), CHECK, "Expense_description_check");
      await expectFails(
        insert({ description: "x".repeat(121) }),
        CHECK,
        "Expense_description_check",
      );
      await expectFails(insert({ description: "con\nsalto" }), CHECK, "Expense_description_check");
      await expectFails(insert({ idempotencyKey: "corta" }), CHECK, "Expense_idempotencyKey_check");
      await expectFails(insert({ requestHash: "zz" }), CHECK, "Expense_requestHash_check");
      await expectFails(
        insert({ currency: "EUR", contractId: null }),
        CHECK,
        "Expense_currency_check",
      );
      await expectFails(insert({ category: "otra" }), CHECK, "Expense_category_check");
      // Un gasto de la inmobiliaria no necesita inmueble ni proveedor.
      await commitMigrator((client) =>
        insertRow(
          client,
          "Expense",
          expenseValues(a, randomUUID(), tx, owned, {
            chargedTo: "agency",
            propertyId: null,
            contractId: null,
            supplierId: null,
            registerTransactionId: tx,
            idempotencyKey: `agency-${randomUUID()}`,
          }),
        ),
      );
    });

    it("pago: o los tres campos o ninguno; un gasto registrado no está pagado ni anulado", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const tx = await ledgerTx(a, "expense_register", "expense");
      const insert = (extra: Record<string, unknown>) =>
        commitMigrator((client) =>
          insertRow(client, "Expense", expenseValues(a, randomUUID(), tx, owned, extra)),
        );
      await expectFails(insert({ paidOn: "2026-03-05" }), CHECK, "Expense_paid_fields_check");
      await expectFails(
        insert({ status: "paid", paidOn: null }),
        CHECK,
        "Expense_status_shape_check",
      );
      await expectFails(insert({ status: "void" }), CHECK, "Expense_void_check");
      await expectFails(insert({ voidNote: "nota" }), CHECK, "Expense_void_check");
    });

    it("nace registered con app; el contrato es de la moneda y del inmueble del gasto; el proveedor tiene el rol supplier", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const other = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const tx = await ledgerTx(a, "expense_register", "expense");
      const asApp = (extra: Record<string, unknown>) =>
        commitAs(a.id, (client) =>
          insertRow(client, "Expense", expenseValues(a, randomUUID(), tx, owned, extra)),
        );
      await expectFails(
        asApp({
          status: "paid",
          paidOn: "2026-03-05",
          paidCashAccountId: a.cashAccountId,
          payTransactionId: a.ledgerTransactionId,
        }),
        CHECK,
        "Expense_status_insert_check",
      );
      await expectFails(asApp({ currency: "USD" }), CHECK, "Expense_contract_currency_check");
      await expectFails(
        asApp({ propertyId: other.propertyId }),
        CHECK,
        "Expense_contract_property_check",
      );
      await expectFails(
        asApp({ supplierId: a.ownerPersonId }),
        CHECK,
        "Expense_supplier_role_check",
      );
    });

    it("las partes suman el monto del gasto (diferido): una de menos o una de más no se confirma; un gasto de la inmobiliaria no tiene partes", async () => {
      const owner2 = await newOwner(a);
      const owned = await ownedContract(a, [
        [a.ownerPersonId, 6_000],
        [owner2, 4_000],
      ]);
      // 60/40 de 100.000: 60.000 y 40.000, exacto.
      const ok = await createExpense(a, {
        owned,
        splits: [
          [a.ownerPersonId, 60_000],
          [owner2, 40_000],
        ],
      });
      expect(ok.shareIds).toHaveLength(2);
      await expectFails(
        createExpense(a, {
          owned,
          splits: [
            [a.ownerPersonId, 60_000],
            [owner2, 39_999],
          ],
          extra: { amount: 100_000 },
        }),
        CHECK,
        "Expense_shares_sum_check",
      );
      await expectFails(
        createExpense(a, { owned, splits: [], extra: { amount: 100_000 } }),
        CHECK,
        "Expense_shares_sum_check",
      );
      // A cargo de la inmobiliaria: ni una parte.
      const agencyTx = await ledgerTx(a, "expense_register", "expense");
      const agencyId = randomUUID();
      await expectFails(
        commitAs(a.id, async (client) => {
          await insertRow(
            client,
            "Expense",
            expenseValues(a, agencyId, agencyTx, owned, {
              chargedTo: "agency",
              supplierId: null,
              propertyId: null,
              contractId: null,
            }),
          );
          await insertRow(client, "ExpenseOwnerShare", {
            tenantId: a.id,
            expenseId: agencyId,
            ownerPersonId: a.ownerPersonId,
            amount: 100_000,
          });
        }),
        CHECK,
        "ExpenseOwnerShare_agency_check",
      );
    });

    it("la parte es de un titular del contrato del gasto (o del inmueble si no hay contrato)", async () => {
      const owner2 = await newOwner(a);
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      await expectFails(
        createExpense(a, { owned, splits: [[owner2, 100_000]] }),
        CHECK,
        "ExpenseOwnerShare_owner_check",
      );
      // Sin contrato: los titulares salen del inmueble.
      const byProperty = await ownedContract(a, [[owner2, 10_000]]);
      const created = await createExpense(a, {
        owned: byProperty,
        splits: [[owner2, 100_000]],
        extra: { contractId: null },
      });
      expect(created.shareIds).toHaveLength(1);
      await expectFails(
        createExpense(a, {
          owned: byProperty,
          splits: [[a.ownerPersonId, 100_000]],
          extra: { contractId: null },
        }),
        CHECK,
        "ExpenseOwnerShare_owner_check",
      );
    });

    it("pagar: caja de terceros para propietario o inquilino, propia para la inmobiliaria y de la moneda del gasto (EXPENSE_CUSTODY_MISMATCH)", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const ownerExpense = await createExpense(a, {
        owned,
        splits: [[a.ownerPersonId, 100_000]],
      });
      const payWith = async (expenseId: string, cashId: string) => {
        const tx = await ledgerTx(a, "expense_payment", "expense", expenseId);
        return commitAs(a.id, (client) =>
          client.query(
            `UPDATE "Expense" SET "status" = 'paid', "paidOn" = '2026-03-05', "paidCashAccountId" = $3,
                    "payTransactionId" = $4, "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
            [expenseId, a.id, cashId, tx],
          ),
        );
      };
      await expectFails(payWith(ownerExpense.id, ownCashId), CHECK, "Expense_custody_check");
      await expectFails(payWith(ownerExpense.id, usdCashId), CHECK, "Expense_cash_currency_check");
      await payExpense(a, ownerExpense.id, a.cashAccountId);
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "Expense" WHERE "id" = $1`, [
          ownerExpense.id,
        ]),
      ).toBe("paid");

      // A cargo de la inmobiliaria: con una caja de terceros, no.
      const agencyTx = await ledgerTx(a, "expense_register", "expense");
      const agencyId = await commitAs(a.id, (client) =>
        insertRow(
          client,
          "Expense",
          expenseValues(a, randomUUID(), agencyTx, owned, {
            chargedTo: "agency",
            supplierId: null,
            propertyId: null,
            contractId: null,
          }),
        ),
      );
      await expectFails(payWith(agencyId, a.cashAccountId), CHECK, "Expense_custody_check");
      await payWith(agencyId, ownCashId);
    });

    it("transiciones: registered → paid | void, paid → void; ninguna otra; un anulado es inmutable; lo demás del gasto no cambia", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const e = await createExpense(a, { owned, splits: [[a.ownerPersonId, 100_000]] });
      const update = (sql: string, params: unknown[] = []) =>
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "Expense" SET ${sql}, "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
            [e.id, a.id, ...params],
          ),
        );
      await expectFails(update(`"amount" = 1`), CHECK, "Expense_immutable_columns_check");
      await expectFails(update(`"description" = 'otra'`), CHECK, "Expense_immutable_columns_check");
      await expectFails(update(`"supplierId" = NULL`), CHECK, "Expense_immutable_columns_check");
      await expectFails(
        update(`"idempotencyKey" = 'otra-clave-00'`),
        CHECK,
        "Expense_immutable_columns_check",
      );
      await payExpense(a, e.id, a.cashAccountId);
      // Pagado: no vuelve a registrado, no se paga dos veces, no cambia la caja.
      await expectFails(
        update(
          `"status" = 'registered', "paidOn" = NULL, "paidCashAccountId" = NULL, "payTransactionId" = NULL`,
        ),
        CHECK,
        "Expense_status_transition_check",
      );
      await expectFails(
        update(`"paidOn" = '2026-03-09'`),
        CHECK,
        "Expense_immutable_columns_check",
      );
      // Anular: pasa a void con el motivo; conserva los datos de su pago (la reversa vive en el libro).
      await commitAs(a.id, async (client) => {
        await client.query(
          `UPDATE "ExpenseOwnerShare" SET "voidedAt" = now(), "updatedAt" = now() WHERE "expenseId" = $1 AND "tenantId" = $2`,
          [e.id, a.id],
        );
        await client.query(
          `UPDATE "Expense" SET "status" = 'void', "voidedAt" = now(), "voidReasonCode" = 'duplicate', "voidNote" = 'duplicado',
                  "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
          [e.id, a.id],
        );
      });
      const row = (
        await migrator.query<{ status: string; paidOn: string | null }>(
          `SELECT "status", "paidOn"::text AS "paidOn" FROM "Expense" WHERE "id" = $1`,
          [e.id],
        )
      ).rows[0]!;
      expect(row).toEqual({ status: "void", paidOn: "2026-03-05" });
      await expectFails(update(`"voidNote" = 'otra'`), CHECK, "Expense_void_immutable_check");
      await expectFails(update(`"status" = 'registered'`), CHECK, "Expense_void_immutable_check");
    });

    it("anular: las partes se anulan con el gasto (diferido) y no si están en una liquidación emitida (IN_ISSUED_SETTLEMENT)", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const voidExpense = (expenseId: string, voidShares: boolean) =>
        commitAs(a.id, async (client) => {
          if (voidShares) {
            await client.query(
              `UPDATE "ExpenseOwnerShare" SET "voidedAt" = now(), "updatedAt" = now() WHERE "expenseId" = $1 AND "tenantId" = $2`,
              [expenseId, a.id],
            );
          }
          await client.query(
            `UPDATE "Expense" SET "status" = 'void', "voidedAt" = now(), "voidReasonCode" = 'entered_in_error',
                    "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
            [expenseId, a.id],
          );
        });
      const loose = await createExpense(a, { owned, splits: [[a.ownerPersonId, 100_000]] });
      await expectFails(voidExpense(loose.id, false), CHECK, "Expense_shares_void_check");
      await voidExpense(loose.id, true);

      const taken = await createExpense(a, { owned, splits: [[a.ownerPersonId, 100_000]] });
      const owner = a.ownerPersonId;
      const settlement = await issuedSettlement(a, owner, { expenseShareIds: taken.shareIds });
      await expectFails(voidExpense(taken.id, false), CHECK, "Expense_in_settlement_check");
      // Una parte incluida en una liquidación tampoco se anula suelta.
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "ExpenseOwnerShare" SET "voidedAt" = now() WHERE "id" = $1`, [
            taken.shareIds[0],
          ]),
        ),
        CHECK,
        "ExpenseOwnerShare_voided_in_settlement_check",
      );
      expect(settlement.number).toBeGreaterThan(0);
    });

    it("una parte nace sin liquidar ni anular; después solo cambian settlementId y voidedAt (una vez, sin des-anular)", async () => {
      const owned = await ownedContract(a, [[a.ownerPersonId, 10_000]]);
      const e = await createExpense(a, { owned, splits: [[a.ownerPersonId, 100_000]] });
      const shareId = e.shareIds[0]!;
      const update = (sql: string, params: unknown[] = []) =>
        commitAs(a.id, (client) =>
          client.query(`UPDATE "ExpenseOwnerShare" SET ${sql} WHERE "id" = $1`, [
            shareId,
            ...params,
          ]),
        );
      await expectFails(update(`"amount" = 1`), CHECK, "ExpenseOwnerShare_immutable_columns_check");
      await expectFails(
        update(`"ownerPersonId" = $2`, [await newOwner(a)]),
        CHECK,
        "ExpenseOwnerShare_immutable_columns_check",
      );
      const tx = await ledgerTx(a, "expense_register", "expense");
      await expectFails(
        commitAs(a.id, async (client) => {
          const id = await insertRow(
            client,
            "Expense",
            expenseValues(a, randomUUID(), tx, owned, { idempotencyKey: `x-${randomUUID()}` }),
          );
          await insertRow(client, "ExpenseOwnerShare", {
            tenantId: a.id,
            expenseId: id,
            ownerPersonId: a.ownerPersonId,
            amount: 100_000,
            voidedAt: new Date(),
          });
        }),
        CHECK,
        "ExpenseOwnerShare_insert_check",
      );
      // Anulada la parte (y el gasto), no se vuelve a tocar.
      await commitAs(a.id, async (client) => {
        await client.query(`UPDATE "ExpenseOwnerShare" SET "voidedAt" = now() WHERE "id" = $1`, [
          shareId,
        ]);
        await client.query(
          `UPDATE "Expense" SET "status" = 'void', "voidedAt" = now(), "voidReasonCode" = 'duplicate' WHERE "id" = $1`,
          [e.id],
        );
      });
      await expectFails(update(`"voidedAt" = NULL`), CHECK, "ExpenseOwnerShare_voidedAt_check");
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("OwnerSettlement, máquina de estados y numeración (L18)", () => {
    it("un solo borrador por propietario y moneda; otra moneda u otro propietario, sí; el propietario tiene el rol owner", async () => {
      const owner = await newOwner(a);
      const insert = (
        ownerPersonId: string,
        currency = "ARS",
        extra: Record<string, unknown> = {},
      ) =>
        commitAs(a.id, (client) =>
          insertRow(client, "OwnerSettlement", {
            tenantId: a.id,
            ownerPersonId,
            currency,
            cutoffDate: "2026-03-31",
            ...extra,
          }),
        );
      await insert(owner);
      await expectFails(insert(owner), UNIQUE, "OwnerSettlement_one_draft_key");
      await insert(owner, "USD");
      await insert(await newOwner(a));
      await expectFails(insert(a.supplierPersonId), CHECK, "OwnerSettlement_owner_role_check");
      await expectFails(
        insert(await newOwner(a), "ARS", { status: "issued", number: 1, issuedOn: "2026-04-01" }),
        CHECK,
        "OwnerSettlement_status_insert_check",
      );
    });

    it("emitir: número de la secuencia sin saltos, partes marcadas y líneas coherentes; el neto sale de las líneas", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner, { gross: 100_000, lateFee: 5_000, fee: 6_000 });
      const issued = await issuedSettlement(a, owner, { payShareIds: [share] });
      expect(issued.net).toBe(100_000 + 5_000 - 6_000);
      const row = (
        await migrator.query<{ status: string; number: number; net: string; marked: string }>(
          `SELECT s."status", s."number", s."netAmount"::text AS net,
                  (SELECT p."settlementId"::text FROM "PaymentOwnerShare" p WHERE p."id" = $2) AS marked
             FROM "OwnerSettlement" s WHERE s."id" = $1`,
          [issued.id, share],
        )
      ).rows[0]!;
      expect(row).toMatchObject({
        status: "issued",
        number: issued.number,
        net: "99000",
        marked: issued.id,
      });
      // Sin saltos: el siguiente es el siguiente.
      const owner2 = await newOwner(a);
      const second = await issuedSettlement(a, owner2, {
        payShareIds: [await payShare(a, owner2)],
      });
      expect(second.number).toBe(issued.number + 1);
    });

    it("el número no supera la secuencia ni deja saltos (diferido); un número repetido no entra", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      const skip = (offset: number) =>
        commitAs(a.id, async (client) => {
          const draft = await draftOf(client, a, owner, { payShareIds: [share] });
          const number = await nextSettlementNumber(client, a);
          await client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $3, "issuedOn" = '2026-04-01' WHERE "id" = $1 AND "tenantId" = $2`,
            [draft.id, a.id, number + offset],
          );
          await client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            share,
            draft.id,
          ]);
        });
      await expectFails(skip(1), CHECK, "OwnerSettlement_sequence_check");
      // Un número ya usado: UNIQUE (tenantId, number).
      const used = await scalar<number>(
        `SELECT min("number") AS v FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "number" IS NOT NULL`,
        [a.id],
      );
      await expectFails(
        commitAs(a.id, async (client) => {
          const draft = await draftOf(client, a, owner, { payShareIds: [share] });
          await client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $3, "issuedOn" = '2026-04-01' WHERE "id" = $1 AND "tenantId" = $2`,
            [draft.id, a.id, used],
          );
        }),
        UNIQUE,
        "OwnerSettlement_number_key",
      );
      // Un salto real (la secuencia avanzó dos y se usó el segundo).
      await expectFails(
        commitAs(a.id, async (client) => {
          const draft = await draftOf(client, a, owner, { payShareIds: [share] });
          await nextSettlementNumber(client, a);
          const skipped = await nextSettlementNumber(client, a);
          await client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'issued', "number" = $3, "issuedOn" = '2026-04-01' WHERE "id" = $1 AND "tenantId" = $2`,
            [draft.id, a.id, skipped],
          );
          await client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            share,
            draft.id,
          ]);
        }),
        CHECK,
        "OwnerSettlement_gapless_check",
      );
    });

    it("transiciones válidas e inválidas; una emitida no cambia su corte, número ni totales; una anulada es inmutable", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      const draftId = await commitAs(
        a.id,
        async (client) => (await draftOf(client, a, owner, { payShareIds: [share] })).id,
      );
      const update = (id: string, sql: string, params: unknown[] = []) =>
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "OwnerSettlement" SET ${sql}, "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
            [id, a.id, ...params],
          ),
        );
      // Un borrador cambia libremente su corte y exclusiones, pero no su propietario ni su moneda.
      await update(draftId, `"cutoffDate" = '2026-04-15'`);
      await update(draftId, `"excludedItems" = $3::jsonb`, [
        JSON.stringify([{ referenceType: "payment_owner_share", referenceId: randomUUID() }]),
      ]);
      await expectFails(
        update(draftId, `"currency" = 'USD'`),
        CHECK,
        "OwnerSettlement_immutable_columns_check",
      );
      await expectFails(
        update(draftId, `"status" = 'paid', "paidOn" = '2026-04-02', "payAttempt" = 1`),
        CHECK,
        "OwnerSettlement_status_transition_check",
      );
      await commitAs(a.id, async (client) => {
        await issueDraft(client, a, draftId, { payShareIds: [share] });
      });
      await expectFails(
        update(draftId, `"cutoffDate" = '2026-05-01'`),
        CHECK,
        "OwnerSettlement_issued_immutable_check",
      );
      await expectFails(
        update(draftId, `"netAmount" = 1`),
        CHECK,
        "OwnerSettlement_issued_immutable_check",
      );
      await expectFails(
        update(draftId, `"excludedItems" = '[]'::jsonb`),
        CHECK,
        "OwnerSettlement_issued_immutable_check",
      );
      await expectFails(
        update(draftId, `"status" = 'draft', "number" = NULL, "issuedOn" = NULL`),
        CHECK,
        "OwnerSettlement_status_transition_check",
      );
      // Una emitida solo cambia por el pago, la anulación, el arrastre, el email y el PDF.
      await update(draftId, `"emailedAt" = now()`);
      // Anular una emitida libera lo marcado (en la misma transacción) y la deja inmutable.
      await commitAs(a.id, async (client) => {
        await client.query(
          `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
          [draftId],
        );
        await client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = NULL WHERE "id" = $1`, [
          share,
        ]);
      });
      await expectFails(
        update(draftId, `"emailedAt" = now()`),
        CHECK,
        "OwnerSettlement_void_immutable_check",
      );
      await expectFails(
        update(draftId, `"status" = 'issued'`),
        CHECK,
        "OwnerSettlement_void_immutable_check",
      );
    });

    it("pagar: caja de terceros de la moneda (neto positivo) o cerrar sin transferencia (neto <= 0); el intento de pago avanza de a uno (O-57)", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      const s = await issuedSettlement(a, owner, { payShareIds: [share] });
      expect(s.net).toBe(94_000);
      const pay = (sql: string, params: unknown[] = []) =>
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'paid', "paidOn" = '2026-04-02', "updatedAt" = now(), ${sql} WHERE "id" = $1 AND "tenantId" = $2`,
            [s.id, a.id, ...params],
          ),
        );
      const tx = await ledgerTx(a, "settlement_payment", "owner_settlement");
      // Neto positivo: caja y asiento obligatorios, de terceros y de la moneda.
      await expectFails(pay(`"payAttempt" = 1`), CHECK, "OwnerSettlement_status_shape_check");
      await expectFails(
        pay(`"payAttempt" = 1, "paidCashAccountId" = $3, "payTransactionId" = $4`, [ownCashId, tx]),
        CHECK,
        "OwnerSettlement_cash_custody_check",
      );
      await expectFails(
        pay(`"payAttempt" = 1, "paidCashAccountId" = $3, "payTransactionId" = $4`, [usdCashId, tx]),
        CHECK,
        "OwnerSettlement_cash_currency_check",
      );
      await expectFails(
        pay(`"payAttempt" = 2, "paidCashAccountId" = $3, "payTransactionId" = $4`, [
          a.cashAccountId,
          tx,
        ]),
        CHECK,
        "OwnerSettlement_payAttempt_check",
      );
      await pay(
        `"payAttempt" = 1, "paidCashAccountId" = $3, "payTransactionId" = $4, "paymentReference" = 'TRF-1'`,
        [a.cashAccountId, tx],
      );
      // El pago pagado no cambia (salvo revertirlo).
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "OwnerSettlement" SET "paymentReference" = 'OTRA' WHERE "id" = $1`, [
            s.id,
          ]),
        ),
        CHECK,
        "OwnerSettlement_pay_columns_check",
      );
      // Revertir el pago conserva el intento; volver a pagar usa el siguiente (clave settlement:<id>:pay:2).
      const revert = () =>
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'issued', "paidOn" = NULL, "paidBy" = NULL, "paidCashAccountId" = NULL,
                    "paymentReference" = NULL, "payTransactionId" = NULL, "updatedAt" = now() WHERE "id" = $1`,
            [s.id],
          ),
        );
      await revert();
      expect(
        await scalar<number>(`SELECT "payAttempt" AS v FROM "OwnerSettlement" WHERE "id" = $1`, [
          s.id,
        ]),
      ).toBe(1);
      const tx2 = await ledgerTx(a, "settlement_payment", "owner_settlement");
      await expectFails(
        pay(`"payAttempt" = 1, "paidCashAccountId" = $3, "payTransactionId" = $4`, [
          a.cashAccountId,
          tx2,
        ]),
        CHECK,
        "OwnerSettlement_payAttempt_check",
      );
      await pay(`"payAttempt" = 2, "paidCashAccountId" = $3, "payTransactionId" = $4`, [
        a.cashAccountId,
        tx2,
      ]);
      expect(
        await scalar<number>(`SELECT "payAttempt" AS v FROM "OwnerSettlement" WHERE "id" = $1`, [
          s.id,
        ]),
      ).toBe(2);
    });

    it("neto cero o negativo: se cierra sin caja ni asiento y su resultado se arrastra una sola vez a la próxima (O-58, O-59)", async () => {
      const owner = await newOwner(a);
      const owned = await ownedContract(a, [[owner, 10_000]]);
      // Solo un gasto de 30.000: neto -30.000.
      const e = await createExpense(a, { owned, splits: [[owner, 30_000]] });
      const s1 = await issuedSettlement(a, owner, { expenseShareIds: e.shareIds });
      expect(s1.net).toBe(-30_000);
      await expectFails(
        paySettlement(a, s1.id, 1, a.cashAccountId),
        CHECK,
        "OwnerSettlement_status_shape_check",
      );
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'paid', "paidOn" = '2026-04-02', "payAttempt" = 1, "paymentReference" = 'X'
              WHERE "id" = $1`,
            [s1.id],
          ),
        ),
        CHECK,
        "OwnerSettlement_status_shape_check",
      );
      await paySettlement(a, s1.id, s1.net);

      // La próxima liquidación incluye el arrastre (línea carryover) y lo marca en la que cerró.
      const share = await payShare(a, owner, { gross: 100_000, fee: 6_000 });
      const s2 = await issuedSettlement(a, owner, { payShareIds: [share], carryIds: [s1.id] });
      expect(s2.net).toBe(94_000 - 30_000);
      expect(
        await scalar<string>(
          `SELECT "carriedIntoSettlementId"::text AS v FROM "OwnerSettlement" WHERE "id" = $1`,
          [s1.id],
        ),
      ).toBe(s2.id);
      // Ya arrastrado: no se revierte su pago (se contaría dos veces) ni se arrastra a otra liquidación.
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'issued', "paidOn" = NULL, "paidBy" = NULL, "paidCashAccountId" = NULL,
                    "paymentReference" = NULL, "payTransactionId" = NULL WHERE "id" = $1`,
            [s1.id],
          ),
        ),
        CHECK,
        "OwnerSettlement_carried_check",
      );
      const other = await commitAs(a.id, async (client) => {
        const share2 = await insertRow(client, "PaymentOwnerShare", {
          tenantId: a.id,
          paymentId: a.leasePaymentId,
          ownerPersonId: owner,
          kind: "reversal",
          grossAmount: -1,
          lateFeeAmount: 0,
          feeAmount: 0,
        });
        return (await draftOf(client, a, owner, { payShareIds: [share2] })).id;
      });
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "OwnerSettlement" SET "carriedIntoSettlementId" = $2 WHERE "id" = $1`,
            [s1.id, other],
          ),
        ),
        CHECK,
        "OwnerSettlement_carried_check",
      );
      // Anular la que absorbió el arrastre lo libera (en la misma transacción), si no el diferido lo frena.
      const voidS2 = (release: boolean) =>
        commitAs(a.id, async (client) => {
          await client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
            [s2.id],
          );
          await client.query(
            `UPDATE "PaymentOwnerShare" SET "settlementId" = NULL WHERE "id" = $1`,
            [share],
          );
          if (release) {
            await client.query(
              `UPDATE "OwnerSettlement" SET "carriedIntoSettlementId" = NULL WHERE "id" = $1`,
              [s1.id],
            );
          }
        });
      await expectFails(voidS2(false), CHECK, "OwnerSettlement_marks_check");
      await voidS2(true);
      expect(
        await scalar<string | null>(
          `SELECT "carriedIntoSettlementId"::text AS v FROM "OwnerSettlement" WHERE "id" = $1`,
          [s1.id],
        ),
      ).toBeNull();
    });

    it("el PDF se guarda una vez y es de una liquidación; el email solo se registra en una emitida", async () => {
      const owner = await newOwner(a);
      const draftId = await commitAs(
        a.id,
        async (client) => (await draftOf(client, a, owner, {})).id,
      );
      const otherId = await commitAs(
        a.id,
        async (client) => (await draftOf(client, a, await newOwner(a), {})).id,
      );
      const doc = async (kind: string, ownerId: string = draftId): Promise<string> => {
        const id = randomUUID();
        await migrator.query(
          `INSERT INTO "Document" ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","uploadedBy")
           VALUES ($1,$2,$3,'owner_settlement',$4,'liquidacion.pdf','application/pdf',100,$5,$6)`,
          [id, a.id, kind, ownerId, `tenants/${a.id}/documents/${id}`, a.ownerId],
        );
        return id;
      };
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "OwnerSettlement" SET "emailedAt" = now() WHERE "id" = $1`, [
            draftId,
          ]),
        ),
        CHECK,
        "OwnerSettlement_emailedAt_check",
      );
      await commitAs(a.id, (client) => issueDraft(client, a, draftId, {}));
      const wrong = await doc("receipt");
      const right = await doc("settlement");
      const setDoc = (id: string) =>
        commitAs(a.id, (client) =>
          client.query(`UPDATE "OwnerSettlement" SET "documentId" = $2 WHERE "id" = $1`, [
            draftId,
            id,
          ]),
        );
      await expectFails(setDoc(wrong), CHECK, "OwnerSettlement_document_kind_check");
      // 068: un PDF de OTRA liquidacion del mismo tenant no se puede apuntar (ni la primera vez ni al reemplazar uno borrado).
      const foreign = await doc("settlement", otherId);
      await expectFails(setDoc(foreign), CHECK, "OwnerSettlement_document_owner_check");
      await setDoc(right);
      await expectFails(setDoc(wrong), CHECK, "OwnerSettlement_documentId_check");
      // 068 (O-68): solo un PDF ya BORRADO se reemplaza; el vigente sigue siendo de una sola vez.
      const replacement = await doc("settlement");
      await expectFails(setDoc(replacement), CHECK, "OwnerSettlement_documentId_check");
      await migrator.query(
        `UPDATE "Document" SET "status" = 'deleted', "deletedAt" = now() WHERE "id" = $1`,
        [right],
      );
      await expectFails(setDoc(wrong), CHECK, "OwnerSettlement_document_kind_check");
      await expectFails(setDoc(foreign), CHECK, "OwnerSettlement_document_owner_check");
      await setDoc(replacement);
      await expectFails(setDoc(right), CHECK, "OwnerSettlement_documentId_check");
      await commitAs(a.id, (client) =>
        client.query(`UPDATE "OwnerSettlement" SET "emailedAt" = now() WHERE "id" = $1`, [draftId]),
      );
    });

    it("las exclusiones son solo ids de partes, a lo sumo 500, con tipo válido", async () => {
      const owner = await newOwner(a);
      const set = (value: unknown) =>
        commitAs(a.id, (client) =>
          insertRow(client, "OwnerSettlement", {
            tenantId: a.id,
            ownerPersonId: owner,
            currency: "USD",
            cutoffDate: "2026-03-31",
            excludedItems: JSON.stringify(value),
          }),
        );
      const good = { referenceType: "expense_owner_share", referenceId: randomUUID() };
      await expectFails(set({ a: 1 }), CHECK, "OwnerSettlement_excludedItems_check");
      await expectFails(
        set([{ referenceType: "owner_settlement", referenceId: randomUUID() }]),
        CHECK,
        "OwnerSettlement_excludedItems_check",
      );
      await expectFails(
        set([{ referenceType: "expense_owner_share", referenceId: "no-es-un-uuid" }]),
        CHECK,
        "OwnerSettlement_excludedItems_check",
      );
      await expectFails(set(["texto"]), CHECK, "OwnerSettlement_excludedItems_check");
      await expectFails(
        set(Array.from({ length: 501 }, () => good)),
        CHECK,
        "OwnerSettlement_excludedItems_check",
      );
      await set([good]);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("INV-12: un ítem en una sola liquidación no anulada", () => {
    it("emitir marca las partes y las líneas coinciden: una parte marcada sin línea, o una línea sin marca, no se confirma (diferido)", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      const orphan = await payShare(a, owner, { kind: "reversal", gross: 5, fee: 0 });
      // Marcada pero sin línea: el diferido lo frena.
      await expectFails(
        commitAs(a.id, async (client) => {
          const draft = await draftOf(client, a, owner, { payShareIds: [share] });
          await issueDraft(client, a, draft.id, { payShareIds: [share] });
          await client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            orphan,
            draft.id,
          ]);
        }),
        CHECK,
        "OwnerSettlement_payment_items_check",
      );
      // Con línea pero sin marca: tampoco.
      await expectFails(
        commitAs(a.id, async (client) => {
          const draft = await draftOf(client, a, owner, { payShareIds: [share] });
          await issueDraft(client, a, draft.id, {});
        }),
        CHECK,
        "OwnerSettlement_payment_items_check",
      );
      // Una parte con todos los importes en cero no genera línea y se marca igual.
      const other = await newOwner(a);
      const zero = await payShare(a, other, { gross: 0, fee: 0 });
      const real = await payShare(a, other, { kind: "reversal", gross: 5, fee: 0 });
      const ok = await issuedSettlement(a, other, { payShareIds: [zero, real] });
      expect(ok.net).toBe(-5);
    });

    it("un borrador no marca nada: marcar con una liquidación en borrador, o dejar marcas en una anulada, no se confirma", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      await expectFails(
        commitAs(a.id, async (client) => {
          const draft = await draftOf(client, a, owner, { payShareIds: [share] });
          await client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            share,
            draft.id,
          ]);
        }),
        CHECK,
        "OwnerSettlement_marks_check",
      );
      const s = await issuedSettlement(a, owner, { payShareIds: [share] });
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
            [s.id],
          ),
        ),
        CHECK,
        "OwnerSettlement_marks_check",
      );
    });

    it("una parte no entra a dos liquidaciones: la segunda emisión falla (SETTLEMENT_ITEMS_TAKEN) hasta que la primera se anula y libera", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      const first = await issuedSettlement(a, owner, { payShareIds: [share] });
      await expectFails(
        issuedSettlement(a, owner, { payShareIds: [share] }),
        CHECK,
        "PaymentOwnerShare_settlement_taken_check",
      );
      // Una parte incluida en una liquidación no se anula suelta.
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "PaymentOwnerShare" SET "voidedAt" = now() WHERE "id" = $1`, [
            share,
          ]),
        ),
        CHECK,
        "PaymentOwnerShare_voided_in_settlement_check",
      );
      await commitAs(a.id, async (client) => {
        await client.query(
          `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
          [first.id],
        );
        await client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = NULL WHERE "id" = $1`, [
          share,
        ]);
      });
      const second = await issuedSettlement(a, owner, { payShareIds: [share] });
      expect(second.number).toBeGreaterThan(first.number);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "OwnerSettlement" s WHERE s."status" IN ('issued','paid') AND EXISTS
             (SELECT 1 FROM "SettlementLine" l WHERE l."settlementId" = s."id" AND l."referenceId" = $1)`,
          [share],
        ),
      ).toBe(1);
    });

    it("la parte y la liquidación son del mismo propietario y moneda; una anulada no se liquida", async () => {
      const owner = await newOwner(a);
      const other = await newOwner(a);
      const share = await payShare(a, other);
      await expectFails(
        commitAs(a.id, async (client) => {
          const draft = await draftOf(client, a, owner, {});
          await issueDraft(client, a, draft.id, {});
          await client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            share,
            draft.id,
          ]);
        }),
        CHECK,
        "PaymentOwnerShare_settlement_owner_check",
      );
      const usd = await commitAs(a.id, async (client) => {
        const draft = await draftOf(client, a, other, {}, "USD");
        await issueDraft(client, a, draft.id, {});
        return draft.id;
      });
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            share,
            usd,
          ]),
        ),
        CHECK,
        "PaymentOwnerShare_settlement_currency_check",
      );
      const voided = await commitAs(a.id, (client) =>
        client.query(`UPDATE "PaymentOwnerShare" SET "voidedAt" = now() WHERE "id" = $1`, [share]),
      );
      expect(voided.rowCount).toBe(1);
      const ok = await commitAs(a.id, async (client) => {
        const draft = await draftOf(client, a, other, {});
        await issueDraft(client, a, draft.id, {});
        return draft.id;
      });
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "id" = $1`, [
            share,
            ok,
          ]),
        ),
        CHECK,
        "PaymentOwnerShare_voided_settlement_check",
      );
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("SettlementLine · append-only desde que se emite (SEC-22)", () => {
    it("app solo tiene SELECT, INSERT y DELETE: un UPDATE o un TRUNCATE fallan con 42501", async () => {
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "SettlementLine" SET "position" = 99 WHERE "id" = $1`, [
            a.settlementLineId,
          ]),
        ),
        PRIVILEGE,
      );
      await expectFails(
        commitAs(a.id, (client) => client.query(`TRUNCATE "SettlementLine"`)),
        PRIVILEGE,
      );
    });

    it("en borrador las líneas se regeneran (DELETE + INSERT); emitida, ni se agregan ni se borran ni se modifican, ni con migrator ni con TRUNCATE", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      const draftId = await commitAs(
        a.id,
        async (client) => (await draftOf(client, a, owner, { payShareIds: [share] })).id,
      );
      // Regenerar el borrador completo (los totales no cambian: las mismas líneas).
      await commitAs(a.id, async (client) => {
        await client.query(`DELETE FROM "SettlementLine" WHERE "settlementId" = $1`, [draftId]);
        const { lines } = await linesFor(client, a, { payShareIds: [share] });
        for (const [index, line] of lines.entries()) {
          await insertRow(client, "SettlementLine", {
            tenantId: a.id,
            settlementId: draftId,
            position: index + 1,
            ...line,
          });
        }
      });
      await commitAs(a.id, (client) => issueDraft(client, a, draftId, { payShareIds: [share] }));
      const lineId = await scalar<string>(
        `SELECT "id" AS v FROM "SettlementLine" WHERE "settlementId" = $1 LIMIT 1`,
        [draftId],
      );
      for (const run of [
        (c: Client) => c.query(`DELETE FROM "SettlementLine" WHERE "id" = $1`, [lineId]),
        (c: Client) =>
          c.query(`UPDATE "SettlementLine" SET "position" = 77 WHERE "id" = $1`, [lineId]),
      ]) {
        await expectFails(commitMigrator(run), APPEND_ONLY, "SettlementLine_append_only");
      }
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`DELETE FROM "SettlementLine" WHERE "settlementId" = $1`, [draftId]),
        ),
        APPEND_ONLY,
        "SettlementLine_append_only",
      );
      await expectFails(
        commitAs(a.id, (client) =>
          insertRow(client, "SettlementLine", {
            tenantId: a.id,
            settlementId: draftId,
            position: 50,
            kind: "late_fee",
            referenceType: "payment_owner_share",
            referenceId: share,
            contractId: a.contractId,
            propertyId: a.propertyId,
            amount: 1,
          }),
        ),
        APPEND_ONLY,
        "SettlementLine_append_only",
      );
      await expectFails(
        migrator.query(`TRUNCATE "SettlementLine"`),
        APPEND_ONLY,
        "SettlementLine_append_only",
      );
      await expectFails(
        migrator.query(`TRUNCATE "SettlementLine" CASCADE`),
        APPEND_ONLY,
        "SettlementLine_append_only",
      );
      // La anulada conserva sus líneas inmutables.
      await expectFails(
        commitMigrator((client) =>
          client.query(`DELETE FROM "SettlementLine" WHERE "id" = $1`, [a.settlementLineId]),
        ),
        APPEND_ONLY,
        "SettlementLine_append_only",
      );
    });

    it("OwnerSettlement no se borra ni se trunca (para ningún rol): el número de una anulada no se reutiliza", async () => {
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`DELETE FROM "OwnerSettlement" WHERE "id" = $1`, [a.ownerSettlementId]),
        ),
        PRIVILEGE,
      );
      await expectFails(
        commitMigrator((client) =>
          client.query(`DELETE FROM "OwnerSettlement" WHERE "id" = $1`, [a.ownerSettlementId]),
        ),
        APPEND_ONLY,
        "OwnerSettlement_append_only",
      );
      // Con CASCADE: sin él, Postgres rechaza antes el TRUNCATE de una tabla referenciada por una FK (0A000).
      await expectFails(migrator.query(`TRUNCATE "OwnerSettlement" CASCADE`), APPEND_ONLY);
    });

    it("cada línea referencia a un ítem del mismo propietario y moneda, con su importe, su contrato y su inmueble", async () => {
      const owner = await newOwner(a);
      const mine = await payShare(a, owner, { gross: 100_000, lateFee: 4_000, fee: 6_000 });
      const theirs = await payShare(a, await newOwner(a));
      const draftId = await commitAs(a.id, async (client) =>
        insertRow(client, "OwnerSettlement", {
          tenantId: a.id,
          ownerPersonId: owner,
          currency: "ARS",
          cutoffDate: "2026-03-31",
        }),
      );
      const insert2 = (client: Client, extra: Record<string, unknown>) =>
        insertRow(client, "SettlementLine", {
          tenantId: a.id,
          settlementId: draftId,
          position: 1,
          kind: "collection",
          referenceType: "payment_owner_share",
          referenceId: mine,
          contractId: a.contractId,
          propertyId: a.propertyId,
          amount: 100_000,
          ...extra,
        });
      const insert = (extra: Record<string, unknown>) =>
        commitAs(a.id, (client) => insert2(client, extra));
      await expectFails(
        insert({ referenceId: theirs }),
        CHECK,
        "SettlementLine_reference_owner_check",
      );
      await expectFails(insert({ amount: 99_999 }), CHECK, "SettlementLine_amount_reference_check");
      await expectFails(
        insert({ kind: "reversal", amount: -100_000 }),
        CHECK,
        "SettlementLine_amount_reference_check",
      );
      await expectFails(
        insert({ kind: "fee", amount: 6_000 }),
        CHECK,
        "SettlementLine_amount_reference_check",
      );
      await expectFails(
        insert({ kind: "late_fee", amount: 3_999 }),
        CHECK,
        "SettlementLine_amount_reference_check",
      );
      await expectFails(
        insert({ contractId: b.contractId }),
        CHECK,
        "SettlementLine_amount_reference_check",
      );
      await expectFails(
        insert({ propertyId: null }),
        CHECK,
        "SettlementLine_amount_reference_check",
      );
      await expectFails(
        insert({ referenceId: randomUUID() }),
        CHECK,
        "SettlementLine_reference_check",
      );
      await expectFails(insert({ kind: "expense" }), CHECK, "SettlementLine_reference_check");
      await expectFails(
        insert({ periodMonth: "2026-03-15" }),
        CHECK,
        "SettlementLine_periodMonth_check",
      );
      // Las dos líneas buenas entran junto con los totales que les corresponden (el diferido los exige).
      await commitAs(a.id, async (client) => {
        await insert2(client, { kind: "late_fee", amount: 4_000 });
        await insert2(client, { position: 2, kind: "fee", amount: -6_000 });
        await client.query(
          `UPDATE "OwnerSettlement" SET "lateFeeAmount" = 4000, "feeAmount" = 6000, "netAmount" = -2000 WHERE "id" = $1`,
          [draftId],
        );
      });
      // Las líneas no se repiten: un tipo por ítem y una posición por liquidación.
      await expectFails(
        insert({ kind: "fee", amount: -6_000, position: 3 }),
        UNIQUE,
        "SettlementLine_reference_key",
      );
      await expectFails(insert({ position: 2, kind: "late_fee", amount: 4_000 }), UNIQUE);
    });

    it("los totales de la liquidación salen de sus líneas (diferido): un total distinto no se confirma", async () => {
      const owner = await newOwner(a);
      const share = await payShare(a, owner);
      await expectFails(
        commitAs(a.id, async (client) => {
          const { lines, totals } = await linesFor(client, a, { payShareIds: [share] });
          const id = await insertRow(client, "OwnerSettlement", {
            tenantId: a.id,
            ownerPersonId: owner,
            currency: "ARS",
            cutoffDate: "2026-03-31",
            ...totals,
            feeAmount: totals.feeAmount! + 1,
            netAmount: totals.netAmount! - 1,
          });
          for (const [index, line] of lines.entries()) {
            await insertRow(client, "SettlementLine", {
              tenantId: a.id,
              settlementId: id,
              position: index + 1,
              ...line,
            });
          }
        }),
        CHECK,
        "OwnerSettlement_totals_check",
      );
      // El neto de la fila también es la suma con signo de sus columnas.
      await expectFails(
        commitAs(a.id, (client) =>
          insertRow(client, "OwnerSettlement", {
            tenantId: a.id,
            ownerPersonId: owner,
            currency: "ARS",
            cutoffDate: "2026-03-31",
            grossAmount: 10,
            netAmount: 11,
          }),
        ),
        CHECK,
        "OwnerSettlement_net_check",
      );
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("CashTransfer (L18-22..24, L22-13)", () => {
    const transferValues = (
      from: string,
      to: string,
      txId: string,
      extra: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
      tenantId: a.id,
      kind: "between_accounts",
      fromCashAccountId: from,
      toCashAccountId: to,
      amount: 10_000,
      occurredOn: "2026-03-10",
      idempotencyKey: `transfer-${randomUUID()}`,
      requestHash: "a".repeat(64),
      transactionId: txId,
      createdBy: a.ownerId,
      ...extra,
    });

    const transfer = async (
      from: string,
      to: string,
      extra: Record<string, unknown> = {},
    ): Promise<string> => {
      const txId = await ledgerTx(a, "cash_transfer", "cash_transfer");
      return commitAs(a.id, (client) =>
        insertRow(client, "CashTransfer", transferValues(from, to, txId, extra)),
      );
    };

    it("deposito de efectivo a banco; entre cuentas de la misma custodia y moneda; retiro de fondos propios de terceros a propia", async () => {
      await transfer(a.cashAccountId, a.bankCashAccountId, { kind: "deposit" });
      await transfer(a.bankCashAccountId, a.cashAccountId);
      await expectFails(transfer(a.cashAccountId, ownCashId), CHECK, "CashTransfer_custody_check");
      await transfer(a.cashAccountId, ownCashId, {
        kind: "own_funds_withdrawal",
        amount: 10_000,
        feesRecognizedAmount: 4_000,
      });
      await transfer(ownCashId, ownBankId, { kind: "deposit" });
    });

    it("reglas por clase: el depósito va de efectivo a banco; el retiro, de terceros a propia; misma moneda; honorarios solo en el retiro", async () => {
      await expectFails(
        transfer(a.bankCashAccountId, a.cashAccountId, { kind: "deposit" }),
        CHECK,
        "CashTransfer_account_kind_check",
      );
      await expectFails(
        transfer(ownCashId, a.cashAccountId, { kind: "own_funds_withdrawal" }),
        CHECK,
        "CashTransfer_custody_check",
      );
      await expectFails(transfer(a.cashAccountId, usdCashId), CHECK, "CashTransfer_currency_check");
      await expectFails(
        transfer(a.cashAccountId, a.bankCashAccountId, { feesRecognizedAmount: 1 }),
        CHECK,
        "CashTransfer_fees_check",
      );
      await expectFails(
        transfer(a.cashAccountId, ownCashId, {
          kind: "own_funds_withdrawal",
          feesRecognizedAmount: 10_001,
        }),
        CHECK,
        "CashTransfer_fees_check",
      );
      await expectFails(
        transfer(a.cashAccountId, a.cashAccountId),
        CHECK,
        "CashTransfer_accounts_distinct_check",
      );
      await expectFails(
        transfer(a.cashAccountId, a.bankCashAccountId, { amount: 0 }),
        CHECK,
        "CashTransfer_amount_check",
      );
      await expectFails(
        transfer(a.cashAccountId, a.bankCashAccountId, { reference: "x".repeat(61) }),
        CHECK,
        "CashTransfer_reference_check",
      );
      await expectFails(
        transfer(a.cashAccountId, a.bankCashAccountId, { idempotencyKey: "corta" }),
        CHECK,
        "CashTransfer_idempotencyKey_check",
      );
      await expectFails(
        transfer(a.cashAccountId, a.bankCashAccountId, { status: "reversed" }),
        CHECK,
        "CashTransfer_status_insert_check",
      );
    });

    it("la clave de idempotencia es única por tenant (B puede repetirla)", async () => {
      const key = `transfer-${randomUUID()}`;
      await transfer(a.cashAccountId, a.bankCashAccountId, { idempotencyKey: key });
      await expectFails(
        transfer(a.cashAccountId, a.bankCashAccountId, { idempotencyKey: key }),
        UNIQUE,
        "CashTransfer_idempotencyKey_key",
      );
      const txB = await ledgerTx(b, "cash_transfer", "cash_transfer");
      await commitAs(b.id, (client) =>
        insertRow(client, "CashTransfer", {
          ...transferValues(b.cashAccountId, b.bankCashAccountId, txB, { idempotencyKey: key }),
          tenantId: b.id,
          createdBy: b.ownerId,
        }),
      );
    });

    it("reversa: solo posted → reversed con sus campos, hacia una transacción reversal del asiento del traspaso; después es inmutable", async () => {
      const id = randomUUID();
      const txId = await ledgerTx(a, "cash_transfer", "cash_transfer", id);
      await commitAs(a.id, (client) =>
        insertRow(
          client,
          "CashTransfer",
          transferValues(a.cashAccountId, a.bankCashAccountId, txId, { id }),
        ),
      );
      const reverse = (reversalTxId: string | null) =>
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "CashTransfer" SET "status" = 'reversed', "reversedAt" = now(), "reversalTransactionId" = $3,
                    "reversalReasonCode" = 'entered_in_error', "reversalNote" = 'error de carga', "updatedAt" = now()
              WHERE "id" = $1 AND "tenantId" = $2`,
            [id, a.id, reversalTxId],
          ),
        );
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(`UPDATE "CashTransfer" SET "amount" = 1 WHERE "id" = $1`, [id]),
        ),
        CHECK,
        "CashTransfer_status_transition_check",
      );
      await expectFails(reverse(null), CHECK, "CashTransfer_reversal_check");
      await expectFails(reverse(txId), CHECK, "CashTransfer_reversalTransaction_distinct_check");
      // Una reversa que no es la del asiento del traspaso no se confirma (diferido).
      const otherSource = randomUUID();
      const otherTx = await ledgerTx(a, "cash_transfer", "cash_transfer", otherSource);
      const unrelated = await reversalTx(a, otherTx, "cash_transfer", otherSource);
      await expectFails(reverse(unrelated), CHECK, "CashTransfer_reversal_transaction_check");
      await reverse(await reversalTx(a, txId, "cash_transfer", id));
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "CashTransfer" WHERE "id" = $1`, [id]),
      ).toBe("reversed");
      // Revertido: no se revierte otra vez ni cambia nada.
      await expectFails(reverse(unrelated), CHECK, "CashTransfer_status_transition_check");
      await expectFails(
        commitAs(a.id, (client) =>
          client.query(
            `UPDATE "CashTransfer" SET "amount" = 1, "status" = 'reversed' WHERE "id" = $1`,
            [id],
          ),
        ),
        CHECK,
        "CashTransfer_status_transition_check",
      );
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("modelos de Sequelize y guard del ORM", () => {
    it("cada consulta sin tenantId falla cerrado (TenantGuardError)", async () => {
      const models = [
        ExpenseModel,
        ExpenseOwnerShareModel,
        OwnerSettlementModel,
        SettlementLineModel,
        CashTransferModel,
      ] as unknown as ModelStatic<Model>[];
      for (const model of models) {
        await expect(
          withTenantContext(appSequelize, a.id, () => model.findAll({ where: {} })),
          model.name,
        ).rejects.toBeInstanceOf(TenantGuardError);
      }
    });

    it("los montos son bigint y los datos de A no aparecen para B", async () => {
      const expense = await withTenantContext(appSequelize, a.id, () =>
        ExpenseModel.findOne({ where: { tenantId: a.id, id: a.expenseId } }),
      );
      expect(expense?.amount).toBe(BigInt(a.expenseAmount));
      expect(expense?.status).toBe("registered");
      expect(expense?.chargedTo).toBe("owner");
      const share = await withTenantContext(appSequelize, a.id, () =>
        ExpenseOwnerShareModel.findOne({ where: { tenantId: a.id, id: a.expenseOwnerShareId } }),
      );
      expect(share?.amount).toBe(BigInt(a.expenseAmount));
      expect(share?.settlementId).toBeNull();
      const settlement = await withTenantContext(appSequelize, a.id, () =>
        OwnerSettlementModel.findOne({ where: { tenantId: a.id, id: a.ownerSettlementId } }),
      );
      expect(settlement?.status).toBe("void");
      expect(settlement?.number).toBeNull();
      expect(settlement?.excludedItems).toEqual([]);
      expect(settlement?.netAmount).toBe(settlement!.grossAmount - settlement!.feeAmount);
      expect(settlement?.payAttempt).toBe(0);
      const line = await withTenantContext(appSequelize, a.id, () =>
        SettlementLineModel.findOne({ where: { tenantId: a.id, id: a.settlementLineId } }),
      );
      expect(line?.amount).toBe(BigInt(a.leasePaymentAmount));
      expect(line?.kind).toBe("collection");
      const transfer = await withTenantContext(appSequelize, a.id, () =>
        CashTransferModel.findOne({ where: { tenantId: a.id, id: a.cashTransferId } }),
      );
      expect(transfer?.amount).toBe(BigInt(a.cashTransferAmount));
      expect(transfer?.feesRecognizedAmount).toBe(0n);
      expect(transfer?.status).toBe("posted");
      const crossed = await withTenantContext(appSequelize, b.id, () =>
        ExpenseModel.findAll({ where: { tenantId: b.id, id: a.expenseId } }),
      );
      expect(crossed).toHaveLength(0);
    });

    it("una línea no admite update por el ORM (privilegios)", async () => {
      await expect(
        withTenantContext(appSequelize, a.id, () =>
          SettlementLineModel.update(
            { position: 5 },
            { where: { tenantId: a.id, id: a.settlementLineId } },
          ),
        ),
      ).rejects.toThrow();
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("down / up", () => {
    it("down quita las cinco tablas, las funciones, los disparadores y las FK que cerró; up los restaura (063 a 066 intactas)", async () => {
      const api = createMigrator(sequelize);
      const toRevert = revertedDownTo(NAME);
      // Revertir la 067 revierte antes la 068 (la tabla de intentos de pago cuelga de OwnerSettlement): termina en la 067.
      expect(toRevert.at(-1)).toBe(NAME);
      const reverted = await api.down({ step: toRevert.length });
      expect(reverted.map((m) => m.name)).toEqual(toRevert);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1)`, [
          [...TENANT_TABLES],
        ]),
      ).toBe(0);
      expect(
        await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE proname = ANY($1)`, [
          FUNCTIONS,
        ]),
      ).toBe(0);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_constraint
            WHERE conname IN ('PaymentOwnerShare_settlement_fkey','ContractLineTemplate_reimbursesExpense_fkey','InstallmentLine_reimbursesExpense_fkey')`,
        ),
      ).toBe(0);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_trigger WHERE tgname IN ('PaymentOwnerShare_mark_guard','PaymentOwnerShare_settlement_complete')`,
        ),
      ).toBe(0);
      // Las tablas y los guardas de la 063 a la 066 siguen.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname IN ('PaymentOwnerShare','LeasePayment','Receipt','Installment') AND relkind = 'r'`,
        ),
      ).toBe(4);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_proc WHERE proname IN ('ledger_append_only_row_guard','ledger_append_only_truncate_guard','payment_owner_share_guard')`,
        ),
      ).toBe(3);
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );

      const applied = await api.up();
      expect(applied.map((m) => m.name)).toEqual(migrationsFrom(NAME));
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1) AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity`,
          [[...TENANT_TABLES]],
        ),
      ).toBe(TENANT_TABLES.length);
      await expectFails(
        migrator.query(`TRUNCATE "SettlementLine"`),
        APPEND_ONLY,
        "SettlementLine_append_only",
      );
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_trigger
            WHERE tgname IN ('Expense_complete','OwnerSettlement_complete','OwnerSettlement_number','SettlementLine_complete','CashTransfer_complete')
              AND tgdeferrable AND tginitdeferred AND tgenabled = 'A'`,
        ),
      ).toBe(5);
    });
  });
});
