import { randomUUID } from "node:crypto";
import { LeasePaymentDtoSchema, type LeasePaymentDto } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import { createManagementSettingsRepository } from "../../src/db/repositories/management/management-settings.repository.js";
import { createPaymentsRepository } from "../../src/db/repositories/management/payments.repository.js";
import { createSettlementLookup } from "../../src/modules/collections/collections.settlements.js";
import { createSettlementsRepository } from "../../src/db/repositories/management/settlements.repository.js";
import { createCollectionsService } from "../../src/modules/collections/collections.service.js";
import { createLedgerService } from "../../src/modules/ledger/ledger.service.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { runManagementAlerts } from "../../src/worker/jobs/management-alerts.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { issueSettlementsForPayment } from "../../test-utils/management-settlement-fixtures.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement, type SeedContractOptions } from "./installments-fixtures.js";
import {
  balancesByCode,
  contractWithIssuedInstallments,
  ledgerRows,
  seedCashAccount,
  setAgentsCanCollect,
  type CollectionsContract,
  type ContractTerms,
} from "./management-collections-fixtures.js";

/**
 * Reversa de cobros (GM4-04, D47, L22): `POST /payments/:id/reverse`. Postgres real con RLS y dos tenants. Cubre L22-01..08, L22-14,
 * L22-15 y L22-17, el caso de oro CO-06 (con su variante CO-06b), el estado de las cuotas tras revertir, la carrera de dos
 * reversas y la cobertura de terceros. La rama L22-07 (parte `reversal` de una liquidacion PAGADA) se prueba por el servicio con un
 * `SettlementLookup` de prueba: la tabla de liquidaciones llega con GM5.
 */

const PAYMENTS = "/api/v1/management/payments";

