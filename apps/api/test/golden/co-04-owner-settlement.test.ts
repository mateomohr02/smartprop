import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GoldenWorld } from "../../test-utils/golden-world.js";
import {
  allBalances,
  delta,
  entriesByKey,
  normalBalance,
  ownerStatement,
  parsePayment,
  pay,
  totalsByKey,
  unbalancedTransactions,
} from "./payments-golden-kit.js";
import {
  MGMT,
  client,
  coverage,
  createCashAccount,
  createOwnersInOrder,
  createPerson,
  createTwoOwnerLease,
  doc,
  expectDocumentBalanced,
  labeledEntries,
  mergedByAccount,
  parseExpense,
  parseSettlement,
  parseTransfer,
  settlementPdfText,
  startSettlementsWorld,
  type Client,
  type Person,
  type SettlementsWorld,
  type TwoOwnerLease,
} from "./settlements-golden-kit.js";

/**
 * CASO DE ORO CO-04 (D47.6, `docs/gestion-casos-de-oro.md`) · liquidacion con gasto del propietario y honorarios del 6 %, de PUNTA A
 * PUNTA por la API real (personas, inmueble con dos titulares 60/40, contrato, job `installments-generate`, cobro, gasto del plomero con
 * pago en el acto, dos liquidaciones, emision con su PDF y su email, pago, retiro de honorarios) sobre Postgres real con RLS y DOS
 * tenants. Cada fila de cada asiento (cuenta, lado, importe y de quien es la cuenta, al centavo), cada linea y cada total de las
 * liquidaciones, el PDF y los saldos finales son los del documento, escritos a mano: NO se calculan con el codigo bajo prueba.
 * Cubre FUN-22, FUN-24, FUN-25 y las ramas L17-19, L17-20, L19-01, L19-02, L19-09, L18-03, L18-06, L18-09, L18-14 y L18-22.
 *
 * El tenant B tiene su propio contrato y, al final, NO debe haber cambiado.
 */
