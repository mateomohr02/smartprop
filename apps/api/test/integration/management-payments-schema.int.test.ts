import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { Model, ModelStatic, Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigrator } from "../../src/db/migrator.js";
import {
  LeasePaymentModel,
  PaymentAllocationModel,
  PaymentOwnerShareModel,
  ReceiptModel,
  initModels,
} from "../../src/db/models/index.js";
import { TenantGuardError } from "../../src/db/tenant-guard.js";
import { MODEL_REGISTRY, type ModelRegistration } from "../../src/db/tenant-models.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { inContext } from "../../test-utils/db-context.js";
import { issueSettlementsForPayment } from "../../test-utils/management-settlement-fixtures.js";
import { seedDraftContract, seedPerson } from "../../test-utils/management-fixtures.js";
import { connectSequelize, migrationsFrom, revertedDownTo } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";

const NAME = "066-management-payments";
const TENANT_TABLES = [
  "LeasePayment",
  "PaymentAllocation",
  "PaymentOwnerShare",
  "Receipt",
] as const;
const FUNCTIONS = [
  "lease_payment_complete_check",
  "lease_payment_guard",
  "payment_allocation_guard",
  "payment_owner_share_guard",
  "receipt_complete_check",
  "receipt_guard",
];
const REGISTRY = MODEL_REGISTRY as Record<string, ModelRegistration>;

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