describe("gestion · reversa de cobros (GM4-04, L22)", () => {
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
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const pay = (as: As, body: object) =>
    request(app)
      .post(PAYMENTS)
      .set(w.as(as))
      .set("Idempotency-Key", `key-${randomUUID()}`)
      .send(body);
  const reverse = (as: As, id: string, body: object = { reasonCode: "wrong_amount" }) =>
    request(app).post(`${PAYMENTS}/${id}/reverse`).set(w.as(as)).send(body);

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
  const footprint = async () => ({
    payments: await countOf("LeasePayment"),
    receipts: await countOf("Receipt"),
    transactions: await countOf("LedgerTransaction"),
    entries: await countOf("LedgerEntry"),
    posted: await countOf("LeasePayment", `"status" = 'posted'`),
    voidedShares: await countOf("PaymentOwnerShare", `"voidedAt" IS NOT NULL`),
    alerts: await countOf("Alert"),
    audit: await countOf("AuditLog"),
  });

  async function contract(
    over: Partial<Omit<SeedContractOptions, "tenant">> & {
      generatedAt?: string;
      terms?: ContractTerms;
      tenant?: "a" | "b";
    } = {},
  ): Promise<CollectionsContract> {
    const { generatedAt, terms, ...seed } = over;
    return contractWithIssuedInstallments(h, {
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: 50_000_000,
      first: "2026-08-01",
      generatedAt: generatedAt ?? "2026-08-02T15:00:00Z",
      terms: { lateFeeDailyBp: 10, lateFeeDestination: "agency", adminFeeBp: 600, ...terms },
      ...seed,
    });
  }

  /** Contrato de octubre de CO-06: alquiler 50.000.000, honorarios 600 bp, sin punitorios. */
  const co06 = () =>
    contract({
      startDate: "2026-10-01",
      first: "2026-10-01",
      generatedAt: "2026-10-02T15:00:00Z",
      terms: { lateFeeDailyBp: 0 },
    });

  const bodyFor = (c: CollectionsContract, over: Record<string, unknown>) => ({
    contractId: c.contract.id,
    cashAccountId: c.cashId,
    method: "bank_transfer",
    ...over,
  });
  const parse = (res: { body: { data: unknown } }): LeasePaymentDto =>
    LeasePaymentDtoSchema.parse(res.body.data);
  const asRows = (r: { code: string; direction: string; amount: string }[]) =>
    r.map((x) => [x.code, x.direction, x.amount]);
  const installmentRow = async (id: string) =>
    (
      await rows<{
        status: string;
        paidAmount: string;
        lateFeeUnpaid: string;
        interestFromDate: string;
      }>(
        `SELECT "status", "paidAmount"::text AS "paidAmount", "lateFeeUnpaid"::text AS "lateFeeUnpaid",
                to_char("interestFromDate", 'YYYY-MM-DD') AS "interestFromDate" FROM "Installment" WHERE "id" = $1`,
        [id],
      )
    )[0]!;

  /** Servicios armados sobre la misma base (para ramas que la API todavia no puede ejercer sola). */
  function services(settlementState?: "paid" | "issued") {
    const ledger = createLedgerService({
      repository: createLedgerRepository(h.sequelize),
      clock: h.clock,
    });
    const collections = createCollectionsService({
      repository: createPaymentsRepository(h.sequelize),
      ledger,
      settings: createManagementSettingsRepository(h.sequelize),
      clock: h.clock,
      // Sin estado forzado, la consulta REAL de GM5-04; con el, un doble que contesta siempre ese estado.
      settlements: settlementState
        ? {
            statesOf: (_ctx, ids) =>
              Promise.resolve(new Map(ids.map((id) => [id, settlementState] as const))),
          }
        : createSettlementLookup(createSettlementsRepository(h.sequelize)),
    });
    return { ledger, collections };
  }

  // =====================================================================================================================
  describe("permisos y validacion (L22-01, L22-02, L22-17)", () => {
    it("L22-01: el agente no revierte, tenga o no `agentsCanCollect` (403 FORBIDDEN) y no cambia nada", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      const before = await footprint();
      for (const flag of [false, true]) {
        await setAgentsCanCollect(h, "a", flag);
        const res = await reverse("agentA", dto.id).expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
      expect(await footprint()).toEqual(before);
    });

    it("L22-17: sin motivo, con un motivo invalido o con una nota de mas de 140 caracteres responde 422 y no cambia nada", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      const before = await footprint();
      for (const body of [
        {},
        { reasonCode: "porque_si" },
        { reasonCode: "wrong_amount", note: "x".repeat(141) },
        { reasonCode: "wrong_amount", note: "con\ncontrol" },
      ]) {
        await reverse("ownerA", dto.id, body).expect(422);
      }
      expect(await footprint()).toEqual(before);
    });

    it("L22-02: el cobro de otro tenant o inexistente responde 404 identico y el tenant ajeno no cambia", async () => {
      const b = await contract({ tenant: "b" });
      h.clock.set("2026-08-20T15:00:00Z");
      const foreign = parse(
        await pay("ownerB", bodyFor(b, { amount: 1_000_000, receivedOn: "2026-08-20" })).expect(
          201,
        ),
      );
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      const unknown = await reverse("ownerA", randomUUID()).expect(404);
      expect((await reverse("ownerA", foreign.id).expect(404)).body).toEqual(unknown.body);
      expect((await reverse("adminA", foreign.id).expect(404)).body).toEqual(unknown.body);
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    });
  });

  // =====================================================================================================================
  describe("CO-06 · correccion de un cobro por reversa (L22-05, L22-15, L17-23, L17-24)", () => {
    it("reversa del cobro erroneo y cobro correcto: cuatro asientos al centavo, recibo 1 anulado y numeracion sin saltos", async () => {
      const c = await co06();
      const [installmentId] = c.installmentIds;
      const baseline = await balancesByCode(h, "a");

      // 2026-10-06: se carga por error 5.000.000 en lugar de 50.000.000.
      h.clock.set("2026-10-06T15:00:00Z");
      const wrong = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      expect(asRows(await ledgerRows(h, `lease_payment:${wrong.id}`))).toEqual([
        ["1.2", "debit", "5000000"],
        ["1.4", "credit", "5000000"],
        ["2.2", "debit", "5000000"],
        ["2.1", "credit", "4700000"],
        ["2.7", "credit", "300000"],
      ]);
      expect(await installmentRow(installmentId!)).toMatchObject({
        status: "partial",
        paidAmount: "5000000",
      });

      // 2026-10-07: el owner revierte con el motivo `wrong_amount` (y una nota que vive solo en el cobro).
      h.clock.set("2026-10-07T15:00:00Z");
      const reversed = parse(
        await reverse("ownerA", wrong.id, {
          reasonCode: "wrong_amount",
          note: "Se cargaron 50.000 en vez de 500.000",
        }).expect(200),
      );
      expect(reversed).toMatchObject({
        id: wrong.id,
        status: "reversed",
        reversalReasonCode: "wrong_amount",
        reversalNote: "Se cargaron 50.000 en vez de 500.000",
        amount: 5_000_000,
      });
      expect(reversed.reversedAt).not.toBeNull();
      expect(reversed.receipt).toMatchObject({ isVoided: true, number: wrong.receipt!.number });
      expect(reversed.ownerShares.every((s) => s.voidedAt !== null)).toBe(true);
      expect(asRows(await ledgerRows(h, `lease_payment:${wrong.id}:reversal`))).toEqual([
        ["1.2", "credit", "5000000"],
        ["1.4", "debit", "5000000"],
        ["2.2", "credit", "5000000"],
        ["2.1", "debit", "4700000"],
        ["2.7", "debit", "300000"],
      ]);
      const [reversal] = await rows<{
        kind: string;
        reasonCode: string;
        reversesOriginal: boolean;
        occurredOn: string;
      }>(
        `SELECT t."kind", t."reasonCode", t."reversesTransactionId" = p."transactionId" AS "reversesOriginal",
                to_char(t."occurredOn", 'YYYY-MM-DD') AS "occurredOn"
           FROM "LeasePayment" p JOIN "LedgerTransaction" t ON t."id" = p."reversalTransactionId" WHERE p."id" = $1`,
        [wrong.id],
      );
      expect(reversal).toEqual({
        kind: "reversal",
        reasonCode: "wrong_amount",
        reversesOriginal: true,
        occurredOn: "2026-10-07",
      });
      // La cuota vuelve a emitida, sin cobros, con el interes corriendo desde el vencimiento.
      expect(await installmentRow(installmentId!)).toEqual({
        status: "issued",
        paidAmount: "0",
        lateFeeUnpaid: "0",
        interestFromDate: "2026-10-10",
      });

      // El cobro correcto.
      const right = parse(
        await pay("ownerA", bodyFor(c, { amount: 50_000_000, receivedOn: "2026-10-07" })).expect(
          201,
        ),
      );
      expect(asRows(await ledgerRows(h, `lease_payment:${right.id}`))).toEqual([
        ["1.2", "debit", "50000000"],
        ["1.4", "credit", "50000000"],
        ["2.2", "debit", "50000000"],
        ["2.1", "credit", "47000000"],
        ["2.7", "credit", "3000000"],
      ]);
      // Sin saltos: el recibo anulado conserva su numero y el siguiente cobro toma el que sigue.
      expect(right.receipt!.number).toBe(wrong.receipt!.number + 1);
      expect(
        await rows(
          `SELECT "number", "voidedAt" IS NOT NULL AS voided FROM "Receipt"
                     WHERE "paymentId" = ANY($1) ORDER BY "number"`,
          [[wrong.id, right.id]],
        ),
      ).toEqual([
        { number: wrong.receipt!.number, voided: true },
        { number: right.receipt!.number, voided: false },
      ]);

      // El historial conserva cuatro asientos (cuota, cobro erroneo, reversa, cobro correcto) y el saldo final es el de CO-06.
      const kinds = await rows<{ kind: string }>(
        `SELECT t."kind" FROM "LedgerTransaction" t
          WHERE (t."sourceType" = 'installment' AND t."sourceId" = $1)
             OR (t."sourceType" = 'lease_payment' AND t."sourceId" = ANY($2))
          ORDER BY t."kind"`,
        [installmentId, [wrong.id, right.id]],
      );
      expect(kinds.map((k) => k.kind)).toEqual([
        "installment_issue",
        "lease_payment",
        "lease_payment",
        "reversal",
      ]);
      const after = await balancesByCode(h, "a");
      const delta = (code: string): bigint => (after[code] ?? 0n) - (baseline[code] ?? 0n);
      expect(delta("1.2")).toBe(50_000_000n);
      expect(delta("2.7")).toBe(3_000_000n);
      expect(
        (
          await rows<{ balance: string }>(
            `SELECT COALESCE(sum(b."balance"), 0)::text AS balance FROM "LedgerBalance" b
               JOIN "LedgerAccount" a ON a."id" = b."accountId" WHERE a."code" = '2.1' AND a."personId" = $1`,
            [c.contract.ownerIds[0]],
          )
        )[0]!.balance,
      ).toBe("47000000");
      // La reversa no dejo la cobertura en negativo: ninguna alerta.
      expect(await countOf("Alert", `"type" = 'coverage_deficit'`)).toBe(0);
      // El AuditLog lleva el codigo de motivo y los ids, nunca la nota.
      const audit = await rows<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.payment.reversed'`,
        [wrong.id],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]!.after).toMatchObject({ reasonCode: "wrong_amount", coverageDeficit: false });
      expect(JSON.stringify(audit)).not.toContain("Se cargaron");
    });
  });

  // =====================================================================================================================
  describe("reintentos y carreras (L22-03, L22-14)", () => {
    it("L22-14: repetir la reversa con el mismo motivo devuelve 200 con la misma reversa; con otro motivo, 409 ALREADY_REVERSED (L22-03)", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      const first = parse(await reverse("ownerA", dto.id).expect(200));
      const before = await footprint();
      const retry = await reverse("adminA", dto.id).expect(200);
      expect(retry.body.data).toEqual(JSON.parse(JSON.stringify(first)));
      const other = await reverse("ownerA", dto.id, { reasonCode: "duplicate" }).expect(409);
      expect(other.body.code).toBe("ALREADY_REVERSED");
      expect(await footprint()).toEqual(before);
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(1);
    });

    it("dos reversas simultaneas del mismo cobro: una sola reversa (mismo motivo: 200 y 200; otro motivo: 200 y 409)", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const same = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      const results = await Promise.all([reverse("ownerA", same.id), reverse("adminA", same.id)]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(1);

      const diff = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      const mixed = await Promise.all([
        reverse("ownerA", diff.id, { reasonCode: "wrong_amount" }),
        reverse("ownerA", diff.id, { reasonCode: "duplicate" }),
      ]);
      expect(mixed.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(2);
    });

    it("un cobro y la reversa de otro del mismo contrato, simultaneos, terminan sin interbloqueo", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const first = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      const results = await Promise.all([
        reverse("ownerA", first.id),
        pay("ownerA", bodyFor(c, { amount: 7_000_000, receivedOn: "2026-10-06" })),
        pay("adminA", bodyFor(c, { amount: 3_000_000, receivedOn: "2026-10-06" })),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 201, 201]);
      // Pase el orden que pase, la cuota refleja exactamente los cobros vigentes.
      expect(await installmentRow(c.installmentIds[0]!)).toMatchObject({
        status: "partial",
        paidAmount: "10000000",
      });
    });
  });

  describe("reversa y cobro nuevo del mismo contrato (GM4-12e)", () => {
    it("GM4-12e · la reversa de un cobro y un cobro nuevo del mismo contrato, a la vez (varias rondas): sin 500, el libro balancea y la cuota refleja solo el cobro vigente", async () => {
      for (let round = 0; round < 8; round += 1) {
        const c = await co06();
        h.clock.set("2026-10-06T15:00:00Z");
        const first = parse(
          await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
            201,
          ),
        );
        const [reversal, payment] = await Promise.all([
          reverse("ownerA", first.id),
          pay("adminA", bodyFor(c, { amount: 7_000_000, receivedOn: "2026-10-06" })),
        ]);
        // Ninguno de los dos termina en 500: la reversa y el cobro nuevo son compatibles en cualquier orden.
        expect(reversal.status).toBe(200);
        expect(payment.status).toBe(201);
        const second = parse(payment);

        // Estado final igual en los dos ordenes posibles: el cobro 1 revertido, el 2 vigente, la cuota con 7.000.000.
        const states = await rows<{ id: string; status: string }>(
          `SELECT "id", "status" FROM "LeasePayment" WHERE "contractId" = $1`,
          [c.contract.id],
        );
        expect(Object.fromEntries(states.map((r) => [r.id, r.status]))).toEqual({
          [first.id]: "reversed",
          [second.id]: "posted",
        });
        expect(await installmentRow(c.installmentIds[0]!)).toMatchObject({
          status: "partial",
          paidAmount: "7000000",
        });
        const lines = await rows<{ paid: string }>(
          `SELECT COALESCE(sum(a."amount"), 0)::text AS paid FROM "PaymentAllocation" a
            JOIN "LeasePayment" p ON p."id" = a."paymentId"
           WHERE a."installmentId" = $1 AND a."kind" = 'line' AND p."status" = 'posted'`,
          [c.installmentIds[0]],
        );
        expect(lines[0]!.paid).toBe("7000000");
        expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(round + 1);

        // El libro balancea: debitos y creditos de todo el tenant son iguales, sea cual sea el orden en que se serializaron.
        const [sums] = await rows<{ debit: string; credit: string }>(
          `SELECT COALESCE(sum("amount") FILTER (WHERE "direction" = 'debit'), 0)::text AS debit,
                  COALESCE(sum("amount") FILTER (WHERE "direction" = 'credit'), 0)::text AS credit
             FROM "LedgerEntry" WHERE "tenantId" = $1`,
          [h.seed.a.id],
        );
        expect(sums!.debit).toBe(sums!.credit);
        // La caja de terceros de este contrato solo conserva el cobro vigente.
        const [cashBalance] = await rows<{ balance: string }>(
          `SELECT COALESCE(sum(CASE e."direction" WHEN 'debit' THEN e."amount" ELSE -e."amount" END), 0)::text AS balance
             FROM "LedgerEntry" e JOIN "LedgerAccount" la ON la."id" = e."accountId"
            WHERE la."cashAccountId" = $1`,
          [c.cashId],
        );
        expect(cashBalance!.balance).toBe("7000000");
      }
    });
  });

  // =====================================================================================================================
  describe("liquidaciones (L22-06, L22-07, CO-06b)", () => {
    it("L22-06: una parte en una liquidacion emitida frena la reversa (409 IN_ISSUED_SETTLEMENT) sin tocar nada", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      // Desde la 067 la marca es una FK real: la parte entra a una liquidacion emitida de verdad (con sus lineas).
      await issueSettlementsForPayment(h.migrator, {
        tenantId: h.seed.a.id,
        paymentId: dto.id,
        userId: h.seed.a.ownerId,
      });
      const before = await footprint();
      const res = await reverse("ownerA", dto.id).expect(409);
      expect(res.body.code).toBe("IN_ISSUED_SETTLEMENT");
      expect(await footprint()).toEqual(before);
      expect(parse(await get("ownerA", `${PAYMENTS}/${dto.id}`).expect(200)).status).toBe("posted");
      expect((await installmentRow(c.installmentIds[0]!)).status).toBe("partial");
    });

    it("L22-07 / CO-06b: con la liquidacion PAGADA la reversa se registra y crea una parte `reversal` negativa de 4.700.000 para la proxima liquidacion", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      // El estado «pagada» lo da el servicio de liquidaciones simulado (`services("paid")`); la fila es una emitida real de la 067.
      const { settlementId } = (
        await issueSettlementsForPayment(h.migrator, {
          tenantId: h.seed.a.id,
          paymentId: dto.id,
          userId: h.seed.a.ownerId,
        })
      )[0]!;
      h.clock.set("2026-10-07T15:00:00Z");
      const { collections } = services("paid");
      const reversed = await withTenantContext(h.sequelize, h.seed.a.id, (ctx) =>
        collections.reverse(ctx, { userId: h.seed.a.ownerId, role: "owner" }, dto.id, {
          reasonCode: "wrong_amount",
        }),
      );
      LeasePaymentDtoSchema.parse(JSON.parse(JSON.stringify(reversed)));
      expect(reversed.status).toBe("reversed");
      const original = reversed.ownerShares.find((s) => s.kind === "collection")!;
      expect(original).toMatchObject({ settlementId, voidedAt: null, netAmount: 4_700_000 });
      const negative = reversed.ownerShares.find((s) => s.kind === "reversal")!;
      expect(negative).toMatchObject({
        grossAmount: -5_000_000,
        feeAmount: -300_000,
        netAmount: -4_700_000,
        settlementId: null,
        voidedAt: null,
      });
      // El asiento de la reversa se hizo igual (el libro nunca se bloquea por una liquidacion pagada).
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(1);
    });
  });

  // =====================================================================================================================
  describe("cobertura de terceros (L22-08)", () => {
    /** Retiro de fondos propios (asiento E) de `amount`: baja `2.7` y saca plata de la caja de terceros. */
    async function withdrawFees(c: CollectionsContract, amount: bigint) {
      const { ledger } = services();
      const own = await seedCashAccount(h, "a", { custody: "own" });
      await withTenantContext(h.sequelize, h.seed.a.id, async (ctx) => {
        const ids = {
          own: (
            await ledger.ensureAccount(ctx, { code: "1.3", currency: "ARS", cashAccountId: own })
          ).accountId,
          third: (
            await ledger.ensureAccount(ctx, {
              code: "1.2",
              currency: "ARS",
              cashAccountId: c.cashId,
            })
          ).accountId,
          fees: (await ledger.ensureAccount(ctx, { code: "2.7", currency: "ARS" })).accountId,
          income: (await ledger.ensureAccount(ctx, { code: "4.1", currency: "ARS" })).accountId,
        };
        const transferId = randomUUID();
        await ledger.postTransaction(
          ctx,
          {
            kind: "cash_transfer",
            occurredOn: "2026-10-06",
            source: { type: "cash_transfer", id: transferId },
            idempotencyKey: `cash_transfer:${transferId}`,
            createdBy: h.seed.a.ownerId,
            entries: [
              { accountId: ids.own, direction: "debit", amount, currency: "ARS" },
              { accountId: ids.third, direction: "credit", amount, currency: "ARS" },
              { accountId: ids.fees, direction: "debit", amount, currency: "ARS" },
              { accountId: ids.income, direction: "credit", amount, currency: "ARS" },
            ],
          },
          { actorRole: "owner" },
        );
      });
    }

    it("una reversa que deja los honorarios por retirar en negativo: el admin recibe 409 y no cambia nada; el owner la hace y se levanta `coverage_deficit`", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 50_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      await withdrawFees(c, 3_000_000n); // se retiraron todos los honorarios
      const before = await footprint();

      const denied = await reverse("adminA", dto.id).expect(409);
      expect(denied.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await footprint()).toEqual(before);
      expect((await installmentRow(c.installmentIds[0]!)).status).toBe("paid");

      const done = parse(await reverse("ownerA", dto.id).expect(200));
      expect(done.status).toBe("reversed");
      const alerts = await rows<{
        severity: string;
        status: string;
        dedupeKey: string;
        data: Record<string, unknown>;
      }>(
        `SELECT "severity", "status", "dedupeKey", "data" FROM "Alert" WHERE "type" = 'coverage_deficit'`,
      );
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        severity: "critical",
        status: "open",
        dedupeKey: "coverage_deficit:ARS",
      });
      expect(alerts[0]!.data).toEqual({ deficitAmount: expect.any(Number), currency: "ARS" });
      // O-75: el faltante es el de INV-07 (3.000.000 retirados menos los 11.100 que la siembra deja en otra caja de terceros),
      // no el maximo con el saldo negativo de `2.7` como antes.
      expect(alerts[0]!.data.deficitAmount).toBe(2_988_900);
      const audit = await rows<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.payment.reversed'`,
        [dto.id],
      );
      expect(audit[0]!.after).toMatchObject({ coverageDeficit: true });
    });
  });

  // =====================================================================================================================
  describe("criterio unico de `coverage_deficit` (O-75)", () => {
    /**
     * Despues del cobro de 50.000.000 (CO-06: `2.1` 47.000.000, `2.7` 3.000.000, caja de terceros 50.000.000): se le paga al
     * propietario todo lo suyo (baja `2.1` y la caja) y entran `ownFunds` de plata propia a la caja de terceros. Al revertir el
     * cobro, `2.1` del propietario queda en -47.000.000 y `2.7` en 0; la cobertura queda en `ownFunds - 47.000.000`.
     */
    async function payOwnerOutAndFundCash(c: CollectionsContract, ownFunds: bigint) {
      const { ledger } = services();
      const own = await seedCashAccount(h, "a", { custody: "own" });
      await withTenantContext(h.sequelize, h.seed.a.id, async (ctx) => {
        const ids = {
          own: (
            await ledger.ensureAccount(ctx, { code: "1.3", currency: "ARS", cashAccountId: own })
          ).accountId,
          third: (
            await ledger.ensureAccount(ctx, {
              code: "1.2",
              currency: "ARS",
              cashAccountId: c.cashId,
            })
          ).accountId,
          owner: (
            await ledger.ensureAccount(ctx, {
              code: "2.1",
              currency: "ARS",
              personId: c.contract.ownerIds[0]!,
            })
          ).accountId,
        };
        const transferId = randomUUID();
        await ledger.postTransaction(
          ctx,
          {
            kind: "cash_transfer",
            occurredOn: "2026-10-06",
            source: { type: "cash_transfer", id: transferId },
            idempotencyKey: `cash_transfer:${transferId}`,
            createdBy: h.seed.a.ownerId,
            entries: [
              { accountId: ids.owner, direction: "debit", amount: 47_000_000n, currency: "ARS" },
              { accountId: ids.third, direction: "credit", amount: 47_000_000n, currency: "ARS" },
              { accountId: ids.third, direction: "debit", amount: ownFunds, currency: "ARS" },
              { accountId: ids.own, direction: "credit", amount: ownFunds, currency: "ARS" },
            ],
          },
          { actorRole: "owner" },
        );
      });
    }

    const coverageAlerts = () =>
      rows<{ status: string; dedupeKey: string; data: Record<string, unknown> }>(
        `SELECT "status", "dedupeKey", "data" FROM "Alert" WHERE "type" = 'coverage_deficit' ORDER BY "dedupeKey"`,
      );
    /** Corre el job diario de alertas de A en el instante dado (borrando la marca del dia para poder repetirlo). */
    async function runAlertsJob(iso: string) {
      h.clock.set(iso);
      await h.migrator.query(
        `UPDATE "ManagementSettings" SET "alertsLastRunOn" = NULL WHERE "tenantId" = $1`,
        [h.seed.a.id],
      );
      const noop = () => undefined;
      await runManagementAlerts(
        { sequelize: h.sequelize, logger: { info: noop, warn: noop, error: noop } },
        h.clock,
        { tenantIds: [h.seed.a.id] },
      );
    }

    it("O-75: la reversa que deja `2.1` del propietario en negativo con cobertura >= 0 no abre alerta (ni exige owner)", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 50_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      await payOwnerOutAndFundCash(c, 47_000_000n);

      // El admin la hace: sin deficit de INV-07 no hay 409 aunque `2.1` quede negativo.
      const done = parse(await reverse("adminA", dto.id).expect(200));
      expect(done.status).toBe("reversed");
      const balances = await balancesByCode(h, "a");
      expect(balances["2.1"]).toBe(-47_000_000n);
      expect(await coverageAlerts()).toEqual([]);
      const audit = await rows<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.payment.reversed'`,
        [dto.id],
      );
      expect(audit[0]!.after).toMatchObject({ coverageDeficit: false });

      // El job diario tampoco la abre: mismo criterio.
      await runAlertsJob("2026-10-07T15:00:00Z");
      expect(await coverageAlerts()).toEqual([]);
    });

    it("O-75: con cobertura < 0 la reversa del owner abre UNA alerta con el faltante de INV-07 y el job diario no la resuelve", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const dto = parse(
        await pay("ownerA", bodyFor(c, { amount: 50_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      await payOwnerOutAndFundCash(c, 40_000_000n);

      // Caja de terceros: 50 - 47 + 40 - 50 = -7.000.000; pasivos positivos: 0. La siembra deja ademas 11.100 en otra caja de terceros de ARS (comision del alta), asi que el
      // faltante de INV-07 es 6.988.900: ni los 47.000.000 negativos de `2.1` ni un 7.000.000 redondo.
      expect((await reverse("adminA", dto.id).expect(409)).body.code).toBe(
        "INSUFFICIENT_THIRD_PARTY_FUNDS",
      );
      expect(await coverageAlerts()).toEqual([]);
      parse(await reverse("ownerA", dto.id).expect(200));
      expect(await coverageAlerts()).toEqual([
        {
          status: "open",
          dedupeKey: "coverage_deficit:ARS",
          data: { deficitAmount: 6_988_900, currency: "ARS" },
        },
      ]);

      // El job diario ve el mismo deficit: la alerta sigue abierta, con el mismo faltante, y es la misma fila.
      const [before] = await rows<{ id: string }>(
        `SELECT "id" FROM "Alert" WHERE "type" = 'coverage_deficit'`,
      );
      await runAlertsJob("2026-10-07T15:00:00Z");
      await runAlertsJob("2026-10-08T15:00:00Z");
      expect(await coverageAlerts()).toEqual([
        {
          status: "open",
          dedupeKey: "coverage_deficit:ARS",
          data: { deficitAmount: 6_988_900, currency: "ARS" },
        },
      ]);
      const after = await rows<{ id: string }>(
        `SELECT "id" FROM "Alert" WHERE "type" = 'coverage_deficit'`,
      );
      expect(after.map((a) => a.id)).toEqual([before!.id]);
    });
  });

  // =====================================================================================================================
  describe("estado de las cuotas y de los honorarios tras revertir", () => {
    const co03 = () => contract();

    it("CO-03: revertir el ultimo cobro deja la cuota como la dejo el primero; revertir el primero, como emitida", async () => {
      const c = await co03();
      const [installmentId] = c.installmentIds;
      h.clock.set("2026-08-20T15:00:00Z");
      const first = parse(
        await pay("ownerA", bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" })).expect(
          201,
        ),
      );
      h.clock.set("2026-08-30T15:00:00Z");
      const second = parse(
        await pay("ownerA", bodyFor(c, { amount: 30_805_000, receivedOn: "2026-08-30" })).expect(
          201,
        ),
      );
      expect((await installmentRow(installmentId!)).status).toBe("paid");

      await reverse("ownerA", second.id).expect(200);
      expect(await installmentRow(installmentId!)).toEqual({
        status: "partial",
        paidAmount: "19500000",
        lateFeeUnpaid: "0",
        interestFromDate: "2026-08-20",
      });

      // Pagar de nuevo lo mismo da exactamente el mismo reparto (los honorarios acumulados no se desvirtuan).
      const again = parse(
        await pay("ownerA", bodyFor(c, { amount: 30_805_000, receivedOn: "2026-08-30" })).expect(
          201,
        ),
      );
      expect(again.principalAmount).toBe(30_500_000);
      expect(again.lateFeeAmount).toBe(305_000);
      expect(again.ownerShares[0]).toMatchObject({ feeAmount: 1_830_000, netAmount: 28_670_000 });

      await reverse("ownerA", again.id).expect(200);
      await reverse("ownerA", first.id).expect(200);
      expect(await installmentRow(installmentId!)).toEqual({
        status: "issued",
        paidAmount: "0",
        lateFeeUnpaid: "0",
        interestFromDate: "2026-08-10",
      });
      expect(
        await countOf(
          "PaymentOwnerShare",
          `"voidedAt" IS NULL AND "tenantId" = $1 AND "paymentId" = ANY($2)`,
          [h.seed.a.id, [first.id, second.id, again.id]],
        ),
      ).toBe(0);
    });

    it("revertir un cobro del medio: la cuota refleja los cobros vigentes y el punitorio que dejo de pagarse queda impago", async () => {
      const c = await co03();
      const [installmentId] = c.installmentIds;
      h.clock.set("2026-08-20T15:00:00Z");
      const first = parse(
        await pay("ownerA", bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" })).expect(
          201,
        ),
      );
      h.clock.set("2026-08-30T15:00:00Z");
      await pay("ownerA", bodyFor(c, { amount: 30_805_000, receivedOn: "2026-08-30" })).expect(201);

      await reverse("ownerA", first.id).expect(200);
      // Quedan 30.500.000 de capital y 305.000 de punitorio pagados; el saldo 50.000.000 devengo 1.000.000 en 20 dias.
      expect(await installmentRow(installmentId!)).toEqual({
        status: "partial",
        paidAmount: "30500000",
        lateFeeUnpaid: "695000",
        interestFromDate: "2026-08-30",
      });
      // El cobro restante se puede seguir cobrando: 19.500.000 de capital mas el punitorio impago.
      h.clock.set("2026-08-30T16:00:00Z");
      const rest = parse(
        await pay("ownerA", bodyFor(c, { amount: 20_195_000, receivedOn: "2026-08-30" })).expect(
          201,
        ),
      );
      expect(rest).toMatchObject({ lateFeeAmount: 695_000, principalAmount: 19_500_000 });
      expect((await installmentRow(installmentId!)).status).toBe("paid");
      // Libro y cuenta del inquilino: lo cobrado vigente cancela la cuota.
      expect(asRows(await ledgerRows(h, `lease_payment:${first.id}:reversal`))[0]).toEqual([
        "1.2",
        "credit",
        "20000000",
      ]);
    });
  });
});