describe("CO-04 · liquidacion con gasto del propietario y honorarios del 6 %, de punta a punta", () => {
  let sw: SettlementsWorld;
  let c: Client;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  let baseline: Map<string, bigint>;

  let garcia: Person;
  let lopez: Person;
  let plomero: Person;
  let lease: TwoOwnerLease;
  let tercerosId: string;
  let operativoId: string;
  let installmentId: string;
  let paymentId: string;
  let expenseId: string;
  let settlementGarcia: string;
  let settlementLopez: string;
  let transferId: string;
  let labels: Map<string, string>;

  beforeAll(async () => {
    sw = await startSettlementsWorld();
    const { g } = sw;
    c = client(sw);
    await g.seedTenantB();
    bBefore = await g.snapshotB();
    g.at("2026-09-02T15:00:00Z");
    tercerosId = await createCashAccount(c, {
      name: "Banco de terceros CO-04",
      custody: "third_party",
    });
    operativoId = await createCashAccount(c, { name: "Banco operativo CO-04", custody: "own" });
    // Garcia con email (recibe el aviso de su liquidacion); Lopez sin email (L18-11: no hay envio).
    const owners = await createOwnersInOrder(
      c,
      { first: "Garcia", second: "Lopez" },
      { email: "garcia.co04@example.com" },
    );
    garcia = owners.first;
    lopez = owners.second;
    plomero = await createPerson(c, "Plomero Gomez", ["supplier"]);
    lease = await createTwoOwnerLease(sw, c, {
      owners,
      lesseeName: "Inquilino Perez",
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        startDate: "2026-09-01",
        endDate: "2028-08-31",
        baseRentAmount: 50_000_000,
        dueDay: 10,
        lateFeeDailyBp: 0,
        lateFeeDestination: "agency",
        adminFeeBp: 600,
      },
    });
    labels = new Map([
      [garcia.id, "Garcia"],
      [lopez.id, "Lopez"],
      [plomero.id, "plomero"],
      [lease.contractId, "contrato"],
      [tercerosId, "terceros"],
      [operativoId, "operativo"],
    ]);
    baseline = await allBalances(g);
  }, 300_000);
  afterAll(async () => {
    await sw?.close();
  });

  it("A · la cuota de septiembre sale el 2026-09-02 por 50.000.000 y acredita 2.2: Garcia 30.000.000, Lopez 20.000.000", async () => {
    const { g } = sw;
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0, tenantErrors: 0 });
    const [installment] = await g.installments(lease.contractId);
    installmentId = installment!.id;
    expect(installment).toMatchObject({
      periodMonth: "2026-09-01",
      dueDate: "2026-09-10",
      status: "issued",
      total: "50000000",
    });
    const expected = doc(
      ["1.4", "debit", 50_000_000, "contrato"],
      ["2.2", "credit", 30_000_000, "Garcia"],
      ["2.2", "credit", 20_000_000, "Lopez"],
    );
    expectDocumentBalanced(expected, "A");
    expect(await labeledEntries(g, `installment:${installmentId}:issue`, labels)).toEqual(expected);
  });

  it("B · cobro total el 2026-09-08 por 50.000.000: honorarios 1.800.000 y 1.200.000, netos 28.200.000 y 18.800.000", async () => {
    const { g } = sw;
    g.at("2026-09-08T15:00:00Z");
    const res = await pay(g, {
      contractId: lease.contractId,
      cashAccountId: tercerosId,
      method: "bank_transfer",
      amount: 50_000_000,
      receivedOn: "2026-09-08",
    });
    expect(res.status, res.text).toBe(201);
    const payment = parsePayment(res);
    paymentId = payment.id;
    expect(payment).toMatchObject({
      status: "posted",
      amount: 50_000_000,
      principalAmount: 50_000_000,
      lateFeeAmount: 0,
    });
    const shares = new Map(payment.ownerShares.map((s) => [s.owner.id, s]));
    expect(shares.get(garcia.id)).toMatchObject({
      kind: "collection",
      grossAmount: 30_000_000,
      lateFeeAmount: 0,
      feeAmount: 1_800_000,
      netAmount: 28_200_000,
      settlementId: null,
    });
    expect(shares.get(lopez.id)).toMatchObject({
      kind: "collection",
      grossAmount: 20_000_000,
      lateFeeAmount: 0,
      feeAmount: 1_200_000,
      netAmount: 18_800_000,
      settlementId: null,
    });
    const expected = doc(
      ["1.2", "debit", 50_000_000, "terceros"],
      ["1.4", "credit", 50_000_000, "contrato"],
      ["2.2", "debit", 30_000_000, "Garcia"],
      ["2.1", "credit", 28_200_000, "Garcia"],
      ["2.7", "credit", 1_800_000, "-"],
      ["2.2", "debit", 20_000_000, "Lopez"],
      ["2.1", "credit", 18_800_000, "Lopez"],
      ["2.7", "credit", 1_200_000, "-"],
    );
    expectDocumentBalanced(expected, "B");
    // H3 (corregido en el documento): el libro tiene UNA fila de `2.7` (3.000.000); `expected` conserva la apertura por propietario y se compara fusionada.
    const actual = await labeledEntries(g, `lease_payment:${paymentId}`, labels);
    expect(actual.filter((r) => r[0] === "2.7")).toEqual(doc(["2.7", "credit", 3_000_000, "-"]));
    expect(mergedByAccount(actual)).toEqual(mergedByAccount(expected));
    expect(await totalsByKey(g, `lease_payment:${paymentId}`)).toEqual({
      ARS: { debit: 100_000_000n, credit: 100_000_000n },
    });
  });

  it("C · el gasto del plomero (4.000.000, a cargo de los propietarios) se reconoce y se paga el 2026-09-12: partes 2.400.000 y 1.600.000", async () => {
    const { g } = sw;
    g.at("2026-09-12T15:00:00Z");
    const res = await c.post(
      "ownerA",
      `${MGMT}/expenses`,
      {
        chargedTo: "owner",
        propertyId: lease.propertyId,
        contractId: lease.contractId,
        supplierId: plomero.id,
        category: "repair",
        description: "Plomero · perdida",
        amount: 4_000_000,
        currency: "ARS",
        incurredOn: "2026-09-12",
        payNow: { cashAccountId: tercerosId, paidOn: "2026-09-12" },
      },
      true,
    );
    expect(res.status, res.text).toBe(201);
    const expense = parseExpense(res);
    expenseId = expense.id;
    expect(expense).toMatchObject({
      chargedTo: "owner",
      amount: 4_000_000,
      status: "paid",
      paidOn: "2026-09-12",
      reimbursement: null,
    });
    expect(expense.paidCashAccount?.id).toBe(tercerosId);
    const byOwner = new Map(expense.shares.map((s) => [s.owner.id, s.amount]));
    expect(byOwner.get(garcia.id)).toBe(2_400_000);
    expect(byOwner.get(lopez.id)).toBe(1_600_000);
    expect(expense.shares).toHaveLength(2);

    const register = doc(
      ["2.1", "debit", 2_400_000, "Garcia"],
      ["2.1", "debit", 1_600_000, "Lopez"],
      ["2.4", "credit", 4_000_000, "plomero"],
    );
    expectDocumentBalanced(register, "C · reconocimiento");
    expect(await labeledEntries(g, `expense:${expenseId}:register`, labels)).toEqual(register);
    const payEntries = doc(
      ["2.4", "debit", 4_000_000, "plomero"],
      ["1.2", "credit", 4_000_000, "terceros"],
    );
    expectDocumentBalanced(payEntries, "C · pago");
    expect(await labeledEntries(g, `expense:${expenseId}:pay`, labels)).toEqual(payEntries);
  });

  it("lo pendiente de Garcia al corte 2026-09-30: cobro 30.000.000 con honorarios 1.800.000 y gasto 2.400.000, neto estimado 25.800.000", async () => {
    sw.g.at("2026-09-30T15:00:00Z");
    const res = await c.get(
      "ownerA",
      `${MGMT}/owners/${garcia.id}/pending?currency=ARS&cutoffDate=2026-09-30`,
    );
    expect(res.status, res.text).toBe(200);
    const pending = res.body.data as {
      payments: { grossAmount: number; feeAmount: number; netAmount: number }[];
      expenses: { amount: number }[];
      estimatedNet: number;
      feesToWithdraw: number;
    };
    expect(pending.payments).toHaveLength(1);
    expect(pending.payments[0]).toMatchObject({
      grossAmount: 30_000_000,
      feeAmount: 1_800_000,
      netAmount: 28_200_000,
    });
    expect(pending.expenses.map((e) => e.amount)).toEqual([2_400_000]);
    expect(pending.estimatedNet).toBe(25_800_000);
  });

  it("liquidacion de Garcia: cobrado 30.000.000 - honorarios 1.800.000 - gasto 2.400.000 = neto 25.800.000", async () => {
    const res = await c.post("ownerA", `${MGMT}/settlements`, {
      ownerPersonId: garcia.id,
      currency: "ARS",
      cutoffDate: "2026-09-30",
    });
    expect(res.status, res.text).toBe(201);
    const draft = parseSettlement(res);
    settlementGarcia = draft.id;
    expect(draft).toMatchObject({
      status: "draft",
      number: null,
      hasPdf: false,
      netAmount: 25_800_000,
    });
    expect(draft.totals).toEqual({
      grossAmount: 30_000_000,
      lateFeeAmount: 0,
      feeAmount: 1_800_000,
      expenseAmount: 2_400_000,
      carryoverAmount: 0,
      netAmount: 25_800_000,
    });
    expect(draft.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["collection", 30_000_000],
      ["fee", -1_800_000],
      ["expense", -2_400_000],
    ]);
  });

  it("liquidacion de Lopez: 20.000.000 - 1.200.000 - 1.600.000 = 17.200.000; los dos netos suman 43.000.000 (430.000 pesos)", async () => {
    const res = await c.post("ownerA", `${MGMT}/settlements`, {
      ownerPersonId: lopez.id,
      currency: "ARS",
      cutoffDate: "2026-09-30",
    });
    expect(res.status, res.text).toBe(201);
    const draft = parseSettlement(res);
    settlementLopez = draft.id;
    expect(draft.totals).toEqual({
      grossAmount: 20_000_000,
      lateFeeAmount: 0,
      feeAmount: 1_200_000,
      expenseAmount: 1_600_000,
      carryoverAmount: 0,
      netAmount: 17_200_000,
    });
    expect(draft.lines.map((l) => [l.kind, l.amount])).toEqual([
      ["collection", 20_000_000],
      ["fee", -1_200_000],
      ["expense", -1_600_000],
    ]);
    const garciaDraft = parseSettlement(
      await c.get("ownerA", `${MGMT}/settlements/${settlementGarcia}`),
    );
    expect(garciaDraft.netAmount + draft.netAmount).toBe(43_000_000);
  });

  it("emitir: numeros correlativos, partes marcadas, PDF al centavo y un solo email (el de Garcia) con solo el id", async () => {
    const { g } = sw;
    const issuedG = parseSettlement(
      await c.post("ownerA", `${MGMT}/settlements/${settlementGarcia}/issue`),
    );
    const issuedL = parseSettlement(
      await c.post("adminA", `${MGMT}/settlements/${settlementLopez}/issue`),
    );
    expect(issuedG).toMatchObject({ status: "issued", hasPdf: true, issuedOn: "2026-09-30" });
    expect(issuedL).toMatchObject({ status: "issued", hasPdf: true });
    expect(issuedL.number).toBe((issuedG.number as number) + 1);

    // Las dos partes del cobro y las dos del gasto quedan marcadas con SU liquidacion (INV-12).
    const paymentShares = await g.q<{ ownerPersonId: string; settlementId: string }>(
      `SELECT "ownerPersonId","settlementId" FROM "PaymentOwnerShare" WHERE "paymentId" = $1`,
      [paymentId],
    );
    expect(new Map(paymentShares.map((s) => [s.ownerPersonId, s.settlementId]))).toEqual(
      new Map([
        [garcia.id, settlementGarcia],
        [lopez.id, settlementLopez],
      ]),
    );
    const expenseShares = await g.q<{ ownerPersonId: string; settlementId: string }>(
      `SELECT "ownerPersonId","settlementId" FROM "ExpenseOwnerShare" WHERE "expenseId" = $1`,
      [expenseId],
    );
    expect(new Map(expenseShares.map((s) => [s.ownerPersonId, s.settlementId]))).toEqual(
      new Map([
        [garcia.id, settlementGarcia],
        [lopez.id, settlementLopez],
      ]),
    );

    // Un solo email (el de Garcia; Lopez no tiene email: L18-11), con solo el id de la liquidacion.
    const emails = await g.q<{ payload: unknown }>(
      `SELECT "payload" FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'email' AND "payload"->>'template' = 'settlement_issued'`,
      [g.h.seed.a.id],
    );
    expect(emails.map((e) => e.payload)).toEqual([
      { template: "settlement_issued", settlementId: settlementGarcia },
    ]);

    // El PDF coincide al centavo con la liquidacion.
    const textG = await settlementPdfText(sw, settlementGarcia);
    for (const expected of [
      `Liquidación ${String(issuedG.number)}`,
      "$ 300.000,00",
      "-$ 18.000,00",
      "-$ 24.000,00",
      "Neto a transferir: $ 258.000,00",
    ]) {
      expect(textG, `PDF de Garcia: ${expected}`).toContain(expected);
    }
    const textL = await settlementPdfText(sw, settlementLopez);
    for (const expected of [
      "$ 200.000,00",
      "-$ 12.000,00",
      "-$ 16.000,00",
      "Neto a transferir: $ 172.000,00",
    ]) {
      expect(textL, `PDF de Lopez: ${expected}`).toContain(expected);
    }
  });

  it("D · pago de la liquidacion de Garcia (25.800.000) y de Lopez (17.200.000): Debe 2.1, Haber 1.2", async () => {
    const { g } = sw;
    const paidG = parseSettlement(
      await c.post(
        "ownerA",
        `${MGMT}/settlements/${settlementGarcia}/pay`,
        { cashAccountId: tercerosId, paidOn: "2026-09-30", reference: "TRF 0001" },
        true,
      ),
    );
    expect(paidG).toMatchObject({ status: "paid", paidOn: "2026-09-30", netAmount: 25_800_000 });
    expect(paidG.paidCashAccount?.id).toBe(tercerosId);
    const paidL = parseSettlement(
      await c.post(
        "adminA",
        `${MGMT}/settlements/${settlementLopez}/pay`,
        { cashAccountId: tercerosId, paidOn: "2026-09-30" },
        true,
      ),
    );
    expect(paidL).toMatchObject({ status: "paid", netAmount: 17_200_000 });

    const expectedG = doc(
      ["2.1", "debit", 25_800_000, "Garcia"],
      ["1.2", "credit", 25_800_000, "terceros"],
    );
    expectDocumentBalanced(expectedG, "D · Garcia");
    expect(await labeledEntries(g, `settlement:${settlementGarcia}:pay`, labels)).toEqual(
      expectedG,
    );
    const expectedL = doc(
      ["2.1", "debit", 17_200_000, "Lopez"],
      ["1.2", "credit", 17_200_000, "terceros"],
    );
    expectDocumentBalanced(expectedL, "D · Lopez");
    expect(await labeledEntries(g, `settlement:${settlementLopez}:pay`, labels)).toEqual(expectedL);

    // La cuenta corriente de cada propietario queda en 0: se rindio todo.
    expect((await ownerStatement(g, garcia.id)).payable).toBe(0);
    expect((await ownerStatement(g, lopez.id)).payable).toBe(0);
  });

  it("antes del retiro la cobertura de terceros es exacta: banco de terceros 3.000.000 = 2.7 3.000.000, retirable 3.000.000", async () => {
    const cov = await coverage(c);
    const mine = cov.cashAccounts.find((a) => a.id === tercerosId);
    expect(mine?.balance).toBe(3_000_000);
    // Los saldos del tenant A traen ademas lo sembrado: se mide el aporte del caso sobre la linea de base.
    expect(await normalBalance(sw.g, "1.2", "ARS", { cashAccountId: tercerosId })).toBe(3_000_000n);
    expect(delta(baseline, await allBalances(sw.g), "2.7")).toBe(3_000_000n);
    expect(cov.covered).toBe(true);
  });

  it("E · retiro de honorarios a la cuenta operativa (3.000.000): Debe 1.3 y 2.7, Haber 1.2 y 4.1", async () => {
    const { g } = sw;
    g.at("2026-10-01T15:00:00Z");
    const res = await c.post(
      "ownerA",
      `${MGMT}/cash/transfers`,
      {
        kind: "own_funds_withdrawal",
        fromCashAccountId: tercerosId,
        toCashAccountId: operativoId,
        amount: 3_000_000,
        feesRecognizedAmount: 3_000_000,
        occurredOn: "2026-10-01",
      },
      true,
    );
    expect(res.status, res.text).toBe(201);
    const transfer = parseTransfer(res);
    transferId = transfer.id;
    expect(transfer).toMatchObject({
      kind: "own_funds_withdrawal",
      amount: 3_000_000,
      feesRecognizedAmount: 3_000_000,
      ownFundsAmount: 0,
      status: "posted",
    });
    const expected = doc(
      ["1.3", "debit", 3_000_000, "operativo"],
      ["1.2", "credit", 3_000_000, "terceros"],
      ["2.7", "debit", 3_000_000, "-"],
      ["4.1", "credit", 3_000_000, "-"],
    );
    expectDocumentBalanced(expected, "E");
    expect(await labeledEntries(g, `cash_transfer:${transferId}`, labels)).toEqual(expected);
  });

  it("saldos finales del documento: terceros 0, operativo 3.000.000, 2.1 y 2.2 de ambos en 0, 2.7 en 0, 4.1 3.000.000; Debe = Haber", async () => {
    const { g } = sw;
    const after = await allBalances(g);
    const zero = 0n;
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: tercerosId })).toBe(zero);
    expect(await normalBalance(g, "1.3", "ARS", { cashAccountId: operativoId })).toBe(3_000_000n);
    expect(await normalBalance(g, "1.4", "ARS", { contractId: lease.contractId })).toBe(zero);
    for (const person of [garcia, lopez]) {
      expect(
        await normalBalance(g, "2.1", "ARS", { personId: person.id }),
        `2.1 ${person.name}`,
      ).toBe(zero);
      expect(
        await normalBalance(g, "2.2", "ARS", { personId: person.id }),
        `2.2 ${person.name}`,
      ).toBe(zero);
    }
    expect(await normalBalance(g, "2.4", "ARS", { personId: plomero.id })).toBe(zero);
    expect(delta(baseline, after, "2.7")).toBe(zero);
    expect(delta(baseline, after, "4.1")).toBe(3_000_000n);
    // Cobertura exacta tras el retiro: ni sobra ni falta.
    const cov = await coverage(c);
    expect(cov.covered).toBe(true);
    expect(cov.cashAccounts.find((a) => a.id === tercerosId)?.balance).toBe(0);
    // Control del documento: Σ debitos = Σ creditos en cada asiento del tenant.
    expect(await unbalancedTransactions(g)).toEqual([]);
    // El retiro no agrego nada al libro de B.
    expect((await entriesByKey(g, `cash_transfer:${transferId}`)).length).toBe(4);
  });

  it("SEC-30 · ni el outbox ni la auditoria ni el log de errores llevan nombres, emails ni la descripcion del gasto", async () => {
    const { g } = sw;
    const jobs = await g.q<{ type: string; payload: unknown }>(
      `SELECT "type","payload" FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"::text LIKE '%settlement%'`,
      [g.h.seed.a.id],
    );
    for (const job of jobs) {
      expect(Object.keys(job.payload as object).sort()).toEqual(["settlementId", "template"]);
    }
    for (const table of ["OutboxJob", "AuditLog", "ErrorLog"]) {
      const rows = await g.q<{ row: string }>(
        `SELECT to_jsonb(t)::text AS row FROM "${table}" t WHERE "tenantId" = $1`,
        [g.h.seed.a.id],
      );
      const text = rows.map((r) => r.row).join("\n");
      for (const needle of ["Garcia", "Lopez", "Plomero", "Inquilino", "perdida", "example.com"]) {
        expect(text, `${table} no debe llevar «${needle}»`).not.toContain(needle);
      }
    }
  });

  it("el tenant B no cambio", async () => {
    await sw.g.expectBUnchanged(bBefore);
  });
});