/** Periodo (día 1) a `n` meses de 2040-01: sin choques con otros datos de la prueba. */
const period = (n: number): string => {
  const index = 2040 * 12 + n;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, "0")}-01`;
};
const dueOf = (n: number): string => `${period(n).slice(0, 8)}10`;

let periodSeq = 0;
const nextPeriod = (): number => {
  periodSeq += 1;
  return periodSeq;
};

/**
 * Migración 066 (D47, D48, GM4-02): `LeasePayment`, `PaymentAllocation`, `PaymentOwnerShare` y `Receipt`, contra un Postgres real con
 * RLS. Cubre SEC-20 (esquema, RLS, privilegios, guard del ORM y registro), SEC-21 (FK compuestas: un cobro, una imputación, una parte o
 * un recibo de A no apuntan a un recurso de B), SEC-22 (`PaymentAllocation` append-only), INV-11 (Σ imputaciones = monto, diferido), la
 * numeración de recibos sin saltos (L17-23) y las reglas de la reversa (L22-05). Los módulos `collections` y `receipts` (GM4-04 y GM4-05)
 * y la suite de aislamiento del hito (GM4-10) lo repiten sobre los servicios y los endpoints.
 */
describe("migración 066 · cobros, imputaciones, partes y recibos de la gestión (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let app: Client;
  let sequelize: Sequelize;
  let appSequelize: Sequelize;

  interface World {
    tenantId: string;
    userId: string;
    ownerId: string;
    otherOwnerId: string;
    contractId: string;
    cashId: string;
    bankId: string;
    usdCashId: string;
    cashLedgerAccountId: string;
    incomeLedgerAccountId: string;
    receiptDocumentId: string;
    otherDocumentId: string;
  }
  let a: World;
  let b: World;
  let c: World;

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

  /** Asiento balanceado del tenant (caja contra ingreso), con el origen dado. */
  async function ledgerTx(
    w: World,
    kind: string,
    sourceType: string,
    sourceId: string,
  ): Promise<string> {
    return commitMigrator(async (client) => {
      const txId = await insertRow(client, "LedgerTransaction", {
        tenantId: w.tenantId,
        kind,
        occurredOn: "2040-01-15",
        sourceType,
        sourceId,
        idempotencyKey: `m066:${randomUUID()}`,
      });
      await client.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,1,$3,'debit',100,'ARS'), ($1,$2,2,$4,'credit',100,'ARS')`,
        [w.tenantId, txId, w.cashLedgerAccountId, w.incomeLedgerAccountId],
      );
      return txId;
    });
  }

  /** Reversa del asiento de un cobro: mismo origen, movimientos con el lado invertido. */
  async function reversalTx(w: World, originalId: string, sourceId: string): Promise<string> {
    return commitMigrator(async (client) => {
      const txId = await insertRow(client, "LedgerTransaction", {
        tenantId: w.tenantId,
        kind: "reversal",
        occurredOn: "2040-01-16",
        sourceType: "lease_payment",
        sourceId,
        idempotencyKey: `m066:${randomUUID()}`,
        reversesTransactionId: originalId,
        reasonCode: "duplicate",
      });
      await client.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,1,$3,'credit',100,'ARS'), ($1,$2,2,$4,'debit',100,'ARS')`,
        [w.tenantId, txId, w.cashLedgerAccountId, w.incomeLedgerAccountId],
      );
      return txId;
    });
  }

  /** Un contrato en borrador propio (para probar una cuota de OTRO contrato). */
  const freshContract = (w: World): Promise<string> => seedDraftContract(migrator, w.tenantId);

  /** Cuota emitida con una línea de alquiler por `amounts` (flujo del servicio con `app`: borrador, líneas y emisión en una transacción). */
  async function issuedInstallment(
    w: World,
    contractId: string,
    amounts: readonly number[] = [100_000],
  ): Promise<{ id: string; lineIds: string[] }> {
    const n = nextPeriod();
    const txId = await ledgerTx(w, "installment_issue", "installment", randomUUID());
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    return commitAs(w.tenantId, async (client) => {
      const id = await insertRow(client, "Installment", {
        tenantId: w.tenantId,
        contractId,
        periodMonth: period(n),
        dueDate: dueOf(n),
      });
      const lineIds: string[] = [];
      for (const [index, amount] of amounts.entries()) {
        lineIds.push(
          await insertRow(client, "InstallmentLine", {
            tenantId: w.tenantId,
            installmentId: id,
            position: index + 1,
            kind: "rent",
            description: "Alquiler",
            amount,
          }),
        );
      }
      await client.query(
        `UPDATE "Installment" SET "status" = 'issued', "totalAmount" = $3, "issuedAt" = now(), "issueTransactionId" = $4,
                "interestFromDate" = "dueDate" WHERE "id" = $1 AND "tenantId" = $2`,
        [id, w.tenantId, total, txId],
      );
      return { id, lineIds };
    });
  }

  const paymentValues = (
    w: World,
    id: string,
    txId: string,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id,
    tenantId: w.tenantId,
    contractId: w.contractId,
    cashAccountId: w.cashId,
    amount: 100_000,
    principalAmount: 100_000,
    lateFeeAmount: 0,
    receivedOn: "2040-01-15",
    method: "cash",
    idempotencyKey: `pay-${randomUUID()}`,
    requestHash: "a".repeat(64),
    transactionId: txId,
    createdBy: w.userId,
    ...extra,
  });

  /** Siguiente número de recibo: avanza `ManagementSequence('receipt')` de a uno, como el servicio. */
  async function nextReceiptNumber(client: Client, w: World): Promise<number> {
    const { rows } = await client.query<{ lastValue: number }>(
      `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'receipt',1)
       ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
       RETURNING "lastValue"`,
      [w.tenantId],
    );
    return rows[0]!.lastValue;
  }

  interface Posted {
    paymentId: string;
    txId: string;
    installmentId: string;
    lineId: string;
    receiptId: string | null;
    number: number | null;
  }

  /**
   * Flujo real del servicio de cobros con `app`, en UNA transacción: el cobro, sus imputaciones (capital a la línea y, si hay,
   * punitorio) y, si se pide, el recibo con el número de la secuencia. El asiento B del libro se siembra antes (lo postea el libro).
   */
  async function postPayment(
    w: World,
    options: { principal?: number; lateFee?: number; receipt?: boolean } = {},
  ): Promise<Posted> {
    const principal = options.principal ?? 100_000;
    const lateFee = options.lateFee ?? 0;
    const installment = await issuedInstallment(w, w.contractId, [principal]);
    const paymentId = randomUUID();
    const txId = await ledgerTx(w, "lease_payment", "lease_payment", paymentId);
    return commitAs(w.tenantId, async (client) => {
      await insertRow(
        client,
        "LeasePayment",
        paymentValues(w, paymentId, txId, {
          amount: principal + lateFee,
          principalAmount: principal,
          lateFeeAmount: lateFee,
        }),
      );
      await insertRow(client, "PaymentAllocation", {
        tenantId: w.tenantId,
        paymentId,
        installmentId: installment.id,
        installmentLineId: installment.lineIds[0],
        kind: "line",
        amount: principal,
      });
      if (lateFee > 0) {
        await insertRow(client, "PaymentAllocation", {
          tenantId: w.tenantId,
          paymentId,
          installmentId: installment.id,
          kind: "late_fee",
          amount: lateFee,
        });
      }
      let receiptId: string | null = null;
      let number: number | null = null;
      if (options.receipt) {
        number = await nextReceiptNumber(client, w);
        receiptId = await insertRow(client, "Receipt", {
          tenantId: w.tenantId,
          paymentId,
          pointOfSale: 1,
          number,
          issuedOn: "2040-01-15",
        });
      }
      return {
        paymentId,
        txId,
        installmentId: installment.id,
        lineId: installment.lineIds[0]!,
        receiptId,
        number,
      };
    });
  }

  /** Revierte un cobro como el servicio: reversa del asiento y UPDATE del cobro, y (si se pide) anula su recibo, en UNA transacción. */
  async function reversePayment(
    w: World,
    posted: Posted,
    options: { voidReceipt?: boolean; reversalTxId?: string } = {},
  ): Promise<void> {
    const reversalTxId =
      options.reversalTxId ?? (await reversalTx(w, posted.txId, posted.paymentId));
    await commitAs(w.tenantId, async (client) => {
      await client.query(
        `UPDATE "LeasePayment" SET "status" = 'reversed', "reversedAt" = now(), "reversalTransactionId" = $3,
                "reversalReasonCode" = 'duplicate', "reversalNote" = 'cobro duplicado', "updatedAt" = now()
          WHERE "id" = $1 AND "tenantId" = $2`,
        [posted.paymentId, w.tenantId, reversalTxId],
      );
      if (options.voidReceipt && posted.receiptId) {
        await client.query(
          `UPDATE "Receipt" SET "voidedAt" = now(), "updatedAt" = now() WHERE "id" = $1 AND "tenantId" = $2`,
          [posted.receiptId, w.tenantId],
        );
      }
    });
  }

  async function seedWorld(slug: string): Promise<World> {
    const tenantId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
        [slug],
      )
    ).rows[0]!.id;
    const w = { tenantId } as World;
    w.userId = await insertRow(migrator, "User", {
      tenantId,
      role: "owner",
      email: `${slug}@example.com`,
      emailNorm: `${slug}@example.com`,
      name: `Usuario ${slug}`,
      passwordHash: "hash-de-prueba",
    });
    w.ownerId = await seedPerson(migrator, tenantId, ["owner"]);
    w.otherOwnerId = await seedPerson(migrator, tenantId, ["owner"]);
    w.contractId = await freshContract(w);
    w.cashId = await insertRow(migrator, "CashAccount", {
      tenantId,
      name: `Caja ${slug}`,
      kind: "cash",
      custody: "third_party",
      currency: "ARS",
    });
    w.bankId = await insertRow(migrator, "CashAccount", {
      tenantId,
      name: `Banco ${slug}`,
      kind: "bank",
      custody: "third_party",
      currency: "ARS",
    });
    w.usdCashId = await insertRow(migrator, "CashAccount", {
      tenantId,
      name: `Caja USD ${slug}`,
      kind: "cash",
      custody: "third_party",
      currency: "USD",
    });
    w.cashLedgerAccountId = await insertRow(migrator, "LedgerAccount", {
      tenantId,
      code: "1.1",
      type: "asset",
      normalBalance: "debit",
      currency: "ARS",
      cashAccountId: w.cashId,
    });
    w.incomeLedgerAccountId = await insertRow(migrator, "LedgerAccount", {
      tenantId,
      code: "4.1",
      type: "income",
      normalBalance: "credit",
      currency: "ARS",
    });
    for (const [key, kind] of [
      ["receiptDocumentId", "receipt"],
      ["otherDocumentId", "other"],
    ] as const) {
      const id = randomUUID();
      await migrator.query(
        `INSERT INTO "Document" ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","uploadedBy")
         VALUES ($1,$2,$3,'receipt',$4,'recibo.pdf','application/pdf',100,$5,$6)`,
        [id, tenantId, kind, randomUUID(), `tenants/${tenantId}/documents/${id}`, w.userId],
      );
      w[key] = id;
    }
    return w;
  }

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    app = await pg.connect("app");
    sequelize = connectSequelize(pg.migratorUri);
    appSequelize = connectSequelize(pg.appUri);
    initModels(appSequelize);
    a = await seedWorld("m066a");
    b = await seedWorld("m066b");
    c = await seedWorld("m066c");
    // Una fila en cada tabla de tenant de A y de B, para las pruebas de RLS.
    for (const w of [a, b]) {
      const posted = await postPayment(w, { receipt: true });
      await commitAs(w.tenantId, (client) =>
        insertRow(client, "PaymentOwnerShare", {
          tenantId: w.tenantId,
          paymentId: posted.paymentId,
          ownerPersonId: w.ownerId,
          kind: "collection",
          grossAmount: 100_000,
          lateFeeAmount: 0,
          feeAmount: 6_000,
        }),
      );
    }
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
    it("las cuatro tablas tienen RLS ENABLE + FORCE y tenantId NOT NULL", async () => {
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

    it("LeasePayment, PaymentOwnerShare y Receipt: UNA política tenant_isolation, sin nada para superadmin ni system (D47.5)", async () => {
      for (const table of ["LeasePayment", "PaymentOwnerShare", "Receipt"]) {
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

    it("PaymentAllocation (append-only): políticas solo de SELECT e INSERT, ninguna de UPDATE ni de DELETE (capa 2 de §8.6)", async () => {
      const { rows } = await migrator.query<{
        policyname: string;
        cmd: string;
        qual: string | null;
      }>(
        `SELECT policyname, cmd, qual FROM pg_policies
          WHERE schemaname = 'public' AND tablename = 'PaymentAllocation' ORDER BY policyname`,
      );
      expect(rows.map((r) => [r.policyname, r.cmd])).toEqual([
        ["tenant_isolation_insert", "INSERT"],
        ["tenant_isolation_select", "SELECT"],
      ]);
      expect(rows.find((r) => r.cmd === "SELECT")!.qual).not.toMatch(/superadmin|system/);
    });

    it("privilegios de app exactos y coherentes con MODEL_REGISTRY: sin DELETE; PaymentAllocation solo SELECT e INSERT", async () => {
      for (const table of TENANT_TABLES) {
        const { rows } = await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants
            WHERE table_name = $1 AND grantee = 'app' ORDER BY 1`,
          [table],
        );
        const expected =
          table === "PaymentAllocation" ? ["INSERT", "SELECT"] : ["INSERT", "SELECT", "UPDATE"];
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

    it("sin funciones SECURITY DEFINER nuevas: las de la 066 son SECURITY INVOKER con search_path fijo", async () => {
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

    it("todos los disparadores de las tablas nuevas están en ENABLE ALWAYS y los diferidos son DEFERRABLE INITIALLY DEFERRED", async () => {
      const { rows } = await migrator.query<{
        tgname: string;
        tgenabled: string;
        tgdeferrable: boolean;
        tginitdeferred: boolean;
      }>(
        `SELECT t.tgname, t.tgenabled, t.tgdeferrable, t.tginitdeferred FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
          WHERE c.relname = ANY($1) AND NOT t.tgisinternal ORDER BY 1`,
        [[...TENANT_TABLES]],
      );
      expect(rows.map((r) => r.tgname)).toEqual([
        "LeasePayment_complete",
        "LeasePayment_guard",
        "PaymentAllocation_append_only",
        "PaymentAllocation_complete",
        "PaymentAllocation_guard",
        "PaymentAllocation_no_truncate",
        "PaymentOwnerShare_guard",
        // La 067 suma a las partes el guarda de la marca y el diferido que la ata a las lineas de la liquidacion (INV-12).
        "PaymentOwnerShare_mark_guard",
        "PaymentOwnerShare_settlement_complete",
        "Receipt_complete",
        "Receipt_guard",
        "Receipt_no_delete",
        "Receipt_no_truncate",
      ]);
      for (const row of rows) expect(row.tgenabled, row.tgname).toBe("A");
      const deferred = rows.filter((r) => r.tgdeferrable && r.tginitdeferred).map((r) => r.tgname);
      expect(deferred).toEqual([
        "LeasePayment_complete",
        "PaymentAllocation_complete",
        "PaymentOwnerShare_settlement_complete",
        "Receipt_complete",
      ]);
    });

    it("app no puede apagar un disparador (no es dueño de la tabla)", async () => {
      await expectFails(
        commitAs(a.tenantId, (client) =>
          client.query(
            `ALTER TABLE "PaymentAllocation" DISABLE TRIGGER "PaymentAllocation_append_only"`,
          ),
        ),
        "42501",
      );
      await expectFails(
        commitAs(a.tenantId, (client) =>
          client.query(`ALTER TABLE "Receipt" DISABLE TRIGGER "Receipt_complete"`),
        ),
        "42501",
      );
    });

    it("cada tabla tiene un índice que empieza por tenantId; unicidades de clave de idempotencia, recibo y parte", async () => {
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
          "LeasePayment_idempotencyKey_key",
          "Receipt_tenant_pointOfSale_number_key",
          "Receipt_paymentId_key",
          "PaymentOwnerShare_payment_owner_kind_key",
        ]),
      );
      expect(byName.LeasePayment_idempotencyKey_key).toContain('("tenantId", "idempotencyKey")');
      expect(byName.Receipt_tenant_pointOfSale_number_key).toContain(
        '("tenantId", "pointOfSale", number)',
      );
    });

    it("los CHECK de enums coinciden con packages/shared", async () => {
      const defs = await migrator.query<{ conname: string; def: string }>(
        `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conname IN ('LeasePayment_method_check','LeasePayment_status_check','PaymentAllocation_kind_check','PaymentOwnerShare_kind_check')`,
      );
      const by = Object.fromEntries(defs.rows.map((r) => [r.conname, r.def]));
      for (const value of ["cash", "bank_transfer", "check", "other"]) {
        expect(by.LeasePayment_method_check).toContain(`'${value}'`);
      }
      for (const value of ["posted", "reversed"])
        expect(by.LeasePayment_status_check).toContain(`'${value}'`);
      for (const value of ["line", "late_fee"])
        expect(by.PaymentAllocation_kind_check).toContain(`'${value}'`);
      for (const value of ["collection", "reversal"]) {
        expect(by.PaymentOwnerShare_kind_check).toContain(`'${value}'`);
      }
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("RLS de las tablas de tenant", () => {
    it("sin app.tenant_id las cuatro tablas devuelven 0 filas (falla cerrado, SEC-10)", async () => {
      for (const table of TENANT_TABLES) {
        const rows = await inContext(
          app,
          null,
          async (client) => (await client.query(`SELECT 1 FROM "${table}"`)).rowCount,
        );
        expect(rows, table).toBe(0);
      }
    });

    it("con el tenant A solo ven filas de A; con superadmin o system, ninguna (aunque lleven app.tenant_id; SEC-11, SEC-12)", async () => {
      for (const table of TENANT_TABLES) {
        const own = await inContext(
          app,
          { tenantId: a.tenantId },
          async (client) =>
            (await client.query<{ tenantId: string }>(`SELECT "tenantId" FROM "${table}"`)).rows,
        );
        expect(own.length, table).toBeGreaterThan(0);
        expect(
          own.every((row) => row.tenantId === a.tenantId),
          table,
        ).toBe(true);
        for (const role of ["superadmin", "system"] as const) {
          const rows = await inContext(
            app,
            { role, tenantId: a.tenantId },
            async (client) => (await client.query(`SELECT 1 FROM "${table}"`)).rowCount,
          );
          expect(rows, `${table} como ${role}`).toBe(0);
        }
      }
    });

    it("no se inserta una fila de otro tenant (42501) y no se lee la del vecino por id", async () => {
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "PaymentOwnerShare", {
            tenantId: b.tenantId,
            paymentId: randomUUID(),
            ownerPersonId: b.ownerId,
            kind: "collection",
            grossAmount: 1,
            lateFeeAmount: 0,
            feeAmount: 0,
          }),
        ),
        "42501",
      );
      const { rows: other } = await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LeasePayment" WHERE "tenantId" = $1 LIMIT 1`,
        [b.tenantId],
      );
      const seen = await inContext(
        app,
        { tenantId: a.tenantId },
        async (client) =>
          (await client.query(`SELECT 1 FROM "LeasePayment" WHERE "id" = $1`, [other[0]!.id]))
            .rowCount,
      );
      expect(seen).toBe(0);
    });

    it("un UPDATE de una fila ajena no toca nada (0 filas)", async () => {
      const updated = await commitAs(a.tenantId, async (client) => {
        const { rowCount } = await client.query(
          `UPDATE "PaymentOwnerShare" SET "settlementId" = $2 WHERE "tenantId" = $1`,
          [b.tenantId, randomUUID()],
        );
        return rowCount;
      });
      expect(updated).toBe(0);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "PaymentOwnerShare" WHERE "tenantId" = $1 AND "settlementId" IS NOT NULL`,
          [b.tenantId],
        ),
      ).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("FK compuestas: nada de A apunta a un recurso de B (SEC-21)", () => {
    it("un cobro de A con el contrato, la caja o el asiento de B falla con 23503", async () => {
      const txId = await ledgerTx(a, "lease_payment", "lease_payment", randomUUID());
      const foreignTx = await ledgerTx(b, "lease_payment", "lease_payment", randomUUID());
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "LeasePayment",
            paymentValues(a, randomUUID(), txId, { contractId: b.contractId }),
          ),
        ),
        "23503",
        "LeasePayment_contract_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "LeasePayment",
            paymentValues(a, randomUUID(), txId, { cashAccountId: b.cashId }),
          ),
        ),
        "23503",
        "LeasePayment_cashAccount_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "LeasePayment", paymentValues(a, randomUUID(), foreignTx)),
        ),
        "23503",
        "LeasePayment_transaction_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "LeasePayment",
            paymentValues(a, randomUUID(), txId, { createdBy: b.userId }),
          ),
        ),
        "23503",
        "LeasePayment_createdBy_fkey",
      );
    });

    it("una imputación de A con la cuota, la línea o el cobro de B falla con 23503; una línea de otra cuota de A también", async () => {
      const own = await issuedInstallment(a, a.contractId);
      const other = await issuedInstallment(a, a.contractId);
      const foreign = await issuedInstallment(b, b.contractId);
      const paymentId = randomUUID();
      const txId = await ledgerTx(a, "lease_payment", "lease_payment", paymentId);
      const base = { tenantId: a.tenantId, kind: "line", amount: 100_000 };
      const attempt = (extra: Record<string, unknown>) =>
        commitAs(a.tenantId, async (client) => {
          await insertRow(client, "LeasePayment", paymentValues(a, paymentId, txId));
          await insertRow(client, "PaymentAllocation", { ...base, paymentId, ...extra });
        });
      await expectFails(
        attempt({ installmentId: foreign.id, installmentLineId: foreign.lineIds[0] }),
        "23503",
        "PaymentAllocation_installment_fkey",
      );
      await expectFails(
        attempt({ installmentId: own.id, installmentLineId: foreign.lineIds[0] }),
        "23503",
        "PaymentAllocation_line_fkey",
      );
      // Una línea de OTRA cuota del mismo tenant tampoco: la FK es (línea, cuota, tenant).
      await expectFails(
        attempt({ installmentId: own.id, installmentLineId: other.lineIds[0] }),
        "23503",
        "PaymentAllocation_line_fkey",
      );
      // El cobro de B desde A.
      const foreignPayment = (
        await migrator.query<{ id: string }>(
          `SELECT "id" FROM "LeasePayment" WHERE "tenantId" = $1 LIMIT 1`,
          [b.tenantId],
        )
      ).rows[0]!.id;
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "PaymentAllocation", {
            ...base,
            paymentId: foreignPayment,
            installmentId: own.id,
            installmentLineId: own.lineIds[0],
          }),
        ),
        "23503",
        "PaymentAllocation_payment_fkey",
      );
    });

    it("una parte con el propietario o el cobro de B, y un recibo con el cobro o el documento de B, fallan con 23503", async () => {
      const posted = await postPayment(a);
      // Un cobro de B SIN recibo (el unico de B con recibo chocaria antes por la unicidad).
      const foreignPayment = (await postPayment(b)).paymentId;
      const share = (extra: Record<string, unknown>) => ({
        tenantId: a.tenantId,
        paymentId: posted.paymentId,
        ownerPersonId: a.ownerId,
        kind: "collection",
        grossAmount: 1,
        lateFeeAmount: 0,
        feeAmount: 0,
        ...extra,
      });
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "PaymentOwnerShare", share({ ownerPersonId: b.ownerId })),
        ),
        "23503",
        "PaymentOwnerShare_owner_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "PaymentOwnerShare", share({ paymentId: foreignPayment })),
        ),
        "23503",
        "PaymentOwnerShare_payment_fkey",
      );
      await expectFails(
        commitAs(a.tenantId, async (client) => {
          const number = await nextReceiptNumber(client, a);
          await insertRow(client, "Receipt", {
            tenantId: a.tenantId,
            paymentId: foreignPayment,
            pointOfSale: 1,
            number,
            issuedOn: "2040-01-15",
          });
        }),
        "23503",
        "Receipt_payment_fkey",
      );
      const withReceipt = await postPayment(a, { receipt: true });
      await expectFails(
        commitAs(a.tenantId, (client) =>
          client.query(`UPDATE "Receipt" SET "documentId" = $2 WHERE "id" = $1`, [
            withReceipt.receiptId,
            b.receiptDocumentId,
          ]),
        ),
        "23503",
        "Receipt_document_fkey",
      );
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("PaymentAllocation es append-only (INV-02, SEC-22)", () => {
    it("el rol app no puede UPDATE, DELETE ni TRUNCATE (42501)", async () => {
      await expectFails(
        inContext(app, { tenantId: a.tenantId }, (client) =>
          client.query(`UPDATE "PaymentAllocation" SET "amount" = 1`),
        ),
        "42501",
      );
      await expectFails(
        inContext(app, { tenantId: a.tenantId }, (client) =>
          client.query(`DELETE FROM "PaymentAllocation"`),
        ),
        "42501",
      );
      await expectFails(
        inContext(app, { tenantId: a.tenantId }, (client) =>
          client.query(`TRUNCATE "PaymentAllocation"`),
        ),
        "42501",
      );
    });

    it("migrator (dueño) tampoco: los disparadores lanzan para cualquier rol, en UPDATE, DELETE y TRUNCATE", async () => {
      await expectFails(
        migrator.query(`UPDATE "PaymentAllocation" SET "amount" = 1`),
        "23001",
        "PaymentAllocation_append_only",
      );
      await expectFails(
        migrator.query(`DELETE FROM "PaymentAllocation"`),
        "23001",
        "PaymentAllocation_append_only",
      );
      await expectFails(
        migrator.query(`TRUNCATE "PaymentAllocation"`),
        "23001",
        "PaymentAllocation_append_only",
      );
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "PaymentAllocation" WHERE "amount" = 1`,
        ),
      ).toBe(0);
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("LeasePayment", () => {
    it("la clave de idempotencia es única por tenant (23505) y otro tenant puede repetirla", async () => {
      const key = `idem-${randomUUID()}`;
      const first = randomUUID();
      const txFirst = await ledgerTx(a, "lease_payment", "lease_payment", first);
      const installment = await issuedInstallment(a, a.contractId);
      await commitAs(a.tenantId, async (client) => {
        await insertRow(
          client,
          "LeasePayment",
          paymentValues(a, first, txFirst, { idempotencyKey: key }),
        );
        await insertRow(client, "PaymentAllocation", {
          tenantId: a.tenantId,
          paymentId: first,
          installmentId: installment.id,
          installmentLineId: installment.lineIds[0],
          kind: "line",
          amount: 100_000,
        });
      });
      const second = randomUUID();
      const txSecond = await ledgerTx(a, "lease_payment", "lease_payment", second);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "LeasePayment",
            paymentValues(a, second, txSecond, { idempotencyKey: key }),
          ),
        ),
        "23505",
        "LeasePayment_idempotencyKey_key",
      );
      const inB = randomUUID();
      const txB = await ledgerTx(b, "lease_payment", "lease_payment", inB);
      const installmentB = await issuedInstallment(b, b.contractId);
      await commitAs(b.tenantId, async (client) => {
        await insertRow(
          client,
          "LeasePayment",
          paymentValues(b, inB, txB, { idempotencyKey: key }),
        );
        await insertRow(client, "PaymentAllocation", {
          tenantId: b.tenantId,
          paymentId: inB,
          installmentId: installmentB.id,
          installmentLineId: installmentB.lineIds[0],
          kind: "line",
          amount: 100_000,
        });
      });
    });

    it("un asiento sirve a un solo cobro (UNIQUE transactionId)", async () => {
      const posted = await postPayment(a);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "LeasePayment", paymentValues(a, randomUUID(), posted.txId)),
        ),
        "23505",
        "LeasePayment_transactionId_key",
      );
    });

    it("CHECK: monto, partes, método, referencia, clave, hash y estado", async () => {
      const cases: [Record<string, unknown>, string][] = [
        [{ amount: 0, principalAmount: 0 }, "LeasePayment_amount_check"],
        [{ principalAmount: 60_000, lateFeeAmount: 30_000 }, "LeasePayment_parts_check"],
        [{ principalAmount: 150_000, lateFeeAmount: -50_000 }, "LeasePayment_parts_check"],
        [{ method: "crypto" }, "LeasePayment_method_check"],
        [{ reference: "" }, "LeasePayment_reference_check"],
        [{ reference: "x".repeat(61) }, "LeasePayment_reference_check"],
        [{ reference: "linea\nnueva" }, "LeasePayment_reference_check"],
        [{ idempotencyKey: "corta" }, "LeasePayment_idempotencyKey_check"],
        [{ idempotencyKey: "tiene espacios en la clave" }, "LeasePayment_idempotencyKey_check"],
        [{ idempotencyKey: "x".repeat(101) }, "LeasePayment_idempotencyKey_check"],
        [{ requestHash: "no-es-un-hash" }, "LeasePayment_requestHash_check"],
      ];
      for (const [extra, constraint] of cases) {
        const id = randomUUID();
        const txId = await ledgerTx(a, "lease_payment", "lease_payment", id);
        await expectFails(
          commitAs(a.tenantId, (client) =>
            insertRow(client, "LeasePayment", paymentValues(a, id, txId, extra)),
          ),
          "23514",
          constraint,
        );
      }
    });

    it("un cobro nace posted; con app no se inserta uno ya revertido", async () => {
      const id = randomUUID();
      const txId = await ledgerTx(a, "lease_payment", "lease_payment", id);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "LeasePayment",
            paymentValues(a, id, txId, {
              status: "reversed",
              reversedAt: new Date().toISOString(),
              reversalTransactionId: txId,
              reversalReasonCode: "duplicate",
            }),
          ),
        ),
        "23514",
        "LeasePayment_status_insert_check",
      );
    });

    it("la caja y el contrato son de la misma moneda (CO-05) y un cobro en efectivo va a una caja de efectivo (O-45)", async () => {
      const usd = randomUUID();
      const txUsd = await ledgerTx(a, "lease_payment", "lease_payment", usd);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "LeasePayment",
            paymentValues(a, usd, txUsd, { cashAccountId: a.usdCashId }),
          ),
        ),
        "23514",
        "LeasePayment_currency_check",
      );
      const bank = randomUUID();
      const txBank = await ledgerTx(a, "lease_payment", "lease_payment", bank);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "LeasePayment",
            paymentValues(a, bank, txBank, { cashAccountId: a.bankId, method: "cash" }),
          ),
        ),
        "23514",
        "LeasePayment_method_cash_check",
      );
      // Una transferencia a un banco, en cambio, entra.
      const installment = await issuedInstallment(a, a.contractId);
      const ok = randomUUID();
      const txOk = await ledgerTx(a, "lease_payment", "lease_payment", ok);
      await commitAs(a.tenantId, async (client) => {
        await insertRow(
          client,
          "LeasePayment",
          paymentValues(a, ok, txOk, {
            cashAccountId: a.bankId,
            method: "bank_transfer",
            reference: "TRF-0001",
          }),
        );
        await insertRow(client, "PaymentAllocation", {
          tenantId: a.tenantId,
          paymentId: ok,
          installmentId: installment.id,
          installmentLineId: installment.lineIds[0],
          kind: "line",
          amount: 100_000,
        });
      });
    });

    it("INV-11: un cobro sin imputaciones, o con imputaciones que no suman sus partes, no se puede confirmar", async () => {
      const bare = randomUUID();
      const txBare = await ledgerTx(a, "lease_payment", "lease_payment", bare);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "LeasePayment", paymentValues(a, bare, txBare)),
        ),
        "23514",
        "LeasePayment_allocations_sum_check",
      );
      const installment = await issuedInstallment(a, a.contractId, [200_000]);
      const short = randomUUID();
      const txShort = await ledgerTx(a, "lease_payment", "lease_payment", short);
      await expectFails(
        commitAs(a.tenantId, async (client) => {
          await insertRow(client, "LeasePayment", paymentValues(a, short, txShort));
          await insertRow(client, "PaymentAllocation", {
            tenantId: a.tenantId,
            paymentId: short,
            installmentId: installment.id,
            installmentLineId: installment.lineIds[0],
            kind: "line",
            amount: 99_999,
          });
        }),
        "23514",
        "LeasePayment_allocations_sum_check",
      );
      // El capital va a líneas y los punitorios a punitorios: un punitorio de más tampoco cierra.
      const mixed = randomUUID();
      const txMixed = await ledgerTx(a, "lease_payment", "lease_payment", mixed);
      await expectFails(
        commitAs(a.tenantId, async (client) => {
          await insertRow(client, "LeasePayment", paymentValues(a, mixed, txMixed));
          await insertRow(client, "PaymentAllocation", {
            tenantId: a.tenantId,
            paymentId: mixed,
            installmentId: installment.id,
            kind: "late_fee",
            amount: 100_000,
          });
        }),
        "23514",
        "LeasePayment_allocations_sum_check",
      );
    });

    it("INV-11: una imputación agregada DESPUÉS a un cobro ya cerrado no se puede confirmar", async () => {
      const posted = await postPayment(a);
      const extra = await issuedInstallment(a, a.contractId);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "PaymentAllocation", {
            tenantId: a.tenantId,
            paymentId: posted.paymentId,
            installmentId: extra.id,
            installmentLineId: extra.lineIds[0],
            kind: "line",
            amount: 1,
          }),
        ),
        "23514",
        "LeasePayment_allocations_sum_check",
      );
    });

    it("cobro con punitorios: capital a la línea y punitorio sin línea (CO-03)", async () => {
      const posted = await postPayment(a, { principal: 195_000, lateFee: 5_000 });
      expect(
        await scalar<string>(
          `SELECT string_agg("kind" || ':' || "amount"::text, ',' ORDER BY "kind") AS v FROM "PaymentAllocation" WHERE "paymentId" = $1`,
          [posted.paymentId],
        ),
      ).toBe("late_fee:5000,line:195000");
    });

    it("imputación: una cuota de OTRO contrato, o en borrador, o un punitorio con línea se rechazan", async () => {
      const otherContract = await freshContract(a);
      const foreign = await issuedInstallment(a, otherContract);
      const paymentId = randomUUID();
      const txId = await ledgerTx(a, "lease_payment", "lease_payment", paymentId);
      const attempt = (allocation: Record<string, unknown>) =>
        commitAs(a.tenantId, async (client) => {
          await insertRow(client, "LeasePayment", paymentValues(a, paymentId, txId));
          await insertRow(client, "PaymentAllocation", {
            tenantId: a.tenantId,
            paymentId,
            kind: "line",
            amount: 100_000,
            ...allocation,
          });
        });
      await expectFails(
        attempt({ installmentId: foreign.id, installmentLineId: foreign.lineIds[0] }),
        "23514",
        "PaymentAllocation_contract_check",
      );
      // Una cuota en borrador (todavia no emitida) no se imputa.
      await expectFails(
        commitAs(a.tenantId, async (client) => {
          const n = nextPeriod();
          const id = await insertRow(client, "Installment", {
            tenantId: a.tenantId,
            contractId: a.contractId,
            periodMonth: period(n),
            dueDate: dueOf(n),
          });
          const line = await insertRow(client, "InstallmentLine", {
            tenantId: a.tenantId,
            installmentId: id,
            position: 1,
            kind: "rent",
            description: "Alquiler",
            amount: 100_000,
          });
          await insertRow(client, "LeasePayment", paymentValues(a, paymentId, txId));
          await insertRow(client, "PaymentAllocation", {
            tenantId: a.tenantId,
            paymentId,
            installmentId: id,
            installmentLineId: line,
            kind: "line",
            amount: 100_000,
          });
        }),
        "23514",
        "PaymentAllocation_installment_status_check",
      );
      const own = await issuedInstallment(a, a.contractId);
      await expectFails(
        attempt({ installmentId: own.id, installmentLineId: own.lineIds[0], kind: "late_fee" }),
        "23514",
        "PaymentAllocation_kind_line_check",
      );
      await expectFails(
        attempt({ installmentId: own.id, installmentLineId: null }),
        "23514",
        "PaymentAllocation_kind_line_check",
      );
      await expectFails(
        attempt({ installmentId: own.id, installmentLineId: own.lineIds[0], amount: 0 }),
        "23514",
        "PaymentAllocation_amount_check",
      );
    });

    it("solo cambia posted → reversed con sus campos de reversa; el resto del cobro es inmutable (L22-05)", async () => {
      const posted = await postPayment(a);
      const reversal = await reversalTx(a, posted.txId, posted.paymentId);
      const update = (set: string, params: unknown[] = []) =>
        commitAs(a.tenantId, (client) =>
          client.query(`UPDATE "LeasePayment" SET ${set} WHERE "id" = $1`, [
            posted.paymentId,
            ...params,
          ]),
        );
      const reverseSet = `"status" = 'reversed', "reversedAt" = now(), "reversalTransactionId" = $2, "reversalReasonCode" = 'duplicate'`;
      // Cambiar el monto (aun junto con una reversa válida).
      await expectFails(
        update(`${reverseSet}, "amount" = 5, "principalAmount" = 5`, [reversal]),
        "23514",
        "LeasePayment_immutable_columns_check",
      );
      await expectFails(
        update(`"receivedOn" = '2041-01-01'`),
        "23514",
        "LeasePayment_status_transition_check",
      );
      await expectFails(
        update(`${reverseSet}, "receivedOn" = '2041-01-01'`, [reversal]),
        "23514",
        "LeasePayment_immutable_columns_check",
      );
      await expectFails(
        update(`${reverseSet}, "idempotencyKey" = 'otra-clave-distinta'`, [reversal]),
        "23514",
        "LeasePayment_immutable_columns_check",
      );
      // Una reversa válida pasa; después es final.
      await update(`${reverseSet}, "reversalNote" = 'cobro duplicado'`, [reversal]);
      await expectFails(
        update(`"status" = 'posted'`),
        "23514",
        "LeasePayment_status_transition_check",
      );
      await expectFails(
        update(`"reversalNote" = 'otra nota'`),
        "23514",
        "LeasePayment_status_transition_check",
      );
    });

    it("la reversa de un cobro es la reversa de SU asiento (no un asiento cualquiera) y se confirma completa", async () => {
      const posted = await postPayment(a);
      const unrelated = await ledgerTx(a, "lease_payment", "lease_payment", randomUUID());
      await expectFails(
        reversePayment(a, posted, { reversalTxId: unrelated }),
        "23514",
        "LeasePayment_reversal_transaction_check",
      );
      await expectFails(
        reversePayment(a, posted, { reversalTxId: posted.txId }),
        "23514",
        "LeasePayment_reversalTransaction_distinct_check",
      );
      await reversePayment(a, posted);
      expect(
        await scalar<string>(`SELECT "status" AS v FROM "LeasePayment" WHERE "id" = $1`, [
          posted.paymentId,
        ]),
      ).toBe("reversed");
      // Las imputaciones no se tocan: siguen sumando el monto del cobro revertido.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM "PaymentAllocation" WHERE "paymentId" = $1`,
          [posted.paymentId],
        ),
      ).toBe(1);
    });

    it("CHECK de la reversa (con migrator, que no pasa por el guarda de UPDATE): campos coherentes con el estado, motivo y nota", async () => {
      const posted = await postPayment(a);
      const reversal = await reversalTx(a, posted.txId, posted.paymentId);
      const run = (set: string, params: unknown[] = []) =>
        commitMigrator((client) =>
          client.query(`UPDATE "LeasePayment" SET ${set} WHERE "id" = $1`, [
            posted.paymentId,
            ...params,
          ]),
        );
      await expectFails(run(`"reversedAt" = now()`), "23514", "LeasePayment_reversal_check");
      await expectFails(run(`"reversalNote" = 'nota'`), "23514", "LeasePayment_reversal_check");
      await expectFails(run(`"status" = 'reversed'`), "23514", "LeasePayment_reversal_check");
      const full = `"status" = 'reversed', "reversedAt" = now(), "reversalTransactionId" = $2`;
      await expectFails(
        run(`${full}, "reversalReasonCode" = 'porque_si'`, [reversal]),
        "23514",
        "LeasePayment_reversalReasonCode_check",
      );
      await expectFails(
        run(`${full}, "reversalReasonCode" = 'duplicate', "reversalNote" = $3`, [
          reversal,
          "x".repeat(141),
        ]),
        "23514",
        "LeasePayment_reversalNote_check",
      );
    });

    it("app no borra cobros (42501)", async () => {
      await expectFails(
        inContext(app, { tenantId: a.tenantId }, (client) =>
          client.query(`DELETE FROM "LeasePayment"`),
        ),
        "42501",
      );
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("PaymentOwnerShare", () => {
    const share = (
      w: World,
      paymentId: string,
      extra: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
      tenantId: w.tenantId,
      paymentId,
      ownerPersonId: w.ownerId,
      kind: "collection",
      grossAmount: 100_000,
      lateFeeAmount: 0,
      feeAmount: 6_000,
      ...extra,
    });

    it("CHECK: importes con el signo de su tipo; una parte por propietario, cobro y tipo", async () => {
      const posted = await postPayment(a);
      const bad: [Record<string, unknown>, string][] = [
        [{ grossAmount: -1 }, "PaymentOwnerShare_sign_check"],
        [{ feeAmount: -1 }, "PaymentOwnerShare_sign_check"],
        [{ kind: "reversal", grossAmount: 1, feeAmount: 0 }, "PaymentOwnerShare_sign_check"],
        [{ kind: "ajuste" }, "PaymentOwnerShare_kind_check"],
      ];
      for (const [extra, constraint] of bad) {
        await expectFails(
          commitAs(a.tenantId, (client) =>
            insertRow(client, "PaymentOwnerShare", share(a, posted.paymentId, extra)),
          ),
          "23514",
          constraint,
        );
      }
      await commitAs(a.tenantId, (client) =>
        insertRow(client, "PaymentOwnerShare", share(a, posted.paymentId)),
      );
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(client, "PaymentOwnerShare", share(a, posted.paymentId)),
        ),
        "23505",
        "PaymentOwnerShare_payment_owner_kind_key",
      );
      // Otro propietario y la parte `reversal` (negativa) del mismo propietario sí entran.
      await commitAs(a.tenantId, async (client) => {
        await insertRow(
          client,
          "PaymentOwnerShare",
          share(a, posted.paymentId, { ownerPersonId: a.otherOwnerId }),
        );
        await insertRow(
          client,
          "PaymentOwnerShare",
          share(a, posted.paymentId, {
            kind: "reversal",
            grossAmount: -100_000,
            feeAmount: -6_000,
          }),
        );
      });
    });

    it("nace sin liquidar y sin anular; después solo cambian settlementId y voidedAt (esta última, una vez)", async () => {
      const posted = await postPayment(a);
      await expectFails(
        commitAs(a.tenantId, (client) =>
          insertRow(
            client,
            "PaymentOwnerShare",
            share(a, posted.paymentId, { settlementId: randomUUID() }),
          ),
        ),
        "23514",
        "PaymentOwnerShare_insert_check",
      );
      const id = await commitAs(a.tenantId, (client) =>
        insertRow(client, "PaymentOwnerShare", share(a, posted.paymentId)),
      );
      const update = (set: string, params: unknown[] = []) =>
        commitAs(a.tenantId, (client) =>
          client.query(`UPDATE "PaymentOwnerShare" SET ${set} WHERE "id" = $1`, [id, ...params]),
        );
      await expectFails(
        update(`"grossAmount" = 1`),
        "23514",
        "PaymentOwnerShare_immutable_columns_check",
      );
      await expectFails(
        update(`"feeAmount" = 0`),
        "23514",
        "PaymentOwnerShare_immutable_columns_check",
      );
      await expectFails(
        update(`"ownerPersonId" = $2`, [a.otherOwnerId]),
        "23514",
        "PaymentOwnerShare_immutable_columns_check",
      );
      // Desde la 067 la marca es una liquidacion emitida real; para anular la parte hay que liberarla antes (anulando la liquidacion).
      const { settlementId } = (
        await issueSettlementsForPayment(migrator, {
          tenantId: a.tenantId,
          paymentId: posted.paymentId,
          userId: a.userId,
        })
      )[0]!;
      expect(
        await scalar<string>(
          `SELECT "settlementId" AS v FROM "PaymentOwnerShare" WHERE "id" = $1`,
          [id],
        ),
      ).toBe(settlementId);
      await commitAs(a.tenantId, async (client) => {
        await client.query(
          `UPDATE "OwnerSettlement" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
          [settlementId],
        );
        await client.query(
          `UPDATE "PaymentOwnerShare" SET "settlementId" = NULL, "updatedAt" = now() WHERE "id" = $1`,
          [id],
        );
      });
      await update(`"voidedAt" = now(), "updatedAt" = now()`);
      await expectFails(update(`"voidedAt" = NULL`), "23514", "PaymentOwnerShare_voidedAt_check");
      await expectFails(
        update(`"voidedAt" = now() + interval '1 day'`),
        "23514",
        "PaymentOwnerShare_voidedAt_check",
      );
    });

    it("app no borra partes (42501)", async () => {
      await expectFails(
        inContext(app, { tenantId: a.tenantId }, (client) =>
          client.query(`DELETE FROM "PaymentOwnerShare"`),
        ),
        "42501",
      );
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("Receipt · número sin saltos y anulación (L17-23, L22-05)", () => {
    it("el número sale de la secuencia y avanza de a uno: 1, 2, 3 (con otro tenant en paralelo)", async () => {
      const numbers: number[] = [];
      for (let i = 0; i < 3; i += 1)
        numbers.push((await postPayment(c, { receipt: true })).number!);
      await postPayment(b, { receipt: true });
      expect(numbers).toEqual([1, 2, 3]);
      expect(
        await scalar<string>(
          `SELECT string_agg("number"::text, ',' ORDER BY "number") AS v FROM "Receipt" WHERE "tenantId" = $1`,
          [c.tenantId],
        ),
      ).toBe("1,2,3");
    });

    it("un número que la secuencia no entregó no se confirma (Receipt_sequence_check)", async () => {
      const installment = await issuedInstallment(c, c.contractId);
      const paymentId = randomUUID();
      const txId = await ledgerTx(c, "lease_payment", "lease_payment", paymentId);
      await expectFails(
        commitAs(c.tenantId, async (client) => {
          await insertRow(client, "LeasePayment", paymentValues(c, paymentId, txId));
          await insertRow(client, "PaymentAllocation", {
            tenantId: c.tenantId,
            paymentId,
            installmentId: installment.id,
            installmentLineId: installment.lineIds[0],
            kind: "line",
            amount: 100_000,
          });
          await insertRow(client, "Receipt", {
            tenantId: c.tenantId,
            paymentId,
            pointOfSale: 1,
            number: 4,
            issuedOn: "2040-01-15",
          });
        }),
        "23514",
        "Receipt_sequence_check",
      );
    });

    it("un salto (secuencia avanzada, antecesor ausente) no se confirma (Receipt_gapless_check)", async () => {
      const installment = await issuedInstallment(c, c.contractId);
      const paymentId = randomUUID();
      const txId = await ledgerTx(c, "lease_payment", "lease_payment", paymentId);
      await expectFails(
        commitAs(c.tenantId, async (client) => {
          await insertRow(client, "LeasePayment", paymentValues(c, paymentId, txId));
          await insertRow(client, "PaymentAllocation", {
            tenantId: c.tenantId,
            paymentId,
            installmentId: installment.id,
            installmentLineId: installment.lineIds[0],
            kind: "line",
            amount: 100_000,
          });
          // La secuencia entrega el 4 y el 5; el recibo usa el 5: falta el 4.
          await nextReceiptNumber(client, c);
          const skipped = await nextReceiptNumber(client, c);
          await insertRow(client, "Receipt", {
            tenantId: c.tenantId,
            paymentId,
            pointOfSale: 1,
            number: skipped,
            issuedOn: "2040-01-15",
          });
        }),
        "23514",
        "Receipt_gapless_check",
      );
    });

    it("una transacción que falla no deja un hueco: la secuencia y el recibo se deshacen juntos", async () => {
      const before = await scalar<number>(
        `SELECT "lastValue" AS v FROM "ManagementSequence" WHERE "tenantId" = $1 AND "name" = 'receipt'`,
        [c.tenantId],
      );
      const next = (await postPayment(c, { receipt: true })).number;
      expect(next).toBe(before + 1);
    });

    it("el número es único por tenant y punto de venta, y un cobro tiene un solo recibo", async () => {
      const first = await postPayment(c, { receipt: true });
      const second = await postPayment(c);
      await expectFails(
        commitAs(c.tenantId, (client) =>
          insertRow(client, "Receipt", {
            tenantId: c.tenantId,
            paymentId: second.paymentId,
            pointOfSale: 1,
            number: first.number,
            issuedOn: "2040-01-15",
          }),
        ),
        "23505",
        "Receipt_tenant_pointOfSale_number_key",
      );
      await expectFails(
        commitAs(c.tenantId, async (client) => {
          const number = await nextReceiptNumber(client, c);
          await insertRow(client, "Receipt", {
            tenantId: c.tenantId,
            paymentId: first.paymentId,
            pointOfSale: 1,
            number,
            issuedOn: "2040-01-15",
          });
        }),
        "23505",
        "Receipt_paymentId_key",
      );
    });

    it("CHECK: punto de venta de 1 a 9999 y número de 1 al tope de la secuencia", async () => {
      const posted = await postPayment(c);
      for (const [extra, constraint] of [
        [{ pointOfSale: 0 }, "Receipt_pointOfSale_check"],
        [{ pointOfSale: 10_000 }, "Receipt_pointOfSale_check"],
        [{ number: 0 }, "Receipt_number_check"],
      ] as const) {
        await expectFails(
          commitMigrator((client) =>
            insertRow(client, "Receipt", {
              tenantId: c.tenantId,
              paymentId: posted.paymentId,
              pointOfSale: 1,
              number: 1,
              issuedOn: "2040-01-15",
              ...extra,
            }),
          ),
          "23514",
          constraint,
        );
      }
    });

    it("un recibo emitido solo cambia voidedAt y documentId, cada uno una vez", async () => {
      const posted = await postPayment(c, { receipt: true });
      const update = (set: string, params: unknown[] = []) =>
        commitAs(c.tenantId, (client) =>
          client.query(`UPDATE "Receipt" SET ${set} WHERE "id" = $1`, [
            posted.receiptId,
            ...params,
          ]),
        );
      await expectFails(update(`"number" = 999`), "23514", "Receipt_immutable_columns_check");
      await expectFails(update(`"pointOfSale" = 2`), "23514", "Receipt_immutable_columns_check");
      await expectFails(
        update(`"issuedOn" = '2041-01-01'`),
        "23514",
        "Receipt_immutable_columns_check",
      );
      await expectFails(
        update(`"documentId" = $2`, [c.otherDocumentId]),
        "23514",
        "Receipt_document_kind_check",
      );
      await update(`"documentId" = $2, "updatedAt" = now()`, [c.receiptDocumentId]);
      await expectFails(update(`"documentId" = NULL`), "23514", "Receipt_documentId_check");
      await expectFails(
        update(`"documentId" = $2`, [c.otherDocumentId]),
        "23514",
        "Receipt_documentId_check",
      );
    });

    it("el recibo está anulado si y solo si el cobro está revertido", async () => {
      // Revertir el cobro sin anular su recibo.
      const only = await postPayment(c, { receipt: true });
      await expectFails(reversePayment(c, only), "23514", "Receipt_void_check");
      // Anular el recibo con el cobro todavía posted.
      const voidOnly = await postPayment(c, { receipt: true });
      await expectFails(
        commitAs(c.tenantId, (client) =>
          client.query(`UPDATE "Receipt" SET "voidedAt" = now() WHERE "id" = $1`, [
            voidOnly.receiptId,
          ]),
        ),
        "23514",
        "Receipt_void_check",
      );
      // Las dos cosas juntas, en la misma transacción (L22-05): se confirma, y el número no se reutiliza.
      const both = await postPayment(c, { receipt: true });
      await reversePayment(c, both, { voidReceipt: true });
      const row = (
        await migrator.query<{ number: number; voidedAt: Date | null }>(
          `SELECT "number", "voidedAt" FROM "Receipt" WHERE "id" = $1`,
          [both.receiptId],
        )
      ).rows[0]!;
      expect(row.number).toBe(both.number);
      expect(row.voidedAt).not.toBeNull();
      const after = await postPayment(c, { receipt: true });
      expect(after.number).toBe(both.number! + 1);
      // Un recibo anulado no se modifica.
      await expectFails(
        commitAs(c.tenantId, (client) =>
          client.query(`UPDATE "Receipt" SET "voidedAt" = NULL WHERE "id" = $1`, [both.receiptId]),
        ),
        "23514",
        "Receipt_voidedAt_check",
      );
    });

    it("un recibo no se borra ni se trunca nunca: ni app (42501) ni migrator (23001)", async () => {
      await expectFails(
        inContext(app, { tenantId: c.tenantId }, (client) => client.query(`DELETE FROM "Receipt"`)),
        "42501",
      );
      await expectFails(
        inContext(app, { tenantId: c.tenantId }, (client) => client.query(`TRUNCATE "Receipt"`)),
        "42501",
      );
      await expectFails(migrator.query(`DELETE FROM "Receipt"`), "23001", "Receipt_append_only");
      await expectFails(migrator.query(`TRUNCATE "Receipt"`), "23001", "Receipt_append_only");
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("modelos y guard del ORM", () => {
    it("los cuatro modelos exigen tenantId en cada consulta (TenantGuardError)", async () => {
      const models = [
        LeasePaymentModel,
        PaymentAllocationModel,
        PaymentOwnerShareModel,
        ReceiptModel,
      ] as unknown as readonly ModelStatic<Model>[];
      for (const model of models) {
        await expect(
          withTenantContext(appSequelize, a.tenantId, () =>
            model.findAll({ where: { id: randomUUID() } }),
          ),
          model.name,
        ).rejects.toBeInstanceOf(TenantGuardError);
      }
    });

    it("LeasePayment lee los montos como bigint y los datos de A no aparecen en B", async () => {
      const found = await withTenantContext(appSequelize, a.tenantId, () =>
        LeasePaymentModel.findOne({ where: { tenantId: a.tenantId, status: "posted" } }),
      );
      expect(found?.amount).toBe(100_000n);
      expect(found?.principalAmount).toBe(100_000n);
      expect(found?.lateFeeAmount).toBe(0n);
      expect(found?.status).toBe("posted");
      const crossed = await withTenantContext(appSequelize, b.tenantId, () =>
        LeasePaymentModel.findAll({ where: { tenantId: b.tenantId, id: found!.id } }),
      );
      expect(crossed).toHaveLength(0);
    });

    it("PaymentOwnerShare y Receipt se leen con sus tipos; PaymentAllocation no admite update por el ORM (privilegios)", async () => {
      const share = await withTenantContext(appSequelize, a.tenantId, () =>
        PaymentOwnerShareModel.findOne({ where: { tenantId: a.tenantId } }),
      );
      expect(share?.grossAmount).toBe(100_000n);
      expect(share?.feeAmount).toBe(6_000n);
      expect(share?.settlementId).toBeNull();
      const receipt = await withTenantContext(appSequelize, a.tenantId, () =>
        ReceiptModel.findOne({ where: { tenantId: a.tenantId } }),
      );
      expect(receipt?.pointOfSale).toBe(1);
      expect(receipt?.number).toBe(1);
      const allocation = await withTenantContext(appSequelize, a.tenantId, () =>
        PaymentAllocationModel.findOne({ where: { tenantId: a.tenantId } }),
      );
      expect(allocation?.amount).toBe(100_000n);
      await expect(
        withTenantContext(appSequelize, a.tenantId, () =>
          PaymentAllocationModel.update(
            { amount: 1n },
            { where: { tenantId: a.tenantId, id: allocation!.id } },
          ),
        ),
      ).rejects.toThrow();
    });
  });

  // ---------------------------------------------------------------------------------------------------------------------------
  describe("down / up", () => {
    it("down quita las cuatro tablas, las funciones y la unicidad agregada a InstallmentLine aun con datos; up los restaura (063, 064 y 065 intactas)", async () => {
      const api = createMigrator(sequelize);
      const toRevert = revertedDownTo(NAME);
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
          `SELECT count(*)::int AS v FROM pg_constraint WHERE conname = 'InstallmentLine_installment_id_tenantId_key'`,
        ),
      ).toBe(0);
      // Las funciones append-only de la 063 las sigue usando el libro.
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_proc WHERE proname IN ('ledger_append_only_row_guard','ledger_append_only_truncate_guard')`,
        ),
      ).toBe(2);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = 'Installment' AND relkind = 'r'`,
        ),
      ).toBe(1);
      expect(await scalar<number>(`SELECT count(*)::int AS v FROM pg_proc WHERE prosecdef`)).toBe(
        5,
      );

      const applied = await api.up();
      expect(applied.map((m) => m.name)).toEqual(migrationsFrom(NAME));
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1) AND relkind = 'r'`,
          [[...TENANT_TABLES]],
        ),
      ).toBe(TENANT_TABLES.length);
      // Restaurada, la protección sigue activa: append-only, diferidos y RLS forzado.
      await expectFails(
        migrator.query(`TRUNCATE "PaymentAllocation"`),
        "23001",
        "PaymentAllocation_append_only",
      );
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_trigger
            WHERE tgname IN ('LeasePayment_complete','PaymentAllocation_complete','Receipt_complete')
              AND tgdeferrable AND tginitdeferred AND tgenabled = 'A'`,
        ),
      ).toBe(3);
      expect(
        await scalar<number>(
          `SELECT count(*)::int AS v FROM pg_class WHERE relname = ANY($1) AND relrowsecurity AND relforcerowsecurity`,
          [[...TENANT_TABLES]],
        ),
      ).toBe(TENANT_TABLES.length);
    });
  });
});
