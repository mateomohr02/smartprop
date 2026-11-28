import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import {
  PAYMENTS,
  allBalances,
  cashBalance,
  createCash,
  createLease,
  delta,
  entriesByKey,
  expectEntries,
  getReceipt,
  installmentState,
  ledgerFootprint,
  lesseeStatement,
  normalBalance,
  ownerStatement,
  parsePayment,
  pay,
  reverse,
  statementRows,
  totalsByKey,
  unbalancedTransactions,
  type CreatedLease,
} from "./payments-golden-kit.js";

/**
 * CASO DE ORO CO-06 (D47.6, `docs/gestion-casos-de-oro.md`) · correccion de un cobro por reversa (asiento H), de PUNTA A PUNTA por la
 * API real: el 2026-10-06 se carga por error un cobro de 5.000.000 en lugar de 50.000.000, el 2026-10-07 el owner lo revierte con el
 * motivo `wrong_amount` y carga el cobro correcto. Se verifica cada fila de los cuatro asientos (cuota, cobro erroneo, reversa y cobro
 * correcto), que NADA se edita ni se borra (SEC-22), el recibo 1 anulado con su numero, la numeracion sin saltos, la cuota recalculada,
 * las dos cuentas corrientes y los saldos finales, con DOS tenants (B no cambia). Los importes son los del documento, escritos a mano.
 * Cubre FUN-29 y las ramas L22-05, L22-15, L17-23 y L17-24.
 *
 * Fuera de esta prueba: CO-06b (el cobro erroneo ya estaba en una liquidacion emitida o pagada) necesita las liquidaciones, que son de
 * GM5; lo cubre `management-collections-reversal.int.test.ts` con liquidaciones sembradas.
 */
