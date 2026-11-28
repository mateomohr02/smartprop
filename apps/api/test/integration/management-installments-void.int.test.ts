import { randomUUID } from "node:crypto";
import { InstallmentDetailWithCollectionDtoSchema, LeasePaymentDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement } from "./installments-fixtures.js";
import {
  balancesByCode,
  contractWithIssuedInstallments,
  ledgerRows,
  setAgentsCanCollect,
  type CollectionsContract,
} from "./management-collections-fixtures.js";

/**
 * Anular una cuota emitida (GM4-06, D47): `POST /installments/:id/void`, L22-09 (emitida sin cobros: `void` con la reversa del
 * asiento A) y L22-10 (con cobros imputados: 409 `INSTALLMENT_HAS_PAYMENTS`). Postgres real con RLS y dos tenants (A y B). Cubre
 * ademas la repeticion (409 `ALREADY_REVERSED`), dos anulaciones simultaneas (una sola reversa), anular y cobrar a la vez (sin
 * interbloqueo, con el orden de bloqueos contrato -> cuota de los cobros), los roles (SEC-28) y el aislamiento entre tenants.
 * El descarte de un borrador (GM3) sigue en `management-installments.int.test.ts`.
 */

const MGMT = "/api/v1/management";
const VOID = (id: string): string => `${MGMT}/installments/${id}/void`;
const REASON = { reasonCode: "entered_in_error" } as const;

