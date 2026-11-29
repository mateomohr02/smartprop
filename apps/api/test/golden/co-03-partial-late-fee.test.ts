import { ContractDebtDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import {
  MGMT,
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
  statementRows,
  totalsByKey,
  unbalancedTransactions,
  type CreatedLease,
} from "./payments-golden-kit.js";

/**
 * CASO DE ORO CO-03 (D47.6, `docs/gestion-casos-de-oro.md`) · cobro parcial con punitorios a la inmobiliaria, de PUNTA A PUNTA por la
 * API real (contrato, activacion, job `installments-generate`, deuda, dos cobros, recibos, cajas y cuentas corrientes) sobre Postgres
 * real con RLS y DOS tenants. Cada fila de cada asiento (cuenta, lado e importe, al centavo), las imputaciones, la parte del propietario,
 * el recibo y las cuentas corrientes son los del documento, escritos a mano: NO se calculan con el codigo bajo prueba. Cubre FUN-19,
 * FUN-20 y FUN-32 y las ramas L17-12, L17-13, L17-14, L17-16, L17-18 y L17-23 (CO-03b y CO-03c: variantes del mismo documento).
 *
 * Fuera de esta prueba (no existen todavia, son de GM5): el asiento E del retiro de fondos propios y la liquidacion. Del retiro se
 * verifica lo que el documento dice ANTES de hacerlo: la cobertura de terceros deja 805.000 de fondos propios disponibles.
 */
const OWNER_FEES_1 = 1_170_000;
const OWNER_FEES_2 = 1_830_000;

describe("CO-03 · cobro parcial con punitorios a la inmobiliaria, de punta a punta", () => {
  let g: GoldenWorld;
  let lease: CreatedLease;
  let cashId: string;
  let installmentId: string;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  let baseline: Map<string, bigint>;
  const keys: { first?: string; second?: string; r1?: string; r2?: string } = {};

  beforeAll(async () => {
    g = await startGoldenWorld();
    await g.seedTenantB();
    bBefore = await g.snapshotB();
    g.at("2026-08-02T15:00:00Z");
    cashId = await createCash(g, { name: "Banco de terceros CO-03" });
    lease = await createLease(g, {
      ownerName: "García",
      lesseeName: "Inquilino Perez",
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRentAmount: 50_000_000,
        dueDay: 10,
        lateFeeDailyBp: 10,
        lateFeeDestination: "agency",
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

  it("A · la cuota de agosto sale el 2026-08-02 por 50.000.000 con su asiento 1.4 contra 2.2 de Garcia", async () => {
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0, tenantErrors: 0 });
    const [installment] = await g.installments(lease.contractId);
    installmentId = installment!.id;
    expect(installment).toMatchObject({
      periodMonth: "2026-08-01",
      dueDate: "2026-08-10",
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
      "A · cuota de agosto",
    );
  });

  it("L17-12: la deuda al 2026-08-20 es 50.000.000 de capital mas 500.000 de punitorio (10 dias x 10 bp)", async () => {
    g.at("2026-08-20T15:00:00Z");
    const res = await request(g.app)
      .get(`${MGMT}/contracts/${lease.contractId}/debt?asOf=2026-08-20`)
      .set(g.as("ownerA"));
    expect(res.status, res.text).toBe(200);
    const debt = ContractDebtDtoSchema.parse(res.body.data);
    expect(debt).toMatchObject({
      lateFeeDailyBp: 10,
      lateFeeDestination: "agency",
      capitalPending: 50_000_000,
      lateFeeDue: 500_000,
      totalDue: 50_500_000,
    });
    expect(debt.installments[0]).toMatchObject({
      daysOverdue: 10,
      interestFromDate: "2026-08-10",
      lateFeeAccrued: 500_000,
    });
  });

  it("cobro 1 · 2026-08-20 · 20.000.000: punitorio 500.000 primero, capital 19.500.000, honorarios 1.170.000, neto 18.330.000", async () => {
    const res = await pay(g, body(20_000_000, "2026-08-20"));
    expect(res.status, res.text).toBe(201);
    const first = parsePayment(res);
    keys.first = first.id;
    expect(first).toMatchObject({
      status: "posted",
      amount: 20_000_000,
      principalAmount: 19_500_000,
      lateFeeAmount: 500_000,
      lateFeeDestination: "agency",
      currency: "ARS",
      receivedOn: "2026-08-20",
      method: "bank_transfer",
    });
    // Imputacion: el punitorio primero y despues la linea de alquiler (O-9).
    const [line] = await g.q<{ id: string }>(
      `SELECT "id" FROM "InstallmentLine" WHERE "installmentId" = $1`,
      [installmentId],
    );
    expect(
      first.allocations.map((a) => [
        a.kind,
        a.installmentId,
        a.installmentLineId,
        a.lineKind,
        a.amount,
      ]),
    ).toEqual([
      ["late_fee", installmentId, null, null, 500_000],
      ["line", installmentId, line!.id, "rent", 19_500_000],
    ]);
    // Parte del propietario: bruto 19.500.000, honorarios 1.170.000 (los punitorios de la inmobiliaria no son base), neto 18.330.000.
    expect(first.ownerShares).toHaveLength(1);
    expect(first.ownerShares[0]).toMatchObject({
      owner: { id: lease.ownerPersonId },
      kind: "collection",
      grossAmount: 19_500_000,
      lateFeeAmount: 0,
      feeAmount: OWNER_FEES_1,
      netAmount: 18_330_000,
      settlementId: null,
      voidedAt: null,
    });
    // B + G, fila por fila.
    expectEntries(
      await entriesByKey(g, `lease_payment:${first.id}`),
      [
        ["1.2", "debit", 20_000_000],
        ["1.4", "debit", 500_000],
        ["4.4", "credit", 500_000],
        ["1.4", "credit", 20_000_000],
        ["2.2", "debit", 19_500_000],
        ["2.1", "credit", 18_330_000],
        ["2.7", "credit", 1_170_000],
      ],
      scope(),
      "B + G · cobro 1",
    );
    expect(await totalsByKey(g, `lease_payment:${first.id}`)).toEqual({
      ARS: { debit: 40_000_000n, credit: 40_000_000n },
    });
    // La cuota: parcial, saldo de capital 30.500.000, los intereses corren desde el cobro.
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "partial",
      paidAmount: "19500000",
      lateFeeUnpaid: "0",
      interestFromDate: "2026-08-20",
    });
    expect(
      await normalBalance(g, "1.4", "ARS", { contractId: lease.contractId }),
      "1.4 queda con el capital impago",
    ).toBe(30_500_000n);
  });

  it("cobro 2 · 2026-08-30 · 30.805.000: punitorio 305.000 sobre el saldo, capital 30.500.000, honorarios 1.830.000 (acumulado 3.000.000)", async () => {
    g.at("2026-08-30T15:00:00Z");
    const res = await pay(g, body(30_805_000, "2026-08-30"));
    expect(res.status, res.text).toBe(201);
    const second = parsePayment(res);
    keys.second = second.id;
    expect(second).toMatchObject({
      status: "posted",
      amount: 30_805_000,
      principalAmount: 30_500_000,
      lateFeeAmount: 305_000,
      receivedOn: "2026-08-30",
    });
    const [line] = await g.q<{ id: string }>(
      `SELECT "id" FROM "InstallmentLine" WHERE "installmentId" = $1`,
      [installmentId],
    );
    expect(second.allocations.map((a) => [a.kind, a.installmentLineId, a.amount])).toEqual([
      ["late_fee", null, 305_000],
      ["line", line!.id, 30_500_000],
    ]);
    expect(second.ownerShares[0]).toMatchObject({
      grossAmount: 30_500_000,
      lateFeeAmount: 0,
      feeAmount: OWNER_FEES_2,
      netAmount: 28_670_000,
    });
    expectEntries(
      await entriesByKey(g, `lease_payment:${second.id}`),
      [
        ["1.2", "debit", 30_805_000],
        ["1.4", "debit", 305_000],
        ["4.4", "credit", 305_000],
        ["1.4", "credit", 30_805_000],
        ["2.2", "debit", 30_500_000],
        ["2.1", "credit", 28_670_000],
        ["2.7", "credit", 1_830_000],
      ],
      scope(),
      "B + G · cobro 2",
    );
    expect(await totalsByKey(g, `lease_payment:${second.id}`)).toEqual({
      ARS: { debit: 61_610_000n, credit: 61_610_000n },
    });
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "paid",
      paidAmount: "50000000",
      lateFeeUnpaid: "0",
      interestFromDate: "2026-08-30",
    });
  });

  it("saldos finales del documento (antes del retiro E): 1.2 50.805.000, 2.1 47.000.000, 2.7 3.000.000, 4.4 805.000, 1.4 y 2.2 en 0", async () => {
    const after = await allBalances(g);
    expect(delta(baseline, after, "2.7"), "2.7 honorarios por retirar").toBe(3_000_000n);
    expect(delta(baseline, after, "4.4"), "4.4 punitorios cobrados").toBe(805_000n);
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: cashId })).toBe(50_805_000n);
    expect(await cashBalance(g, cashId), "el saldo de la caja que ve el panel").toBe(50_805_000);
    expect(await normalBalance(g, "1.4", "ARS", { contractId: lease.contractId })).toBe(0n);
    expect(await normalBalance(g, "2.2", "ARS", { personId: lease.ownerPersonId })).toBe(0n);
    expect(await normalBalance(g, "2.1", "ARS", { personId: lease.ownerPersonId })).toBe(
      47_000_000n,
    );
    // El documento: antes de retirar, la cobertura de terceros deja 50.805.000 - (47.000.000 + 3.000.000) = 805.000 propios.
    expect(50_805_000n - (47_000_000n + 3_000_000n)).toBe(805_000n);
    expect(delta(baseline, after, "2.7") + 47_000_000n + 805_000n).toBe(50_805_000n);
    expect(await unbalancedTransactions(g), "cada asiento cuadra").toEqual([]);
  });

  it("L17-23: dos recibos correlativos y vigentes, con los importes de cada cobro", async () => {
    const r1 = await getReceipt(g, keys.first!);
    const r2 = await getReceipt(g, keys.second!);
    keys.r1 = r1.label;
    keys.r2 = r2.label;
    expect(r2.number).toBe(r1.number + 1);
    expect(r1.pointOfSale).toBe(r2.pointOfSale);
    expect(r1.label).toMatch(/^R \d{4}-\d{8}$/);
    expect(r1).toMatchObject({
      voidedAt: null,
      amount: 20_000_000,
      principalAmount: 19_500_000,
      lateFeeAmount: 500_000,
      receivedOn: "2026-08-20",
      currency: "ARS",
    });
    expect(r2).toMatchObject({
      voidedAt: null,
      amount: 30_805_000,
      principalAmount: 30_500_000,
      lateFeeAmount: 305_000,
      receivedOn: "2026-08-30",
    });
    // Las mismas imputaciones del cobro. El recibo las lista por periodo y posicion de linea (el punitorio al final), a diferencia del
    // cobro, que las devuelve en el orden de imputacion (punitorio primero): el documento no fija el orden de lectura del recibo.
    expect(
      r1.allocations
        .map((a) => [a.kind, a.amount])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["late_fee", 500_000],
      ["line", 19_500_000],
    ]);
  });

  it("cuenta corriente del inquilino: cuota, punitorio y cobro de cada pago y saldo 0 al cancelar", async () => {
    const statement = await lesseeStatement(g, lease.contractId);
    expect(statement).toMatchObject({ currency: "ARS", balanceDue: 0 });
    const [section] = statement.sections;
    expect(section!.account).toMatchObject({ code: "1.4", contractId: lease.contractId });
    expect(statementRows(section!.lines)).toEqual([
      ["Cuota 08/2026", "debit", 50_000_000, 50_000_000],
      [`Punitorios del cobro ${keys.r1}`, "debit", 500_000, 50_500_000],
      [`Cobro ${keys.r1}`, "credit", 20_000_000, 30_500_000],
      [`Punitorios del cobro ${keys.r2}`, "debit", 305_000, 30_805_000],
      [`Cobro ${keys.r2}`, "credit", 30_805_000, 0],
    ]);
    expect(section).toMatchObject({
      totalDebit: 50_805_000,
      totalCredit: 50_805_000,
      closingBalance: 0,
    });
  });

  it("cuenta corriente del propietario: 2.1 neto de honorarios (47.000.000) y 2.2 devengado cancelado, al centavo", async () => {
    const statement = await ownerStatement(g, lease.ownerPersonId);
    expect(statement.payable).toBe(47_000_000);
    expect(statement.sections.map((s) => s.account.code)).toEqual(["2.1", "2.2"]);
    const [payable, accrued] = statement.sections;
    expect(statementRows(payable!.lines)).toEqual([
      [`Cobro ${keys.r1} (neto de honorarios)`, "credit", 18_330_000, 18_330_000],
      [`Cobro ${keys.r2} (neto de honorarios)`, "credit", 28_670_000, 47_000_000],
    ]);
    expect(statementRows(accrued!.lines)).toEqual([
      ["Cuota 08/2026", "credit", 50_000_000, 50_000_000],
      [`Cobro ${keys.r1}`, "debit", 19_500_000, 30_500_000],
      [`Cobro ${keys.r2}`, "debit", 30_500_000, 0],
    ]);
  });

  it("L17-26 · aislamiento: un cobro de A contra el contrato de B es 404, no escribe nada y el tenant B no cambio en todo el caso", async () => {
    const [contractB] = await g.q<{ id: string; cashId: string }>(
      `SELECT c."id", (SELECT "id" FROM "CashAccount" WHERE "tenantId" = $1 LIMIT 1) AS "cashId"
         FROM "LeaseContract" c WHERE c."tenantId" = $1 LIMIT 1`,
      [g.h.seed.b.id],
    );
    expect(contractB, "B tiene su propio contrato sembrado").toBeDefined();
    const before = await ledgerFootprint(g);
    const res = await pay(g, {
      contractId: contractB!.id,
      cashAccountId: cashId,
      method: "bank_transfer",
      amount: 1_000_000,
      receivedOn: "2026-08-30",
    });
    expect(res.status).toBe(404);
    expect(await ledgerFootprint(g)).toEqual(before);
    await g.expectBUnchanged(bBefore);
  });
});

