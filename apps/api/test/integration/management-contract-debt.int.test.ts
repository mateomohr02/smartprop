import { randomUUID } from "node:crypto";
import {
  ContractDebtDtoSchema,
  InstallmentDetailWithCollectionDtoSchema,
  LeasePaymentDtoSchema,
  allocatePayment,
  debtToAllocatableInstallments,
  type ContractDebtDto,
  type InstallmentDetailWithCollectionDto,
  type LeasePaymentDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement } from "./installments-fixtures.js";
import {
  contractWithIssuedInstallments,
  setAgentsCanCollect,
  type CollectionsContract,
  type ContractTerms,
} from "./management-collections-fixtures.js";

/**
 * Deuda del contrato y detalle de la cuota con lo cobrado (GM4-06, D47): `GET /contracts/:id/debt?asOf` y `GET /installments/:id`
 * (`InstallmentDetailWithCollectionDto`). Postgres real con RLS y dos tenants (A y B). Criterio central (D48 O-42): la deuda trae
 * exactamente lo que necesita `allocatePayment` (`debtToAllocatableInstallments`), asi que la vista previa del panel y el cobro real
 * coinciden. Las rutas de deuda del agente se prueban con `agentsCanCollect` apagado (403 igual para cualquier id) y activado.
 */

const MGMT = "/api/v1/management";
const DEBT = (contractId: string, query = ""): string =>
  `${MGMT}/contracts/${contractId}/debt${query}`;
const INSTALLMENT = (id: string): string => `${MGMT}/installments/${id}`;