describe("CO-06 · correccion de un cobro por reversa, de punta a punta", () => {
  let g: GoldenWorld;
  let lease: CreatedLease;
  let cashId: string;
  let installmentId: string;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  let baseline: Map<string, bigint>;
  const ids: { wrong?: string; right?: string } = {};
  const labels: { wrong?: string; right?: string } = {};

  beforeAll(async () => {
    g = await startGoldenWorld();
    await g.seedTenantB();
    bBefore = await g.snapshotB();
    g.at("2026-10-02T15:00:00Z");
    cashId = await createCash(g, { name: "Banco de terceros CO-06" });
    lease = await createLease(g, {
      ownerName: "García",
      lesseeName: "Inquilino Sosa",
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        startDate: "2026-10-01",
        endDate: "2028-09-30",
        baseRentAmount: 50_000_000,
        dueDay: 10,
        lateFeeDailyBp: 0,
        adminFeeBp: 600,
      },
    });
    baseline = await allBalances(g);
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  const scope = () => ({
    contractId: lease.contractId,
    ownerPersonId: lease.ownerPersonId,
    cashAccountId: cashId,
    currency: "ARS",
  });
  const body = (amount: number, receivedOn: string) => ({
    contractId: lease.contractId,
    cashAccountId: cashId,
    method: "bank_transfer",
    amount,
    receivedOn,
  });

  it("A · la cuota de octubre sale por 50.000.000 con su asiento 1.4 contra 2.2 de Garcia", async () => {
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0 });
    const [installment] = await g.installments(lease.contractId);
    installmentId = installment!.id;
    expect(installment).toMatchObject({
      periodMonth: "2026-10-01",
      status: "issued",
      total: "50000000",
    });
    expectEntries(
      await entriesByKey(g, `installment:${installmentId}:issue`),
      [
        ["1.4", "debit", 50_000_000],
        ["2.2", "credit", 50_000_000],
      ],
      scope(),
      "A · cuota de octubre",
    );
  });

  it("B · el 2026-10-06 el cobro cargado por error (5.000.000) deja la cuota parcial con saldo 45.000.000 y el recibo 1", async () => {
    g.at("2026-10-06T15:00:00Z");
    const res = await pay(g, body(5_000_000, "2026-10-06"));
    expect(res.status, res.text).toBe(201);
    const wrong = parsePayment(res);
    ids.wrong = wrong.id;
    labels.wrong = wrong.receipt!.label;
    expect(wrong).toMatchObject({
      status: "posted",
      amount: 5_000_000,
      principalAmount: 5_000_000,
      lateFeeAmount: 0,
    });
    expect(wrong.ownerShares[0]).toMatchObject({
      grossAmount: 5_000_000,
      feeAmount: 300_000,
      netAmount: 4_700_000,
    });
    expectEntries(
      await entriesByKey(g, `lease_payment:${wrong.id}`),
      [
        ["1.2", "debit", 5_000_000],
        ["1.4", "credit", 5_000_000],
        ["2.2", "debit", 5_000_000],
        ["2.1", "credit", 4_700_000],
        ["2.7", "credit", 300_000],
      ],
      scope(),
      "B · cobro erroneo",
    );
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "partial",
      paidAmount: "5000000",
    });
    expect(await normalBalance(g, "1.4", "ARS", { contractId: lease.contractId })).toBe(
      45_000_000n,
    );
  });

  it("H · el 2026-10-07 el owner revierte con `wrong_amount`: los mismos movimientos con el lado invertido, cobro `reversed`, recibo 1 anulado, cuota otra vez emitida", async () => {
    g.at("2026-10-07T15:00:00Z");
    const res = await reverse(g, ids.wrong!, { reasonCode: "wrong_amount" });
    expect(res.status, res.text).toBe(200);
    const reversed = parsePayment(res);
    expect(reversed).toMatchObject({
      id: ids.wrong,
      status: "reversed",
      reversalReasonCode: "wrong_amount",
      amount: 5_000_000,
    });
    expect(reversed.reversedAt).not.toBeNull();
    expect(reversed.receipt).toMatchObject({ isVoided: true, label: labels.wrong });
    expect(reversed.ownerShares.every((s) => s.voidedAt !== null)).toBe(true);
    expectEntries(
      await entriesByKey(g, `lease_payment:${ids.wrong}:reversal`),
      [
        ["1.2", "credit", 5_000_000],
        ["1.4", "debit", 5_000_000],
        ["2.2", "credit", 5_000_000],
        ["2.1", "debit", 4_700_000],
        ["2.7", "debit", 300_000],
      ],
      scope(),
      "H · reversa del cobro 1",
    );
    expect(await totalsByKey(g, `lease_payment:${ids.wrong}:reversal`)).toEqual({
      ARS: { debit: 10_000_000n, credit: 10_000_000n },
    });
    // La cuota vuelve a emitida con saldo 50.000.000 y los intereses corriendo desde el vencimiento.
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "issued",
      paidAmount: "0",
      lateFeeUnpaid: "0",
      interestFromDate: "2026-10-10",
    });
    // La reversa deja el libro como estaba antes del cobro erroneo.
    const mid = await allBalances(g);
    expect(delta(baseline, mid, "2.7")).toBe(0n);
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: cashId })).toBe(0n);
    expect(await normalBalance(g, "1.4", "ARS", { contractId: lease.contractId })).toBe(
      50_000_000n,
    );
    expect(await normalBalance(g, "2.2", "ARS", { personId: lease.ownerPersonId })).toBe(
      50_000_000n,
    );
    expect(await normalBalance(g, "2.1", "ARS", { personId: lease.ownerPersonId })).toBe(0n);
  });

  it("B · el cobro correcto del 2026-10-07 (50.000.000) toma el recibo siguiente y cancela la cuota", async () => {
    const res = await pay(g, body(50_000_000, "2026-10-07"));
    expect(res.status, res.text).toBe(201);
    const right = parsePayment(res);
    ids.right = right.id;
    labels.right = right.receipt!.label;
    expect(right).toMatchObject({
      status: "posted",
      amount: 50_000_000,
      principalAmount: 50_000_000,
    });
    expect(right.ownerShares[0]).toMatchObject({
      grossAmount: 50_000_000,
      feeAmount: 3_000_000,
      netAmount: 47_000_000,
    });
    expectEntries(
      await entriesByKey(g, `lease_payment:${right.id}`),
      [
        ["1.2", "debit", 50_000_000],
        ["1.4", "credit", 50_000_000],
        ["2.2", "debit", 50_000_000],
        ["2.1", "credit", 47_000_000],
        ["2.7", "credit", 3_000_000],
      ],
      scope(),
      "B · cobro correcto",
    );
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "paid",
      paidAmount: "50000000",
    });
  });

  it("recibos: el 1 anulado conserva su numero, el 2 vigente es el siguiente y la numeracion del tenant no tiene saltos", async () => {
    const r1 = await getReceipt(g, ids.wrong!);
    const r2 = await getReceipt(g, ids.right!);
    expect(r1.label).toBe(labels.wrong);
    expect(r1.voidedAt).not.toBeNull();
    expect(r2.voidedAt).toBeNull();
    expect(r2.number).toBe(r1.number + 1);
    expect(r2.label).toMatch(/^R \d{4}-\d{8}$/);
    const all = await g.q<{ number: number }>(
      `SELECT "number" FROM "Receipt" WHERE "tenantId" = $1 ORDER BY "number"`,
      [g.h.seed.a.id],
    );
    expect(
      all.map((r) => r.number),
      "una sola secuencia sin saltos ni repetidos (O-52)",
    ).toEqual(all.map((_, index) => index + 1));
  });

  it("el historial conserva CUATRO asientos del caso (cuota, cobro erroneo, reversa, cobro correcto) y un UPDATE o DELETE sobre cualquiera falla (SEC-22)", async () => {
    const txs = await g.q<{ id: string; kind: string; idempotencyKey: string }>(
      `SELECT "id", "kind", "idempotencyKey" FROM "LedgerTransaction"
        WHERE "tenantId" = $1 AND "idempotencyKey" = ANY($2) ORDER BY "createdAt", "id"`,
      [
        g.h.seed.a.id,
        [
          `installment:${installmentId}:issue`,
          `lease_payment:${ids.wrong}`,
          `lease_payment:${ids.wrong}:reversal`,
          `lease_payment:${ids.right}`,
        ],
      ],
    );
    expect(txs.map((t) => [t.kind, t.idempotencyKey])).toEqual([
      ["installment_issue", `installment:${installmentId}:issue`],
      ["lease_payment", `lease_payment:${ids.wrong}`],
      ["reversal", `lease_payment:${ids.wrong}:reversal`],
      ["lease_payment", `lease_payment:${ids.right}`],
    ]);
    for (const tx of txs) {
      await expect(
        g.h.migrator.query(
          `UPDATE "LedgerTransaction" SET "reasonCode" = 'other' WHERE "id" = $1`,
          [tx.id],
        ),
        `UPDATE de ${tx.kind}`,
      ).rejects.toThrow();
      await expect(
        g.h.migrator.query(`DELETE FROM "LedgerTransaction" WHERE "id" = $1`, [tx.id]),
        `DELETE de ${tx.kind}`,
      ).rejects.toThrow();
      await expect(
        g.h.migrator.query(`UPDATE "LedgerEntry" SET "amount" = 1 WHERE "transactionId" = $1`, [
          tx.id,
        ]),
        `UPDATE de los movimientos de ${tx.kind}`,
      ).rejects.toThrow();
      await expect(
        g.h.migrator.query(`DELETE FROM "LedgerEntry" WHERE "transactionId" = $1`, [tx.id]),
        `DELETE de los movimientos de ${tx.kind}`,
      ).rejects.toThrow();
    }
  });

  it("saldos finales del documento: 1.2 50.000.000, 2.1 47.000.000, 2.7 3.000.000, 1.4 y 2.2 en 0; cada asiento cuadra", async () => {
    const after = await allBalances(g);
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: cashId })).toBe(50_000_000n);
    expect(await cashBalance(g, cashId)).toBe(50_000_000);
    expect(await normalBalance(g, "1.4", "ARS", { contractId: lease.contractId })).toBe(0n);
    expect(await normalBalance(g, "2.2", "ARS", { personId: lease.ownerPersonId })).toBe(0n);
    expect(await normalBalance(g, "2.1", "ARS", { personId: lease.ownerPersonId })).toBe(
      47_000_000n,
    );
    expect(delta(baseline, after, "2.7")).toBe(3_000_000n);
    expect(await unbalancedTransactions(g)).toEqual([]);
  });

  it("cuenta corriente del inquilino: el cobro erroneo, su reversa con el lado invertido y el cobro correcto; saldo final 0", async () => {
    const statement = await lesseeStatement(g, lease.contractId);
    expect(statement.balanceDue).toBe(0);
    expect(statementRows(statement.sections[0]!.lines)).toEqual([
      ["Cuota 10/2026", "debit", 50_000_000, 50_000_000],
      [`Cobro ${labels.wrong}`, "credit", 5_000_000, 45_000_000],
      [`Reversa del cobro ${labels.wrong}`, "debit", 5_000_000, 50_000_000],
      [`Cobro ${labels.right}`, "credit", 50_000_000, 0],
    ]);
  });

  it("cuenta corriente del propietario: 2.1 llega a 47.000.000 pasando por la reversa de 4.700.000; 2.2 queda en 0", async () => {
    const statement = await ownerStatement(g, lease.ownerPersonId);
    expect(statement.payable).toBe(47_000_000);
    const [payable, accrued] = statement.sections;
    expect(statementRows(payable!.lines)).toEqual([
      [`Cobro ${labels.wrong} (neto de honorarios)`, "credit", 4_700_000, 4_700_000],
      [`Reversa del cobro ${labels.wrong} (neto de honorarios)`, "debit", 4_700_000, 0],
      [`Cobro ${labels.right} (neto de honorarios)`, "credit", 47_000_000, 47_000_000],
    ]);
    expect(statementRows(accrued!.lines)).toEqual([
      ["Cuota 10/2026", "credit", 50_000_000, 50_000_000],
      [`Cobro ${labels.wrong}`, "debit", 5_000_000, 45_000_000],
      [`Reversa del cobro ${labels.wrong}`, "credit", 5_000_000, 50_000_000],
      [`Cobro ${labels.right}`, "debit", 50_000_000, 0],
    ]);
  });

  it("L22-03 y L22-14: repetir la reversa con el mismo motivo es 200 sin asiento nuevo; con otro motivo, 409 ALREADY_REVERSED", async () => {
    const before = await ledgerFootprint(g);
    const same = await reverse(g, ids.wrong!, { reasonCode: "wrong_amount" });
    expect(same.status, same.text).toBe(200);
    expect(parsePayment(same).status).toBe("reversed");
    const other = await reverse(g, ids.wrong!, { reasonCode: "duplicate" });
    expect(other.status).toBe(409);
    expect(other.body.code).toBe("ALREADY_REVERSED");
    expect(await ledgerFootprint(g)).toEqual(before);
  });

  it("L22-02 · aislamiento: revertir un cobro de B desde A es 404 y el tenant B no cambio en todo el caso", async () => {
    const [paymentB] = await g.q<{ id: string }>(
      `SELECT "id" FROM "LeasePayment" WHERE "tenantId" = $1 LIMIT 1`,
      [g.h.seed.b.id],
    );
    expect(paymentB, "B tiene su cobro sembrado").toBeDefined();
    const res = await request(g.app)
      .post(`${PAYMENTS}/${paymentB!.id}/reverse`)
      .set(g.as("ownerA"))
      .send({ reasonCode: "wrong_amount" });
    expect(res.status).toBe(404);
    await g.expectBUnchanged(bBefore);
  });
});
