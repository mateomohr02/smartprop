import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createErrorLogService } from "../../src/shared/errorlog/index.js";
import { InMemoryAdvisoryLocker } from "../../src/worker/advisory-lock.js";
import { runCron } from "../../src/worker/cron.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import {
  enableManagement,
  seedActiveContract,
  seedAdjustment,
  type TenantKey,
} from "./installments-fixtures.js";
import { seedAgencyExpenseId } from "./management-expenses-fixtures.js";

/**
 * Job `installments-generate` (GM3-04, L15, D47, D48 O-31 a O-37). Postgres real con RLS, dos tenants (A y B) y el reloj de la
 * prueba (`FakeClock`). Cubre L15-01..16, FUN-16, la idempotencia en paralelo, el corte de dia en dos zonas horarias, el aislamiento
 * basico (SEC-09/SEC-12 se repiten en `test/isolation`) y el asiento A al centavo de CO-01 y CO-02.
 */

interface InstallmentRow {
  periodMonth: string;
  dueDate: string;
  status: string;
  reviewReason: string | null;
  total: string;
  paid: string;
  interestFromDate: string | null;
  issueTransactionId: string | null;
  id: string;
}

describe("job installments-generate (GM3-04)", () => {
  let h: AuthHarness;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    // La siembra comun deja un contrato activo por tenant: se cierran para que cada prueba parta solo con los suyos.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
  });

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const at = (iso: string) => h.clock.set(iso);
  const run = (options: { tenantIds?: readonly string[] } = {}) =>
    generateInstallments({ sequelize: h.sequelize }, h.clock, options);

  const installments = (contractId: string) =>
    rows<InstallmentRow>(
      `SELECT "id", to_char("periodMonth",'YYYY-MM-DD') AS "periodMonth", to_char("dueDate",'YYYY-MM-DD') AS "dueDate",
              "status", "reviewReason", "totalAmount"::text AS "total", "paidAmount"::text AS "paid",
              to_char("interestFromDate",'YYYY-MM-DD') AS "interestFromDate", "issueTransactionId"
         FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth", "createdAt"`,
      [contractId],
    );
  const lines = (installmentId: string) =>
    rows<{
      position: number;
      kind: string;
      description: string;
      amount: string | null;
      templateId: string | null;
      reimbursesExpenseId: string | null;
    }>(
      `SELECT "position","kind","description","amount"::text AS "amount","templateId","reimbursesExpenseId"
         FROM "InstallmentLine" WHERE "installmentId" = $1 ORDER BY "position"`,
      [installmentId],
    );
  const entries = (transactionId: string) =>
    rows<{ code: string; direction: string; amount: string; personId: string | null }>(
      `SELECT a."code", e."direction", e."amount"::text AS "amount", a."personId"
         FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
        WHERE e."transactionId" = $1 ORDER BY e."lineNo"`,
      [transactionId],
    );
  const issueTransactions = (installmentId: string) =>
    rows<{ id: string; idempotencyKey: string; occurredOn: string; createdBy: string | null }>(
      `SELECT "id","idempotencyKey",to_char("occurredOn",'YYYY-MM-DD') AS "occurredOn","createdBy"
         FROM "LedgerTransaction" WHERE "sourceType" = 'installment' AND "sourceId" = $1`,
      [installmentId],
    );
  const ledgerCount = async (tenant: TenantKey) =>
    Number(
      (
        await rows<{ n: string }>(
          `SELECT count(*)::text AS n FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "kind" = 'installment_issue'`,
          [h.seed[tenant].id],
        )
      )[0]!.n,
    );
  const periods = (list: InstallmentRow[]) => list.map((i) => i.periodMonth);
  /** `Tenant` solo lo modifica el superadmin (trigger `tenant_protect_columns`): como el backoffice, con `app.role`. */
  const updateTenant = async (tenant: TenantKey, set: string, params: unknown[] = []) => {
    await h.migrator.query("BEGIN");
    try {
      await h.migrator.query(`SELECT set_config('app.role', 'superadmin', true)`);
      await h.migrator.query(`UPDATE "Tenant" SET ${set} WHERE "id" = $1`, [
        h.seed[tenant].id,
        ...params,
      ]);
      await h.migrator.query("COMMIT");
    } catch (error) {
      await h.migrator.query("ROLLBACK");
      throw error;
    }
  };

  // =====================================================================================================================
  describe("emision (L15-03, L15-04, L15-14, L15-15)", () => {
    it("L15-03 · cuota con lineas fijas: issued + asiento A repartido por linea + AuditLog sin datos personales", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 40_000_000,
        first: "2026-01-01",
        shares: [6_000, 4_000],
        templates: [
          {
            kind: "charge",
            description: "Cargo administrativo",
            amount: 1_500_000,
            fromPeriod: "2026-01-01",
          },
        ],
      });
      at("2026-01-01T12:00:00Z");
      const summary = await run();
      expect(summary).toMatchObject({ tenants: 2, issued: 1, contractErrors: 0, tenantErrors: 0 });

      const [installment, ...rest] = await installments(contract.id);
      expect(rest).toEqual([]);
      expect(installment).toMatchObject({
        periodMonth: "2026-01-01",
        dueDate: "2026-01-10",
        status: "issued",
        reviewReason: null,
        total: "41500000",
        paid: "0",
        interestFromDate: "2026-01-10",
      });
      expect((await lines(installment!.id)).map((l) => [l.position, l.kind, l.amount])).toEqual([
        [1, "rent", "40000000"],
        [2, "charge", "1500000"],
      ]);

      const [tx, ...others] = await issueTransactions(installment!.id);
      expect(others).toEqual([]);
      expect(tx).toMatchObject({
        idempotencyKey: `installment:${installment!.id}:issue`,
        occurredOn: "2026-01-01",
        createdBy: null,
      });
      expect(installment!.issueTransactionId).toBe(tx!.id);
      const posted = await entries(tx!.id);
      const debit = posted.filter((e) => e.direction === "debit");
      expect(debit).toEqual([
        { code: "1.4", direction: "debit", amount: "41500000", personId: null },
      ]);
      // Por linea: 40.000.000 → 24.000.000 / 16.000.000 y 1.500.000 → 900.000 / 600.000.
      const credits = new Map(
        posted.filter((e) => e.direction === "credit").map((e) => [e.personId, e.amount]),
      );
      expect(credits.get(contract.ownerIds[0]!)).toBe("24900000");
      expect(credits.get(contract.ownerIds[1]!)).toBe("16600000");
      expect(credits.size).toBe(2);

      const audit = await rows<{
        action: string;
        userId: string | null;
        after: Record<string, unknown>;
      }>(`SELECT "action","userId","after" FROM "AuditLog" WHERE "entityId" = $1`, [
        installment!.id,
      ]);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ action: "management.installment.issued", userId: null });
      expect(JSON.stringify(audit[0]!.after)).not.toMatch(/Calle|Persona|@/);
    });

    it("L15-04 · dos corridas, y dos replicas en paralelo: una sola cuota y un solo asiento", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 10_000_000,
        first: "2026-01-01",
      });
      at("2026-01-01T12:00:00Z");
      const [x, y] = await Promise.all([run(), run()]);
      expect(x.issued + y.issued).toBe(1);
      const after = await installments(contract.id);
      expect(after).toHaveLength(1);
      expect(await issueTransactions(after[0]!.id)).toHaveLength(1);

      const again = await run();
      expect(again.issued).toBe(0);
      expect(await installments(contract.id)).toHaveLength(1);
      expect(await ledgerCount("a")).toBe(1);
      expect(
        await rows(
          `SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.installment.issued'`,
          [after[0]!.id],
        ),
      ).toHaveLength(1);
    });

    it("L15-04 · varias replicas a la vez sobre un contrato atrasado: cada periodo una sola vez", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 10_000_000,
        first: "2026-01-01",
      });
      at("2026-04-01T12:00:00Z");
      await Promise.all([run(), run(), run()]);
      const list = await installments(contract.id);
      expect(periods(list)).toEqual(["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"]);
      expect(await ledgerCount("a")).toBe(4);
    });

    it("L15-14 · un descuento es una linea negativa que reduce el alquiler", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 100_000,
        first: "2026-01-01",
        templates: [
          {
            kind: "discount",
            description: "Bonificación",
            amount: 20_000,
            fromPeriod: "2026-01-01",
          },
        ],
      });
      at("2026-01-01T12:00:00Z");
      await run();
      const [installment] = await installments(contract.id);
      expect(installment).toMatchObject({ status: "issued", total: "80000" });
      expect((await lines(installment!.id)).map((l) => [l.kind, l.amount])).toEqual([
        ["rent", "100000"],
        ["discount", "-20000"],
      ]);
      const posted = await entries((await issueTransactions(installment!.id))[0]!.id);
      expect(posted).toEqual([
        { code: "1.4", direction: "debit", amount: "80000", personId: null },
        { code: "2.2", direction: "credit", amount: "80000", personId: contract.ownerIds[0] },
      ]);
    });

    it("D48 O-37 · el total negativo deja la cuota en borrador `negative_total`, sin asiento", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 100_000,
        first: "2026-01-01",
        templates: [
          {
            kind: "discount",
            description: "Bonificación",
            amount: 150_000,
            fromPeriod: "2026-01-01",
          },
        ],
      });
      at("2026-01-01T12:00:00Z");
      const summary = await run();
      expect(summary.drafts.negative_total).toBe(1);
      expect(summary.issued).toBe(0);
      const [installment] = await installments(contract.id);
      expect(installment).toMatchObject({
        status: "draft",
        reviewReason: "negative_total",
        total: "-50000",
        issueTransactionId: null,
      });
      expect(await issueTransactions(installment!.id)).toEqual([]);
      expect(await ledgerCount("a")).toBe(0);
      // Idempotente: otra corrida no la vuelve a crear ni la emite.
      await run();
      expect(await installments(contract.id)).toHaveLength(1);
    });

    it("L15-15 · un gasto a cargo del inquilino pendiente de reintegro es una linea `charge` con `reimbursesExpenseId` en su periodo", async () => {
      // Desde la 067 el gasto debe existir (FK compuesta): se siembra uno real.
      const expenseId = await seedAgencyExpenseId(h, "a");
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 1_000_000,
        first: "2026-02-01",
        templates: [
          {
            kind: "charge",
            description: "Reintegro de gasto",
            amount: 250_000,
            fromPeriod: "2026-03-01",
            toPeriod: "2026-03-01",
            reimbursesExpenseId: expenseId,
          },
        ],
      });
      at("2026-03-02T12:00:00Z");
      await run();
      const [feb, mar] = await installments(contract.id);
      expect((await lines(feb!.id)).map((l) => l.kind)).toEqual(["rent"]);
      const marLines = await lines(mar!.id);
      expect(marLines.map((l) => [l.kind, l.amount, l.reimbursesExpenseId])).toEqual([
        ["rent", "1000000", null],
        ["charge", "250000", expenseId],
      ]);
      expect(marLines[1]!.templateId).not.toBeNull();
      expect(mar).toMatchObject({ status: "issued", total: "1250000" });
    });
  });

  // =====================================================================================================================
  describe("borradores (L15-06, L15-07)", () => {
    it("L15-06 · una linea variable sin monto deja la cuota en borrador `variable_amount`, sin asiento", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 5_000_000,
        first: "2026-01-01",
        templates: [
          { kind: "expenses", description: "Expensas", amount: null, fromPeriod: "2026-01-01" },
        ],
      });
      at("2026-01-01T12:00:00Z");
      const summary = await run();
      expect(summary.drafts.variable_amount).toBe(1);
      const [installment] = await installments(contract.id);
      expect(installment).toMatchObject({
        status: "draft",
        reviewReason: "variable_amount",
        total: "5000000",
        interestFromDate: null,
      });
      expect((await lines(installment!.id)).map((l) => [l.kind, l.amount])).toEqual([
        ["rent", "5000000"],
        ["expenses", null],
      ]);
      expect(await issueTransactions(installment!.id)).toEqual([]);
      expect(await ledgerCount("a")).toBe(0);
      const audit = await rows<{ action: string }>(
        `SELECT "action" FROM "AuditLog" WHERE "entityId" = $1`,
        [installment!.id],
      );
      expect(audit.map((a) => a.action)).toEqual(["management.installment.draft_created"]);
    });

    it("L15-07 · primer y ultimo periodo incompletos: borrador `partial_period`, sin prorrateo; los demas se emiten", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-03-15",
        endDate: "2026-12-20",
        baseRent: 3_000_000,
        first: "2026-03-01",
      });
      at("2026-12-02T12:00:00Z");
      const summary = await run();
      expect(summary.drafts.partial_period).toBe(2);
      expect(summary.issued).toBe(8);
      const list = await installments(contract.id);
      expect(periods(list)).toEqual([
        "2026-03-01",
        "2026-04-01",
        "2026-05-01",
        "2026-06-01",
        "2026-07-01",
        "2026-08-01",
        "2026-09-01",
        "2026-10-01",
        "2026-11-01",
        "2026-12-01",
      ]);
      const [first, , , , , , , , , last] = list;
      for (const partial of [first!, last!]) {
        expect(partial).toMatchObject({ status: "draft", reviewReason: "partial_period" });
        // Sin prorrateo automatico: el alquiler queda sin monto para que lo cargue el operador.
        expect((await lines(partial.id))[0]).toMatchObject({ kind: "rent", amount: null });
      }
      expect(list.filter((i) => i.status === "issued")).toHaveLength(8);
      expect(await ledgerCount("a")).toBe(8);
    });
  });

  // =====================================================================================================================
  describe("catch-up, vencimiento y fin de contrato (L15-10, L15-11, L15-12)", () => {
    it("L15-10 · caida de meses: genera los periodos faltantes en orden, 12 por corrida", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2025-01-01",
        endDate: "2027-12-31",
        baseRent: 1_000_000,
        first: "2025-01-01",
      });
      at("2026-11-11T12:00:00Z"); // 2025-01 .. 2026-11 = 23 periodos
      const first = await run();
      expect(first.issued).toBe(12);
      expect(periods(await installments(contract.id))).toEqual(
        Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, "0")}-01`),
      );
      const second = await run();
      expect(second.issued).toBe(11);
      const all = await installments(contract.id);
      expect(all).toHaveLength(23);
      expect(all[22]!.periodMonth).toBe("2026-11-01");
      expect(all.every((i) => i.status === "issued")).toBe(true);
      expect((await run()).issued).toBe(0);
      expect(await ledgerCount("a")).toBe(23);
    });

    it("L15-11 · febrero de 28 dias con dueDay 28: vence el 28, sin desbordar", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-02-01",
        endDate: "2027-01-31",
        baseRent: 1_000_000,
        first: "2026-02-01",
        dueDay: 28,
      });
      at("2026-02-01T12:00:00Z");
      await run();
      expect((await installments(contract.id))[0]).toMatchObject({
        periodMonth: "2026-02-01",
        dueDate: "2026-02-28",
      });
    });

    it("L15-12 · el contrato que llego a su fin con todas las cuotas generadas pasa a `ended`; las deudas siguen", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2026-06-30",
        baseRent: 1_000_000,
        first: "2026-01-01",
      });
      const status = async () =>
        (
          await rows<{ status: string }>(`SELECT "status" FROM "LeaseContract" WHERE "id" = $1`, [
            contract.id,
          ])
        )[0]!.status;
      at("2026-06-30T12:00:00Z");
      await run();
      expect(await status()).toBe("active"); // el plazo corre hasta el 30 inclusive
      at("2026-07-01T12:00:00Z");
      const summary = await run();
      expect(summary.ended).toBe(1);
      expect(await status()).toBe("ended");
      const list = await installments(contract.id);
      expect(list).toHaveLength(6);
      expect(list.every((i) => i.status === "issued")).toBe(true);
      const audit = await rows(
        `SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.lease.ended'`,
        [contract.id],
      );
      expect(audit).toHaveLength(1);
      // Ya `ended`: otra corrida no lo toca.
      expect((await run()).ended).toBe(0);
    });

    it("el contrato vencido con periodos sin generar sigue activo hasta ponerse al dia (no se cierra con cuotas pendientes)", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2024-01-01",
        endDate: "2026-06-30",
        baseRent: 1_000_000,
        first: "2024-01-01",
      });
      at("2026-07-01T12:00:00Z"); // 30 periodos: tres corridas
      const first = await run();
      expect(first).toMatchObject({ issued: 12, ended: 0 });
      expect((await run()).issued).toBe(12);
      const third = await run();
      expect(third).toMatchObject({ issued: 6, ended: 1 });
      expect(await installments(contract.id)).toHaveLength(30);
    });
  });

  // =====================================================================================================================
  describe("corte de dia en la zona horaria del tenant (L15-05, FUN-16)", () => {
    it("Cordoba: la cuota de febrero no sale a las 23:59 del 31 de enero local; sale a las 00:00", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 1_000_000,
        first: "2026-01-01",
      });
      at("2026-02-01T02:59:00Z"); // 31-ene 23:59 en Cordoba (UTC-3), ya es febrero en UTC
      await run();
      expect(periods(await installments(contract.id))).toEqual(["2026-01-01"]);
      at("2026-02-01T03:00:00Z"); // 1-feb 00:00 local
      await run();
      expect(periods(await installments(contract.id))).toEqual(["2026-01-01", "2026-02-01"]);
    });

    it("dos zonas horarias: el mismo instante UTC emite en un tenant y todavia no en el otro", async () => {
      await updateTenant("b", `"timezone" = 'Asia/Tokyo'`);
      const common = {
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 1_000_000,
        first: "2026-02-01",
      } as const;
      const a = await seedActiveContract(h, { tenant: "a", ...common });
      const b = await seedActiveContract(h, { tenant: "b", ...common });
      at("2026-01-31T15:00:00Z"); // 1-feb 00:00 en Tokio (UTC+9); 31-ene 12:00 en Cordoba
      await run();
      expect(periods(await installments(a.id))).toEqual([]);
      expect(periods(await installments(b.id))).toEqual(["2026-02-01"]);
      at("2026-02-01T03:00:00Z"); // 1-feb 00:00 en Cordoba
      await run();
      expect(periods(await installments(a.id))).toEqual(["2026-02-01"]);
      expect(periods(await installments(b.id))).toEqual(["2026-02-01"]);
    });
  });

  // =====================================================================================================================
  describe("ajustes de alquiler (L15-08, L15-09, O-31, O-33, CO-01, CO-02)", () => {
    const ipc = {
      startDate: "2026-01-01",
      endDate: "2027-12-31",
      baseRent: 40_000_000,
      first: "2026-01-01",
      regime: "dnu70_2023",
      indexType: "ipc",
      adjustEveryMonths: 3,
      shares: [10_000],
    } as const;

    it("L15-08 · el periodo con ajuste sin resolver no se genera: ni sin ajuste creado, ni `pending_index`, ni `proposed`", async () => {
      const contract = await seedActiveContract(h, { tenant: "a", ...ipc });
      at("2026-04-01T12:00:00Z");
      // El 1-abr cae en la grilla (ene + 3) y el ajuste todavia no existe: espera a `adjustments-prepare`.
      const first = await run();
      expect(first).toMatchObject({ issued: 3, blocked: 1 });
      expect(periods(await installments(contract.id))).toEqual([
        "2026-01-01",
        "2026-02-01",
        "2026-03-01",
      ]);

      const pending = await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      expect(await run()).toMatchObject({ issued: 0, blocked: 1 });
      await h.migrator.query(`DELETE FROM "RentAdjustment" WHERE "id" = $1`, [pending]);
      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-04-01",
        status: "proposed",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
      });
      expect(await run()).toMatchObject({ issued: 0, blocked: 1 });
      expect(await installments(contract.id)).toHaveLength(3);
      expect(await ledgerCount("a")).toBe(3);
    });

    it("un ajuste sin resolver anterior (N) bloquea tambien los periodos siguientes (D48 O-34)", async () => {
      const contract = await seedActiveContract(h, { tenant: "a", ...ipc });
      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: 40_000_000,
      });
      at("2026-06-01T12:00:00Z");
      await run();
      expect(periods(await installments(contract.id))).toEqual([
        "2026-01-01",
        "2026-02-01",
        "2026-03-01",
      ]);
    });

    it("CO-01 · L15-09: con el ajuste aplicado la cuota de abril sale con 42.447.200 y la de julio con 45.177.600 (asiento A al centavo)", async () => {
      const contract = await seedActiveContract(h, { tenant: "a", ...ipc });
      at("2026-04-01T12:00:00Z");
      await run();
      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-04-01",
        status: "applied",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
      });
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "adjustmentAnchor" = '2026-04-01' WHERE "id" = $1`,
        [contract.id],
      );
      const april = await run();
      expect(april.issued).toBe(1);
      const [jan, feb, mar, apr] = await installments(contract.id);
      for (const fixed of [jan!, feb!, mar!]) expect(fixed.total).toBe("40000000");
      expect(apr).toMatchObject({
        periodMonth: "2026-04-01",
        dueDate: "2026-04-10",
        status: "issued",
        total: "42447200",
      });
      expect(await entries((await issueTransactions(apr!.id))[0]!.id)).toEqual([
        { code: "1.4", direction: "debit", amount: "42447200", personId: null },
        { code: "2.2", direction: "credit", amount: "42447200", personId: contract.ownerIds[0] },
      ]);

      // Julio: ajuste 2 (45.177.600). Encadenado: 40.000.000 × 112,944 / 100 = 45.177.600.
      at("2026-07-01T12:00:00Z");
      const blocked = await run();
      expect(blocked.blocked).toBe(1); // may, jun salen; julio espera su ajuste
      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-07-01",
        status: "applied",
        previousAmount: 42_447_200,
        newAmount: 45_177_600,
      });
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "adjustmentAnchor" = '2026-07-01' WHERE "id" = $1`,
        [contract.id],
      );
      await run();
      const all = await installments(contract.id);
      expect(all.map((i) => [i.periodMonth, i.total])).toEqual([
        ["2026-01-01", "40000000"],
        ["2026-02-01", "40000000"],
        ["2026-03-01", "40000000"],
        ["2026-04-01", "42447200"],
        ["2026-05-01", "42447200"],
        ["2026-06-01", "42447200"],
        ["2026-07-01", "45177600"],
      ]);
      const july = all[6]!;
      expect(await entries((await issueTransactions(july.id))[0]!.id)).toEqual([
        { code: "1.4", direction: "debit", amount: "45177600", personId: null },
        { code: "2.2", direction: "credit", amount: "45177600", personId: contract.ownerIds[0] },
      ]);
    });

    it("CO-02 · ley 27.551 con ICL anual: la cuota de marzo de 2027 sale con 42.553.195 y no hay ajuste en 2028", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-03-01",
        endDate: "2028-02-29",
        baseRent: 35_000_000,
        first: "2027-03-01",
        regime: "law27551",
        indexType: "icl",
        adjustEveryMonths: 12,
        anchor: "2026-03-01",
      });
      at("2027-03-01T12:00:00Z");
      expect(await run()).toMatchObject({ issued: 0, blocked: 1 });
      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2027-03-01",
        status: "applied",
        previousAmount: 35_000_000,
        newAmount: 42_553_195,
      });
      await run();
      const [march] = await installments(contract.id);
      expect(march).toMatchObject({
        periodMonth: "2027-03-01",
        status: "issued",
        total: "42553195",
      });
      expect(await entries((await issueTransactions(march!.id))[0]!.id)).toEqual([
        { code: "1.4", direction: "debit", amount: "42553195", personId: null },
        { code: "2.2", direction: "credit", amount: "42553195", personId: contract.ownerIds[0] },
      ]);

      // Fin del contrato: marzo de 2028 queda fuera del plazo, no hay ajuste ni cuota; el contrato cierra.
      at("2028-03-02T12:00:00Z");
      const rest = await run();
      expect(rest).toMatchObject({ issued: 11, blocked: 0, ended: 1 });
      const all = await installments(contract.id);
      expect(all).toHaveLength(12);
      expect(all[11]!.periodMonth).toBe("2028-02-01");
      expect(all.every((i) => i.total === "42553195" && i.status === "issued")).toBe(true);
    });

    it("GM3-05 · ajuste aplicado con `currentRentAmount` ya actualizado: el atraso genera marzo con el monto previo y abril con el nuevo", async () => {
      const contract = await seedActiveContract(h, { tenant: "a", ...ipc });
      // Como deja el modulo de ajustes al aplicar: alquiler actual, vigencia y ancla ya cambiados aunque el periodo sea futuro.
      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-04-01",
        status: "applied",
        previousAmount: 40_000_000,
        newAmount: 42_447_200,
      });
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "currentRentAmount" = 42447200, "currentRentFrom" = '2026-04-01',
                "adjustmentAnchor" = '2026-04-01' WHERE "id" = $1`,
        [contract.id],
      );
      at("2026-04-02T12:00:00Z");
      await run();
      expect((await installments(contract.id)).map((i) => [i.periodMonth, i.total])).toEqual([
        ["2026-01-01", "40000000"],
        ["2026-02-01", "40000000"],
        ["2026-03-01", "40000000"],
        ["2026-04-01", "42447200"],
      ]);
    });

    it("D48 O-31 · un ajuste omitido o revertido cuenta como resuelto: la cuota sale con el monto previo", async () => {
      const contract = await seedActiveContract(h, { tenant: "a", ...ipc });
      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-04-01",
        status: "skipped",
        previousAmount: 40_000_000,
      });
      at("2026-04-01T12:00:00Z");
      expect(await run()).toMatchObject({ issued: 4, blocked: 0 });
      expect((await installments(contract.id))[3]).toMatchObject({
        periodMonth: "2026-04-01",
        total: "40000000",
      });

      await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: "2026-07-01",
        status: "reverted",
        previousAmount: 40_000_000,
        newAmount: 41_000_000,
      });
      at("2026-07-01T12:00:00Z");
      expect(await run()).toMatchObject({ blocked: 0 });
      // Un ajuste revertido no cambia el alquiler: julio con el monto previo.
      expect((await installments(contract.id)).at(-1)).toMatchObject({
        periodMonth: "2026-07-01",
        total: "40000000",
      });
    });

    it("D48 O-33 · no se genera nada antes del primer periodo con cuota, ni se espera un ajuste anterior a el", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        ...ipc,
        first: "2026-06-01",
        indexType: "icl",
        adjustEveryMonths: 3,
      });
      at("2026-08-15T12:00:00Z");
      const summary = await run();
      // Abril (grilla, anterior al primer periodo) no cuenta; junio sale; julio es de la grilla y espera su ajuste.
      expect(summary).toMatchObject({ issued: 1, blocked: 1 });
      expect(periods(await installments(contract.id))).toEqual(["2026-06-01"]);
    });
  });

  // =====================================================================================================================
  describe("contrato rescindido (L15-16)", () => {
    it("no se generan cuotas desde el mes siguiente a la rescision; el borrador posterior se descarta sin asiento", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 2_000_000,
        first: "2026-01-01",
        status: "terminated",
        terminatedOn: "2026-03-15",
      });
      // Un borrador de abril (periodo posterior a la rescision) que alguien dejo.
      const stale = (
        await rows<{ id: string }>(
          `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status","totalAmount")
           VALUES ($1,$2,'2026-04-01','2026-04-10','draft',0) RETURNING "id"`,
          [h.seed.a.id, contract.id],
        )
      )[0]!.id;
      at("2026-07-01T12:00:00Z");
      const summary = await run();
      expect(summary).toMatchObject({ issued: 2, discarded: 1 });
      expect(summary.drafts.partial_period).toBe(1);
      const list = await installments(contract.id);
      expect(list.map((i) => [i.periodMonth, i.status, i.reviewReason])).toEqual([
        ["2026-01-01", "issued", null],
        ["2026-02-01", "issued", null],
        ["2026-03-01", "draft", "partial_period"], // la rescision cae a mitad de mes: sin prorrateo automatico
        ["2026-04-01", "void", null],
      ]);
      expect(list[3]!.id).toBe(stale);
      expect(await issueTransactions(stale)).toEqual([]);
      // Una segunda corrida no cambia nada.
      expect(await run()).toMatchObject({ issued: 0, discarded: 0 });
      expect(await installments(contract.id)).toHaveLength(4);
    });
  });

  // =====================================================================================================================
  describe("tenants, aislamiento y fallas (L15-01, L15-02, L15-13)", () => {
    it("L15-02 · sin la feature, o suspendido, cancelado o purgado, el tenant se omite; B (con la feature) no se mezcla con A", async () => {
      const common = {
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 1_000_000,
        first: "2026-01-01",
      } as const;
      const a = await seedActiveContract(h, { tenant: "a", ...common });
      const b = await seedActiveContract(h, { tenant: "b", ...common });
      at("2026-01-02T12:00:00Z");

      await h.migrator.query(
        `DELETE FROM "TenantFeature" WHERE "featureKey" = 'management' AND "tenantId" = $1`,
        [h.seed.a.id],
      );
      expect(await run()).toMatchObject({ tenants: 1, issued: 1 });
      expect(await installments(a.id)).toEqual([]);
      expect(await installments(b.id)).toHaveLength(1);

      await enableManagement(h, "a");
      for (const status of ["blocked", "site_suspended", "canceled", "purged"]) {
        await updateTenant("a", `"status" = $2`, [status]);
        expect(await run()).toMatchObject({ tenants: 1, issued: 0 });
        expect(await installments(a.id)).toEqual([]);
      }

      // `past_due` sigue generando (el pago vencido todavia no corta el servicio).
      await updateTenant("a", `"status" = 'past_due'`);
      expect(await run()).toMatchObject({ tenants: 2, issued: 1 });
      expect(await installments(a.id)).toHaveLength(1);
    });

    it("SEC-09/12 basico · la corrida de A no cambia nada de B y cada tenant solo ve sus cuotas y sus asientos", async () => {
      const common = {
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 1_000_000,
        first: "2026-01-01",
      } as const;
      const a = await seedActiveContract(h, { tenant: "a", ...common });
      const b = await seedActiveContract(h, { tenant: "b", ...common });
      at("2026-02-01T12:00:00Z");
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      await run({ tenantIds: [h.seed.a.id] });
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      expect(periods(await installments(a.id))).toEqual(["2026-01-01", "2026-02-01"]);
      expect(await installments(b.id)).toEqual([]);
      // Cada tenant solo ve sus propias cuotas y sus propios asientos.
      await run();
      for (const [tenant, contract] of [
        ["a", a],
        ["b", b],
      ] as const) {
        const foreign = await rows(
          `SELECT 1 FROM "Installment" i JOIN "LeaseContract" c ON c."id" = i."contractId" WHERE i."tenantId" = $1 AND c."tenantId" <> $1`,
          [h.seed[tenant].id],
        );
        expect(foreign).toEqual([]);
        expect(await installments(contract.id)).toHaveLength(2);
        expect(await ledgerCount(tenant)).toBe(2);
      }
    });

    it("L15-13 · un contrato que falla se registra en ErrorLog (solo IDs) y no frena a los demas; se reintenta", async () => {
      const errorLog = createErrorLogService({ sequelize: h.sequelize, clock: h.clock });
      const common = {
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        first: "2026-01-01",
      } as const;
      // El alquiler no pasa el tope de volumen del libro (la mitad del maximo): el asiento A se rechaza.
      const bad = await seedActiveContract(h, {
        tenant: "a",
        ...common,
        baseRent: 5_000_000_000_000_000,
        lesseeName: "Inquilina Reservada",
      });
      const good = await seedActiveContract(h, { tenant: "a", ...common, baseRent: 1_000_000 });
      const other = await seedActiveContract(h, { tenant: "b", ...common, baseRent: 1_000_000 });
      at("2026-01-02T12:00:00Z");
      const summary = await generateInstallments({ sequelize: h.sequelize, errorLog }, h.clock);
      expect(summary).toMatchObject({ contractErrors: 1, tenantErrors: 0, issued: 2 });
      expect(await installments(bad.id)).toEqual([]); // la transaccion de la cuota se deshizo entera
      expect(await installments(good.id)).toHaveLength(1);
      expect(await installments(other.id)).toHaveLength(1);
      const logs = await rows<{ message: string; tenantId: string | null; errorType: string }>(
        `SELECT "message","tenantId","errorType" FROM "ErrorLog" WHERE "errorType" = 'InstallmentGenerationFailed'`,
      );
      expect(logs).toHaveLength(1);
      expect(logs[0]!.tenantId).toBe(h.seed.a.id);
      expect(logs[0]!.message).not.toMatch(/Inquilina|Reservada|5000000/);

      // Se reintenta en la proxima corrida: arreglado el dato, la cuota sale.
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "baseRentAmount" = 2000000, "currentRentAmount" = 2000000 WHERE "id" = $1`,
        [bad.id],
      );
      expect((await run()).issued).toBe(1);
      expect((await installments(bad.id))[0]).toMatchObject({ status: "issued", total: "2000000" });
    });

    it("L15-01 · otra replica con el candado `cron:installments-generate`: omite sin error y sin tocar nada", async () => {
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRent: 1_000_000,
        first: "2026-01-01",
      });
      at("2026-01-02T12:00:00Z");
      const held = new Set<string>();
      const other = new InMemoryAdvisoryLocker(held);
      const mine = new InMemoryAdvisoryLocker(held);
      const handle = await other.tryAcquire("cron:installments-generate");
      expect(handle).not.toBeNull();
      const task = async () => void (await run());
      expect(await runCron("installments-generate", h.clock, task, { locker: mine })).toEqual({
        ran: false,
        reason: "locked",
      });
      expect(await installments(contract.id)).toEqual([]);
      await handle!.release();
      expect(await runCron("installments-generate", h.clock, task, { locker: mine })).toEqual({
        ran: true,
      });
      expect(await installments(contract.id)).toHaveLength(1);
    });
  });
});