describe("gestion · deuda del contrato y detalle con cobros (GM4-06)", () => {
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
    // La siembra comun deja un contrato activo por tenant: se cierran (un contrato `ended` sigue siendo cobrable).
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await setAgentsCanCollect(h, "a", false);
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const pay = (as: As, body: object) =>
    request(app)
      .post(`${MGMT}/payments`)
      .set(w.as(as))
      .set("Idempotency-Key", `key-${randomUUID()}`)
      .send(body);
  const reverse = (as: As, id: string) =>
    request(app)
      .post(`${MGMT}/payments/${id}/reverse`)
      .set(w.as(as))
      .send({ reasonCode: "wrong_amount" });

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];

  /** Alquiler de 50.000.000 con vencimiento el dia 10, mora de 10 bp diarios y las cuotas emitidas hasta `generatedAt`. */
  async function contract(
    generatedAt = "2026-10-15T15:00:00Z",
    terms: ContractTerms = {},
  ): Promise<CollectionsContract> {
    return contractWithIssuedInstallments(h, {
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: 50_000_000,
      first: "2026-08-01",
      generatedAt,
      terms: { lateFeeDailyBp: 10, lateFeeDestination: "agency", adminFeeBp: 600, ...terms },
    });
  }

  const parseDebt = (res: { body: { data: unknown } }): ContractDebtDto =>
    ContractDebtDtoSchema.parse(res.body.data);
  const parsePayment = (res: { body: { data: unknown } }): LeasePaymentDto =>
    LeasePaymentDtoSchema.parse(res.body.data);
  const parseDetail = (res: { body: { data: unknown } }): InstallmentDetailWithCollectionDto =>
    InstallmentDetailWithCollectionDtoSchema.parse(res.body.data);

  // =====================================================================================================================
  describe("GET /contracts/:id/debt", () => {
    it("deuda por cuota (mas vieja primero) con capital, punitorios devengados y total, al centavo", async () => {
      const c = await contract();
      expect(c.installmentIds).toHaveLength(3);
      const res = await get("ownerA", DEBT(c.contract.id)).expect(200);
      const debt = parseDebt(res);
      expect(debt).toMatchObject({
        contractId: c.contract.id,
        contractNumber: c.contract.number,
        currency: "ARS",
        asOf: "2026-10-15",
        lateFeeDailyBp: 10,
        lateFeeDestination: "agency",
        capitalPending: 150_000_000,
        // 50.000.000 x 10 bp x dias / 10.000: agosto (vence el 10-08) 66 dias, septiembre 35, octubre 5.
        lateFeeDue: 3_300_000 + 1_750_000 + 250_000,
        totalDue: 155_300_000,
      });
      expect(debt.installments.map((i) => i.installmentId)).toEqual(c.installmentIds);
      expect(
        debt.installments.map((i) => [
          i.periodMonth,
          i.dueDate,
          i.status,
          i.daysOverdue,
          i.interestFromDate,
          i.lastPaymentOn,
          i.capitalPending,
          i.lateFeeUnpaid,
          i.lateFeeAccrued,
          i.lateFeeDue,
          i.totalDue,
        ]),
      ).toEqual([
        [
          "2026-08-01",
          "2026-08-10",
          "issued",
          66,
          "2026-08-10",
          null,
          50_000_000,
          0,
          3_300_000,
          3_300_000,
          53_300_000,
        ],
        [
          "2026-09-01",
          "2026-09-10",
          "issued",
          35,
          "2026-09-10",
          null,
          50_000_000,
          0,
          1_750_000,
          1_750_000,
          51_750_000,
        ],
        [
          "2026-10-01",
          "2026-10-10",
          "issued",
          5,
          "2026-10-10",
          null,
          50_000_000,
          0,
          250_000,
          250_000,
          50_250_000,
        ],
      ]);
      expect(debt.installments[0]!.lines).toEqual([
        expect.objectContaining({
          position: 1,
          kind: "rent",
          description: expect.any(String),
          amount: 50_000_000,
          paidAmount: 0,
          pendingAmount: 50_000_000,
        }),
      ]);
    });

    it("`asOf` anterior: los punitorios corren hasta esa fecha; una cuota que aun no vence no devenga", async () => {
      const c = await contract();
      const debt = parseDebt(
        await get("ownerA", DEBT(c.contract.id, "?asOf=2026-09-01")).expect(200),
      );
      expect(debt.asOf).toBe("2026-09-01");
      // Agosto: 22 dias (10-08 a 01-09) = 1.100.000; septiembre y octubre todavia no vencieron.
      expect(
        debt.installments.map((i) => [i.periodMonth, i.daysOverdue, i.lateFeeAccrued]),
      ).toEqual([
        ["2026-08-01", 22, 1_100_000],
        ["2026-09-01", 0, 0],
        ["2026-10-01", 0, 0],
      ]);
      expect(debt.lateFeeDue).toBe(1_100_000);
    });

    it("una `asOf` futura es 422 (con la fecha de HOY del tenant, no la de UTC) y un valor mal formado tambien", async () => {
      const c = await contract();
      // 2026-10-16 01:00 UTC es 2026-10-15 22:00 en Cordoba: el 16 todavia es futuro, el 15 no.
      h.clock.set("2026-10-16T01:00:00Z");
      const future = await get("ownerA", DEBT(c.contract.id, "?asOf=2026-10-16")).expect(422);
      expect(future.body.code).toBe("VALIDATION_ERROR");
      expect(JSON.stringify(future.body)).toContain("asOf");
      const today = parseDebt(
        await get("ownerA", DEBT(c.contract.id, "?asOf=2026-10-15")).expect(200),
      );
      expect(today.asOf).toBe("2026-10-15");
      expect(parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200)).asOf).toBe(
        "2026-10-15",
      );
      for (const bad of ["?asOf=15/10/2026", "?asOf=2026-13-40", "?asOf=hoy"]) {
        await get("ownerA", DEBT(c.contract.id, bad)).expect(422);
      }
    });

    it("sin cuotas abiertas (todo cobrado o sin emitir) la deuda es vacia y en cero", async () => {
      const c = await contract("2026-08-02T15:00:00Z", { lateFeeDailyBp: 0 });
      h.clock.set("2026-08-12T15:00:00Z");
      await pay("ownerA", {
        contractId: c.contract.id,
        cashAccountId: c.cashId,
        method: "bank_transfer",
        amount: 50_000_000,
        receivedOn: "2026-08-12",
      }).expect(201);
      const paid = parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200));
      expect(paid).toMatchObject({
        installments: [],
        capitalPending: 0,
        lateFeeDue: 0,
        totalDue: 0,
      });
    });

    it("ACEPTACION 2 (O-42): la vista previa con `allocatePayment` sobre la deuda coincide con el cobro real, cobro tras cobro", async () => {
      const c = await contract();
      const today = ["2026-10-15", "2026-10-20", "2026-10-25"] as const;
      // El tercero cancela toda la deuda de ese dia (0 = la deuda entera a la fecha).
      const amounts = [70_000_000, 40_000_000, 0];
      for (const [index, day] of today.entries()) {
        h.clock.set(`${day}T15:00:00Z`);
        const debt = parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200));
        const amount = amounts[index] || debt.totalDue;
        const preview = allocatePayment({
          amount: BigInt(amount),
          receivedOn: day,
          today: day,
          canBackdateBeyondLimit: true,
          currency: debt.currency,
          cashAccountCurrency: "ARS",
          lateFeeDailyBp: debt.lateFeeDailyBp,
          installments: debtToAllocatableInstallments(debt),
        });
        const payment = parsePayment(
          await pay("ownerA", {
            contractId: c.contract.id,
            cashAccountId: c.cashId,
            method: "bank_transfer",
            amount,
            receivedOn: day,
          }).expect(201),
        );
        expect(
          payment.allocations.map((a) => [a.installmentId, a.installmentLineId, a.kind, a.amount]),
        ).toEqual(
          preview.allocations.map((a) => [
            a.installmentId,
            a.installmentLineId,
            a.kind,
            Number(a.amount),
          ]),
        );
        expect(payment.principalAmount).toBe(Number(preview.principalAmount));
        expect(payment.lateFeeAmount).toBe(Number(preview.lateFeeAmount));
        expect(Number(preview.totalDebtBefore)).toBe(debt.totalDue);
      }
      // El ultimo cobro cancelo toda la deuda a su fecha.
      const after = parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200));
      expect(after).toMatchObject({ installments: [], totalDue: 0 });
    });

    it("un cobro parcial queda en la deuda (impagos, desde cuando corren los punitorios, ultimo cobro); revertirlo la deja como estaba", async () => {
      const c = await contract();
      const before = parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200));
      // 20.000.000: primero el punitorio de agosto (3.300.000) y el resto, a su alquiler.
      const payment = parsePayment(
        await pay("ownerA", {
          contractId: c.contract.id,
          cashAccountId: c.cashId,
          method: "bank_transfer",
          amount: 20_000_000,
          receivedOn: "2026-10-15",
        }).expect(201),
      );
      const partial = parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200));
      const august = partial.installments[0]!;
      expect(august).toMatchObject({
        status: "partial",
        lastPaymentOn: "2026-10-15",
        interestFromDate: "2026-10-15",
        lateFeeUnpaid: 0,
      });
      expect(august.capitalPending).toBe(50_000_000 - (20_000_000 - 3_300_000));
      expect(partial.totalDue).toBe(before.totalDue - 20_000_000);
      expect(august.lines.reduce((sum, line) => sum + line.paidAmount, 0)).toBe(
        20_000_000 - 3_300_000,
      );

      await reverse("ownerA", payment.id).expect(200);
      expect(parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200))).toEqual(before);
    });

    it("`GET /installments/:id`: detalle de GM3 mas imputaciones con su recibo, punitorio devengado y ultimo cobro", async () => {
      const c = await contract();
      const [august, , october] = c.installmentIds;
      const none = parseDetail(await get("ownerA", INSTALLMENT(august!)).expect(200));
      expect(none).toMatchObject({
        status: "issued",
        allocations: [],
        lateFeeAsOf: "2026-10-15",
        lateFeeAccrued: 3_300_000,
        lastPaymentOn: null,
      });
      const payment = parsePayment(
        await pay("ownerA", {
          contractId: c.contract.id,
          cashAccountId: c.cashId,
          method: "bank_transfer",
          amount: 20_000_000,
          receivedOn: "2026-10-15",
        }).expect(201),
      );
      const detail = parseDetail(await get("ownerA", INSTALLMENT(august!)).expect(200));
      expect(detail.status).toBe("partial");
      expect(detail.lastPaymentOn).toBe("2026-10-15");
      // Pagado el punitorio de agosto, el saldo corre desde hoy: sin dias, sin devengo.
      expect(detail.lateFeeAccrued).toBe(0);
      expect(
        detail.allocations.map((a) => [a.paymentId, a.paymentStatus, a.kind, a.amount]),
      ).toEqual([
        [payment.id, "posted", "late_fee", 3_300_000],
        [payment.id, "posted", "line", 16_700_000],
      ]);
      expect(detail.allocations[0]!.receipt).toMatchObject({ isVoided: false });
      expect(detail.allocations[0]!.receipt?.id).toBe(payment.receipt?.id);
      // La de octubre no se toco: sin imputaciones, su punitorio sigue corriendo.
      expect(parseDetail(await get("ownerA", INSTALLMENT(october!)).expect(200))).toMatchObject({
        allocations: [],
        lateFeeAccrued: 250_000,
      });

      // Revertido el cobro, la imputacion sigue en el historial como `reversed` y el recibo figura anulado.
      await reverse("ownerA", payment.id).expect(200);
      const reversed = parseDetail(await get("ownerA", INSTALLMENT(august!)).expect(200));
      expect(reversed.status).toBe("issued");
      expect(reversed.lastPaymentOn).toBeNull();
      expect(reversed.allocations.map((a) => a.paymentStatus)).toEqual(["reversed", "reversed"]);
      expect(reversed.allocations[0]!.receipt?.isVoided).toBe(true);
    });

    it("un borrador y una cuota anulada no devengan punitorios ni traen cobros", async () => {
      const c = await contract("2026-08-02T15:00:00Z");
      await h.migrator.query(
        `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status","totalAmount")
         VALUES ($1,$2,'2040-01-01','2040-01-10','draft',100000)`,
        [h.seed.a.id, c.contract.id],
      );
      const draftId = (
        await rows<{ id: string }>(
          `SELECT "id" FROM "Installment" WHERE "status" = 'draft' AND "periodMonth" = '2040-01-01'`,
        )
      )[0]!.id;
      expect(parseDetail(await get("ownerA", INSTALLMENT(draftId)).expect(200))).toMatchObject({
        allocations: [],
        lateFeeAccrued: 0,
        lastPaymentOn: null,
      });
      await request(app)
        .post(`${INSTALLMENT(c.installmentIds[0]!)}/void`)
        .set(w.as("ownerA"))
        .send({ reasonCode: "entered_in_error" })
        .expect(200);
      expect(
        parseDetail(await get("ownerA", INSTALLMENT(c.installmentIds[0]!)).expect(200)),
      ).toMatchObject({ status: "void", allocations: [], lateFeeAccrued: 0 });
      // Una cuota anulada ya no es deuda.
      expect(parseDebt(await get("ownerA", DEBT(c.contract.id)).expect(200)).installments).toEqual(
        [],
      );
    });
  });

  // =====================================================================================================================
  describe("roles, feature y aislamiento (SEC-01)", () => {
    it("sin sesion 401; sin la feature `management` 403 FEATURE_NOT_AVAILABLE", async () => {
      const c = await contract("2026-08-02T15:00:00Z");
      await request(app).get(DEBT(c.contract.id)).expect(401);
      await request(app).get(INSTALLMENT(c.installmentIds[0]!)).expect(401);
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const res = await get("ownerA", DEBT(c.contract.id)).expect(403);
      expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
    });

    it("owner y admin leen la deuda; el agente solo con `agentsCanCollect` (sin el, el mismo 403 para un id propio, ajeno o inexistente)", async () => {
      const c = await contract();
      const other = await contractWithIssuedInstallments(h, {
        tenant: "b",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRent: 50_000_000,
        first: "2026-08-01",
        generatedAt: "2026-10-15T15:00:00Z",
      });
      await get("ownerA", DEBT(c.contract.id)).expect(200);
      await get("adminA", DEBT(c.contract.id)).expect(200);

      const ids = [c.contract.id, other.contract.id, randomUUID()];
      const bodies = [];
      for (const id of ids) {
        const res = await get("agentA", DEBT(id)).expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
        bodies.push(res.body);
      }
      expect(bodies[1]).toEqual(bodies[2]);

      await setAgentsCanCollect(h, "a", true);
      const asAgent = parseDebt(await get("agentA", DEBT(c.contract.id)).expect(200));
      expect(asAgent.totalDue).toBe(155_300_000);
      await get("agentA", DEBT(other.contract.id)).expect(404);
    });

    it("el agente ve la cuota, pero las imputaciones (cobros y recibos) solo con `agentsCanCollect`", async () => {
      const c = await contract();
      await pay("ownerA", {
        contractId: c.contract.id,
        cashAccountId: c.cashId,
        method: "bank_transfer",
        amount: 20_000_000,
        receivedOn: "2026-10-15",
      }).expect(201);
      const id = c.installmentIds[0]!;
      const hidden = parseDetail(await get("agentA", INSTALLMENT(id)).expect(200));
      expect(hidden).toMatchObject({
        status: "partial",
        allocations: [],
        lastPaymentOn: null,
        lateFeeAccrued: 0,
      });
      await setAgentsCanCollect(h, "a", true);
      const visible = parseDetail(await get("agentA", INSTALLMENT(id)).expect(200));
      expect(visible.allocations).toHaveLength(2);
      expect(visible.lastPaymentOn).toBe("2026-10-15");
    });

    it("el recurso de otro tenant es 404 igual que uno inexistente, sin filtrar nada de B, y B no cambia", async () => {
      const mine = await contract();
      const theirs = await contractWithIssuedInstallments(h, {
        tenant: "b",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRent: 50_000_000,
        first: "2026-08-01",
        generatedAt: "2026-10-15T15:00:00Z",
        cash: { name: "Caja secreta de B" },
      });
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      for (const role of ["ownerA", "adminA"] as const) {
        const foreign = await get(role, DEBT(theirs.contract.id)).expect(404);
        const missing = await get(role, DEBT(randomUUID())).expect(404);
        expect(foreign.body).toEqual(missing.body);
        expect(foreign.text).not.toContain(theirs.contract.id);
        const foreignInstallment = await get(role, INSTALLMENT(theirs.installmentIds[0]!)).expect(
          404,
        );
        expect(foreignInstallment.text).not.toContain("Caja secreta de B");
      }
      expect(parseDebt(await get("ownerB", DEBT(theirs.contract.id)).expect(200)).contractId).toBe(
        theirs.contract.id,
      );
      await get("ownerB", DEBT(mine.contract.id)).expect(404);
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    });
  });
});