/**
 * Variantes CO-03b y CO-03c del documento. Cada una es un contrato propio en el mismo mundo (el reloj vuelve a agosto de 2026: el
 * reloj de la prueba se mueve a voluntad), con su propia caja para medir el libro sin mezclar.
 */
describe("CO-03b y CO-03c · las variantes del documento", () => {
  let g: GoldenWorld;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;

  beforeAll(async () => {
    g = await startGoldenWorld();
    await g.seedTenantB();
    bBefore = await g.snapshotB();
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  async function augustContract(destination: "agency" | "owner", name: string) {
    g.at("2026-08-02T15:00:00Z");
    const cashId = await createCash(g, { name: `Banco ${name}` });
    const lease = await createLease(g, {
      ownerName: `Garcia ${name}`,
      lesseeName: `Inquilino ${name}`,
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRentAmount: 50_000_000,
        dueDay: 10,
        lateFeeDailyBp: 10,
        lateFeeDestination: destination,
        adminFeeBp: 600,
      },
    });
    expect((await g.generate()).issued).toBeGreaterThanOrEqual(1);
    const [installment] = await g.installments(lease.contractId);
    return { lease, cashId, installmentId: installment!.id };
  }

  it("CO-03b: un cobro de 300.000 (menor que los punitorios) paga 300.000 de punitorio y 0 de capital; quedan 200.000 impagos y la cuota sigue emitida", async () => {
    const { lease, cashId, installmentId } = await augustContract("agency", "b");
    g.at("2026-08-20T15:00:00Z");
    const before = await allBalances(g);
    const res = await pay(g, {
      contractId: lease.contractId,
      cashAccountId: cashId,
      method: "bank_transfer",
      amount: 300_000,
      receivedOn: "2026-08-20",
    });
    expect(res.status, res.text).toBe(201);
    const dto = parsePayment(res);
    expect(dto).toMatchObject({ principalAmount: 0, lateFeeAmount: 300_000, amount: 300_000 });
    expect(dto.allocations.map((a) => [a.kind, a.amount])).toEqual([["late_fee", 300_000]]);
    expect(dto.ownerShares, "sin capital cobrado no hay parte ni honorarios").toEqual([]);
    expectEntries(
      await entriesByKey(g, `lease_payment:${dto.id}`),
      [
        ["1.2", "debit", 300_000],
        ["1.4", "debit", 300_000],
        ["4.4", "credit", 300_000],
        ["1.4", "credit", 300_000],
      ],
      {
        contractId: lease.contractId,
        ownerPersonId: lease.ownerPersonId,
        cashAccountId: cashId,
        currency: "ARS",
      },
      "CO-03b",
    );
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "issued",
      paidAmount: "0",
      lateFeeUnpaid: "200000",
      interestFromDate: "2026-08-20",
    });
    const after = await allBalances(g);
    expect(delta(before, after, "2.7"), "honorarios 0: no se cobro capital").toBe(0n);
    expect(delta(before, after, "4.4"), "el punitorio cobrado se reconoce en 4.4").toBe(300_000n);
    expect(
      await normalBalance(g, "2.1", "ARS", { personId: lease.ownerPersonId }),
      "el propietario no recibe nada",
    ).toBe(0n);
    // La deuda sigue mostrando los 200.000 impagos mas el capital.
    const debt = await request(g.app)
      .get(`${MGMT}/contracts/${lease.contractId}/debt?asOf=2026-08-20`)
      .set(g.as("ownerA"));
    expect(ContractDebtDtoSchema.parse(debt.body.data)).toMatchObject({
      capitalPending: 50_000_000,
      lateFeeDue: 200_000,
      totalDue: 50_200_000,
    });
  });

  it("CO-03c: con el punitorio al propietario el Haber de 2.1 es 18.830.000, sin 4.4 y sin honorarios sobre el punitorio", async () => {
    const { lease, cashId, installmentId } = await augustContract("owner", "c");
    g.at("2026-08-20T15:00:00Z");
    const before = await allBalances(g);
    const res = await pay(g, {
      contractId: lease.contractId,
      cashAccountId: cashId,
      method: "bank_transfer",
      amount: 20_000_000,
      receivedOn: "2026-08-20",
    });
    expect(res.status, res.text).toBe(201);
    const dto = parsePayment(res);
    expect(dto.lateFeeDestination).toBe("owner");
    expect(dto.ownerShares[0]).toMatchObject({
      grossAmount: 19_500_000,
      lateFeeAmount: 500_000,
      feeAmount: 1_170_000,
      netAmount: 18_830_000,
    });
    expectEntries(
      await entriesByKey(g, `lease_payment:${dto.id}`),
      [
        ["1.2", "debit", 20_000_000],
        ["1.4", "debit", 500_000],
        ["1.4", "credit", 20_000_000],
        ["2.2", "debit", 19_500_000],
        ["2.1", "credit", 18_830_000],
        ["2.7", "credit", 1_170_000],
      ],
      {
        contractId: lease.contractId,
        ownerPersonId: lease.ownerPersonId,
        cashAccountId: cashId,
        currency: "ARS",
      },
      "CO-03c",
    );
    const after = await allBalances(g);
    expect(delta(before, after, "4.4"), "no se reconoce ningun punitorio de la inmobiliaria").toBe(
      0n,
    );
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "partial",
      paidAmount: "19500000",
    });
  });

  it("el tenant B no cambio en las dos variantes", async () => {
    await g.expectBUnchanged(bBefore);
  });
});