describe("gestion · anular una cuota emitida (GM4-06, L22-09/L22-10)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    ({ app } = h.build());
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await setAgentsCanCollect(h, "a", false);
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const post = (as: As, url: string, body: object = {}) =>
    request(app).post(url).set(w.as(as)).send(body);
  const voidIt = (as: As, id: string, body: object = REASON) => post(as, VOID(id), body);
  const pay = (as: As, body: object) =>
    request(app)
      .post(`${MGMT}/payments`)
      .set(w.as(as))
      .set("Idempotency-Key", `key-${randomUUID()}`)
      .send(body);

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const countOf = async (table: string, where = "TRUE", params: unknown[] = []) =>
    Number(
      (
        await rows<{ n: string }>(
          `SELECT count(*)::text AS n FROM "${table}" WHERE ${where}`,
          params,
        )
      )[0]!.n,
    );
  /** Lo que un rechazo NO debe tocar. */
  const footprint = async () => ({
    transactions: await countOf("LedgerTransaction"),
    entries: await countOf("LedgerEntry"),
    payments: await countOf("LeasePayment"),
    audit: await countOf("AuditLog", `"action" = 'management.installment.voided'`),
    states: await rows(`SELECT "id","status","paidAmount"::text FROM "Installment" ORDER BY "id"`),
  });
  const installmentRow = async (id: string) =>
    (
      await rows<{
        status: string;
        voidedAt: Date | null;
        voidTransactionId: string | null;
        issueTransactionId: string | null;
        paidAmount: string;
      }>(
        `SELECT "status","voidedAt","voidTransactionId","issueTransactionId","paidAmount"::text AS "paidAmount"
           FROM "Installment" WHERE "id" = $1`,
        [id],
      )
    )[0]!;

  /** Alquiler de 50.000.000, mora de 10 bp, una sola cuota emitida (agosto 2026, vence el 10). */
  async function contract(over: { shares?: readonly number[] } = {}): Promise<CollectionsContract> {
    return contractWithIssuedInstallments(h, {
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: 50_000_000,
      first: "2026-08-01",
      generatedAt: "2026-08-02T15:00:00Z",
      terms: { lateFeeDailyBp: 10, lateFeeDestination: "agency", adminFeeBp: 600 },
      ...over,
    });
  }
  const payBody = (c: CollectionsContract, amount: number, receivedOn: string) => ({
    contractId: c.contract.id,
    cashAccountId: c.cashId,
    method: "bank_transfer",
    amount,
    receivedOn,
  });

  // =====================================================================================================================
  describe("L22-09 · cuota emitida sin cobros", () => {
    it("`void` con la reversa EXACTA del asiento A, `voidTransactionId`, AuditLog y sin residuos en el libro", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      const issued = await installmentRow(id!);
      expect(issued.status).toBe("issued");
      const issueRows = await ledgerRows(h, `installment:${id}:issue`);
      expect(issueRows.map((r) => [r.code, r.direction, r.amount])).toEqual([
        ["1.4", "debit", "50000000"],
        ["2.2", "credit", "50000000"],
      ]);
      h.clock.set("2026-08-05T15:00:00Z");

      const res = await voidIt("ownerA", id!).expect(200);
      const dto = InstallmentDetailWithCollectionDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        id,
        status: "void",
        voidedAt: "2026-08-05T15:00:00.000Z",
        allocations: [],
        lateFeeAccrued: 0,
      });

      // La reversa invierte cada movimiento del asiento A (mismos importes y cuentas, lado contrario) y apunta a el.
      const row = await installmentRow(id!);
      expect(row.status).toBe("void");
      expect(row.voidTransactionId).not.toBeNull();
      expect(row.voidTransactionId).not.toBe(row.issueTransactionId);
      const reversal = await rows<{
        kind: string;
        reversesTransactionId: string;
        reasonCode: string;
        createdBy: string;
        occurredOn: string;
      }>(
        `SELECT "kind","reversesTransactionId","reasonCode","createdBy", to_char("occurredOn",'YYYY-MM-DD') AS "occurredOn"
           FROM "LedgerTransaction" WHERE "id" = $1`,
        [row.voidTransactionId],
      );
      expect(reversal).toEqual([
        {
          kind: "reversal",
          reversesTransactionId: row.issueTransactionId,
          reasonCode: "entered_in_error",
          createdBy: w.userId.ownerA,
          occurredOn: "2026-08-05",
        },
      ]);
      const reversed = await rows<{ code: string; direction: string; amount: string }>(
        `SELECT a."code", e."direction", e."amount"::text AS "amount"
           FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
          WHERE e."transactionId" = $1 ORDER BY e."lineNo"`,
        [row.voidTransactionId],
      );
      expect(reversed.map((r) => [r.code, r.direction, r.amount])).toEqual([
        ["1.4", "credit", "50000000"],
        ["2.2", "debit", "50000000"],
      ]);

      // Sin residuos: la cuenta del contrato y la del propietario vuelven a cero.
      const balances = await balancesByCode(h, "a");
      expect(balances["1.4"] ?? 0n).toBe(0n);
      expect(balances["2.2"] ?? 0n).toBe(0n);

      const audit = await rows<{ userId: string; before: unknown; after: Record<string, unknown> }>(
        `SELECT "userId","before","after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.installment.voided'`,
        [id],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        userId: w.userId.ownerA,
        before: { status: "issued", totalAmount: 50_000_000 },
        after: {
          reasonCode: "entered_in_error",
          wasDraft: false,
          transactionId: row.issueTransactionId,
          reversalTransactionId: row.voidTransactionId,
        },
      });
      // Nada de datos personales ni descripciones en el AuditLog.
      expect(JSON.stringify(audit[0])).not.toMatch(/Alquiler|@example\.com/);
    });

    it("con varios propietarios la reversa devuelve a cada uno su parte exacta (sin centavos sueltos)", async () => {
      const c = await contract({ shares: [3333, 3333, 3334] });
      const [id] = c.installmentIds;
      await voidIt("adminA", id!).expect(200);
      const balances = await balancesByCode(h, "a");
      expect(balances["1.4"] ?? 0n).toBe(0n);
      expect(balances["2.2"] ?? 0n).toBe(0n);
      const perAccount = await rows<{ balance: string }>(
        `SELECT b."balance"::text AS "balance" FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
          WHERE b."tenantId" = $1 AND a."code" = '2.2'`,
        [h.seed.a.id],
      );
      expect(perAccount.length).toBeGreaterThanOrEqual(3);
      expect(perAccount.every((r) => r.balance === "0")).toBe(true);
    });

    it("el periodo anulado se vuelve a generar en la proxima corrida del job, sin tocar a B", async () => {
      const c = await contract();
      const other = await contractWithIssuedInstallments(h, {
        tenant: "b",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRent: 50_000_000,
        first: "2026-08-01",
        generatedAt: "2026-08-02T15:00:00Z",
      });
      await voidIt("ownerA", c.installmentIds[0]!).expect(200);
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      await generateInstallments({ sequelize: h.sequelize }, h.clock, { tenantIds: [h.seed.a.id] });
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      const list = await rows<{ status: string }>(
        `SELECT "status" FROM "Installment" WHERE "contractId" = $1 ORDER BY "createdAt"`,
        [c.contract.id],
      );
      expect(list.map((i) => i.status)).toEqual(["void", "issued"]);
      expect((await installmentRow(other.installmentIds[0]!)).status).toBe("issued");
    });

    it("un cobro revertido deja la cuota sin cobros vigentes: se puede anular", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      h.clock.set("2026-08-12T15:00:00Z");
      const payment = LeasePaymentDtoSchema.parse(
        (await pay("ownerA", payBody(c, 20_000_000, "2026-08-12")).expect(201)).body.data,
      );
      expect((await installmentRow(id!)).status).toBe("partial");
      await post("ownerA", `${MGMT}/payments/${payment.id}/reverse`, {
        reasonCode: "wrong_amount",
      }).expect(200);
      expect((await installmentRow(id!)).status).toBe("issued");

      await voidIt("ownerA", id!).expect(200);
      const balances = await balancesByCode(h, "a");
      for (const code of ["1.4", "2.2", "1.2", "2.1", "2.7", "4.4"]) {
        expect(balances[code] ?? 0n, `cuenta ${code}`).toBe(0n);
      }
    });
  });

  // =====================================================================================================================
  describe("L22-10 · cuota con cobros imputados", () => {
    it("parcial y pagada: 409 INSTALLMENT_HAS_PAYMENTS y no cambia nada", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      h.clock.set("2026-08-05T15:00:00Z");
      await pay("ownerA", payBody(c, 10_000_000, "2026-08-05")).expect(201);
      expect((await installmentRow(id!)).status).toBe("partial");
      let before = await footprint();
      let res = await voidIt("ownerA", id!).expect(409);
      expect(res.body.code).toBe("INSTALLMENT_HAS_PAYMENTS");
      expect(await footprint()).toEqual(before);

      await pay("ownerA", payBody(c, 40_000_000, "2026-08-05")).expect(201);
      expect((await installmentRow(id!)).status).toBe("paid");
      before = await footprint();
      res = await voidIt("adminA", id!).expect(409);
      expect(res.body.code).toBe("INSTALLMENT_HAS_PAYMENTS");
      expect(await footprint()).toEqual(before);
    });

    it("un cobro solo de punitorios tambien cuenta como cobro: 409 y la cuota sigue emitida", async () => {
      // Los punitorios se cobran primero: un cobro que solo alcanza para ellos deja la cuota `issued` (sin capital cobrado) pero
      // con una imputacion vigente, y eso ya es un cobro.
      const c = await contract();
      const [id] = c.installmentIds;
      h.clock.set("2026-08-20T15:00:00Z");
      const payment = LeasePaymentDtoSchema.parse(
        (await pay("ownerA", payBody(c, 500_000, "2026-08-20")).expect(201)).body.data,
      );
      expect(payment.allocations.map((a) => a.kind)).toEqual(["late_fee"]);
      expect((await installmentRow(id!)).status).toBe("issued");
      const before = await footprint();
      const res = await voidIt("ownerA", id!).expect(409);
      expect(res.body.code).toBe("INSTALLMENT_HAS_PAYMENTS");
      expect(await footprint()).toEqual(before);
    });
  });

  // =====================================================================================================================
  describe("repeticion y concurrencia", () => {
    it("anular una cuota ya anulada: 409 ALREADY_REVERSED (una sola reversa, un solo AuditLog)", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      await voidIt("ownerA", id!).expect(200);
      const before = await footprint();
      for (const body of [REASON, { reasonCode: "wrong_amount" }]) {
        const res = await voidIt("ownerA", id!, body).expect(409);
        expect(res.body.code).toBe("ALREADY_REVERSED");
      }
      expect(await footprint()).toEqual(before);
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(1);
    });

    it("dos anulaciones simultaneas: una gana (200), la otra es 409 y queda UNA sola reversa", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      const results = await Promise.all([voidIt("ownerA", id!), voidIt("adminA", id!)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe("ALREADY_REVERSED");
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(1);
      expect(await countOf("AuditLog", `"action" = 'management.installment.voided'`)).toBe(1);
      const balances = await balancesByCode(h, "a");
      expect(balances["1.4"] ?? 0n).toBe(0n);
    });

    it("anular y cobrar a la vez no se interbloquean y el resultado es coherente con el orden en que se serializaron", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      h.clock.set("2026-08-05T15:00:00Z");
      const [voided, paid] = await Promise.all([
        voidIt("ownerA", id!),
        pay("ownerA", payBody(c, 10_000_000, "2026-08-05")),
      ]);
      const row = await installmentRow(id!);
      if (voided.status === 200) {
        // Gano la anulacion: no queda cuota abierta que cobrar.
        expect(paid.status).toBe(409);
        expect(paid.body.code).toBe("NOTHING_TO_ALLOCATE");
        expect(row.status).toBe("void");
        expect(await countOf("LeasePayment", `"contractId" = $1`, [c.contract.id])).toBe(0);
        expect((await balancesByCode(h, "a"))["1.4"] ?? 0n).toBe(0n);
      } else {
        // Gano el cobro: la cuota tiene cobros y no se anula.
        expect(paid.status).toBe(201);
        expect(voided.status).toBe(409);
        expect(voided.body.code).toBe("INSTALLMENT_HAS_PAYMENTS");
        expect(row.status).toBe("partial");
        expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(0);
      }
    });

    it("anular dos cuotas de contratos distintos que comparten propietario y moneda a la vez no se interbloquea", async () => {
      const first = await contract();
      const second = await contract();
      const results = await Promise.all([
        voidIt("ownerA", first.installmentIds[0]!),
        voidIt("ownerA", second.installmentIds[0]!),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(2);
    });
  });

  // =====================================================================================================================
  describe("permisos, validacion y aislamiento", () => {
    it("sin sesion 401; el agente 403 (sea cual sea `agentsCanCollect`); sin la feature 403 FEATURE_NOT_AVAILABLE", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      await request(app).post(VOID(id!)).send(REASON).expect(401);
      for (const enabled of [false, true]) {
        await setAgentsCanCollect(h, "a", enabled);
        const res = await voidIt("agentA", id!).expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
      expect((await installmentRow(id!)).status).toBe("issued");
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const gated = await voidIt("ownerA", id!).expect(403);
      expect(gated.body.code).toBe("FEATURE_NOT_AVAILABLE");
      expect((await installmentRow(id!)).status).toBe("issued");
    });

    it("422 sin motivo o con un motivo que no existe; no cambia nada", async () => {
      const c = await contract();
      const [id] = c.installmentIds;
      const before = await footprint();
      for (const body of [{}, { reasonCode: "porque-si" }, { reasonCode: 7 }]) {
        await voidIt("ownerA", id!, body).expect(422);
      }
      await voidIt("ownerA", "no-es-un-uuid").expect(404);
      expect(await footprint()).toEqual(before);
    });

    it("una cuota de otro tenant es 404 (igual que una inexistente), sin filtrar datos y sin tocar a B", async () => {
      const mine = await contract();
      const theirs = await contractWithIssuedInstallments(h, {
        tenant: "b",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRent: 50_000_000,
        first: "2026-08-01",
        generatedAt: "2026-08-02T15:00:00Z",
      });
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      const foreign = await voidIt("ownerA", theirs.installmentIds[0]!).expect(404);
      const missing = await voidIt("ownerA", randomUUID()).expect(404);
      expect(foreign.body).toEqual(missing.body);
      expect(foreign.text).not.toContain(theirs.contract.id);
      await voidIt("ownerB", mine.installmentIds[0]!).expect(404);
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      expect((await installmentRow(mine.installmentIds[0]!)).status).toBe("issued");
    });
  });
});
