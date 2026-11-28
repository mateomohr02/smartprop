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
 * CASO DE ORO CO-05 (D47.6, `docs/gestion-casos-de-oro.md`) · contrato en USD con deposito en garantia, de PUNTA A PUNTA por la API real:
 * deposito recibido al activar (asiento F), cuota de junio de 2026 (asiento A), el rechazo del cobro con una caja en pesos (L17-06: no
 * se crea nada), el cobro total en USD con honorarios de 7 % (asiento B) y, al fin del contrato, la devolucion del deposito SIN actualizar
 * con 65.000 al inquilino y 15.000 de danos al propietario (asiento F). Una cuenta es de una sola moneda: ninguna cuenta en pesos se mueve.
 * DOS tenants (B no cambia). Los importes (centavos de dolar) son los del documento, escritos a mano. Cubre FUN-26, SEC-41 y las ramas
 * L14-15, L17-11 y L17-06.
 *
 * Fuera de esta prueba (son de GM5): el asiento D, el pago de las liquidaciones de la cuota (74.400) y de los danos (15.000). Antes de
 * pagarlas, el documento deja en `1.2` USD 95.000 = `2.1` 89.400 + `2.7` 5.600; al pagarlas, `1.2` queda en 5.600, igual a `2.7`.
 */
describe("CO-05 · contrato en USD con deposito en garantia, de punta a punta", () => {
  let g: GoldenWorld;
  let lease: CreatedLease;
  let usdCash: string;
  let arsCash: string;
  let installmentId: string;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  let baseline: Map<string, bigint>;
  const scope = () => ({
    contractId: lease.contractId,
    ownerPersonId: lease.ownerPersonId,
    cashAccountId: usdCash,
    currency: "USD",
  });
  const detail = async () => {
    const res = await request(g.app)
      .get(`${MGMT}/contracts/${lease.contractId}`)
      .set(g.as("ownerA"));
    expect(res.status, res.text).toBe(200);
    return res.body.data as { depositStatus: string; depositAmount: number; currency: string };
  };

  beforeAll(async () => {
    g = await startGoldenWorld();
    await g.seedTenantB();
    bBefore = await g.snapshotB();
    g.at("2026-05-28T15:00:00Z");
    usdCash = await createCash(g, { name: "Banco de terceros USD", currency: "USD" });
    arsCash = await createCash(g, { name: "Banco de terceros ARS", currency: "ARS" });
    baseline = await allBalances(g);
    lease = await createLease(g, {
      ownerName: "García",
      lesseeName: "Inquilino Dolar",
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        currency: "USD",
        startDate: "2026-06-01",
        endDate: "2028-05-31",
        baseRentAmount: 80_000,
        dueDay: 5,
        lateFeeDailyBp: 0,
        adminFeeBp: 700,
        depositAmount: 80_000,
      },
      activate: { deposit: { cashAccountId: usdCash, receivedOn: "2026-05-28" } },
    });
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  it("F · el deposito de US$ 800,00 se recibe al activar el 2026-05-28: 1.2 USD contra 2.3 USD del contrato", async () => {
    expect(await detail()).toMatchObject({
      depositStatus: "held",
      depositAmount: 80_000,
      currency: "USD",
    });
    const key = `deposit:${lease.contractId}:received`;
    expectEntries(
      await entriesByKey(g, key),
      [
        ["1.2", "debit", 80_000],
        ["2.3", "credit", 80_000],
      ],
      scope(),
      "F · deposito recibido",
    );
    expect(await totalsByKey(g, key)).toEqual({ USD: { debit: 80_000n, credit: 80_000n } });
    expect(await normalBalance(g, "2.3", "USD", { contractId: lease.contractId })).toBe(80_000n);
  });

  it("A · la cuota de junio de 2026 sale por US$ 800,00 (80.000) con su asiento en USD", async () => {
    g.at("2026-06-02T15:00:00Z");
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0 });
    const [installment] = await g.installments(lease.contractId);
    installmentId = installment!.id;
    expect(installment).toMatchObject({
      periodMonth: "2026-06-01",
      dueDate: "2026-06-05",
      status: "issued",
      total: "80000",
    });
    expectEntries(
      await entriesByKey(g, `installment:${installmentId}:issue`),
      [
        ["1.4", "debit", 80_000],
        ["2.2", "credit", 80_000],
      ],
      scope(),
      "A · cuota de junio",
    );
  });

  it("L17-06: un cobro con una caja en pesos es 422 CURRENCY_MISMATCH y no crea ningun asiento ni recibo", async () => {
    g.at("2026-06-04T15:00:00Z");
    const before = await ledgerFootprint(g);
    const balancesBefore = await allBalances(g);
    const res = await pay(g, {
      contractId: lease.contractId,
      cashAccountId: arsCash,
      method: "bank_transfer",
      amount: 80_000,
      receivedOn: "2026-06-04",
    });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("CURRENCY_MISMATCH");
    expect(await ledgerFootprint(g), "ni cobro, ni asiento, ni recibo").toEqual(before);
    expect(await allBalances(g)).toEqual(balancesBefore);
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "issued",
      paidAmount: "0",
    });
  });

  it("B · el cobro total en USD del 2026-06-04: honorarios 5.600 (7 %) y neto 74.400 para Garcia", async () => {
    const res = await pay(g, {
      contractId: lease.contractId,
      cashAccountId: usdCash,
      method: "bank_transfer",
      amount: 80_000,
      receivedOn: "2026-06-04",
    });
    expect(res.status, res.text).toBe(201);
    const dto = parsePayment(res);
    expect(dto).toMatchObject({
      currency: "USD",
      status: "posted",
      amount: 80_000,
      principalAmount: 80_000,
      lateFeeAmount: 0,
    });
    expect(dto.ownerShares).toHaveLength(1);
    expect(dto.ownerShares[0]).toMatchObject({
      grossAmount: 80_000,
      lateFeeAmount: 0,
      feeAmount: 5_600,
      netAmount: 74_400,
    });
    expectEntries(
      await entriesByKey(g, `lease_payment:${dto.id}`),
      [
        ["1.2", "debit", 80_000],
        ["1.4", "credit", 80_000],
        ["2.2", "debit", 80_000],
        ["2.1", "credit", 74_400],
        ["2.7", "credit", 5_600],
      ],
      scope(),
      "B · cobro en USD",
    );
    expect(await totalsByKey(g, `lease_payment:${dto.id}`)).toEqual({
      USD: { debit: 160_000n, credit: 160_000n },
    });
    expect(await installmentState(g, installmentId)).toMatchObject({
      status: "paid",
      paidAmount: "80000",
    });
  });

  it("fin del contrato (2028-05-31): el deposito NO se actualizo y se devuelven 65.000 al inquilino y 15.000 de danos al propietario (asiento F)", async () => {
    g.at("2028-05-31T15:00:00Z");
    // D47.6: durante el contrato el deposito sigue siendo US$ 800,00.
    expect(await detail()).toMatchObject({ depositStatus: "held", depositAmount: 80_000 });
    const res = await request(g.app)
      .post(`${MGMT}/contracts/${lease.contractId}/deposit/return`)
      .set(g.as("ownerA"))
      .set("Idempotency-Key", `key-return-${lease.contractId}`)
      .send({
        cashAccountId: usdCash,
        returnedOn: "2028-05-31",
        toLesseeAmount: 65_000,
        toOwnersAmount: 15_000,
      });
    expect(res.status, res.text).toBe(200);
    expect(res.body.data).toMatchObject({ depositStatus: "returned", depositAmount: 80_000 });
    const key = `deposit:${lease.contractId}:returned`;
    expectEntries(
      await entriesByKey(g, key),
      [
        ["2.3", "debit", 80_000],
        ["1.2", "credit", 65_000],
        ["2.1", "credit", 15_000],
      ],
      scope(),
      "F · devolucion con danos al propietario",
    );
    expect(await totalsByKey(g, key)).toEqual({ USD: { debit: 80_000n, credit: 80_000n } });
  });

  it("saldos en USD (antes del asiento D de GM5): 1.2 95.000 = 2.1 89.400 + 2.7 5.600; 2.3, 1.4 y 2.2 en 0; la cobertura de terceros es exacta", async () => {
    expect(await normalBalance(g, "1.2", "USD", { cashAccountId: usdCash })).toBe(95_000n);
    expect(await cashBalance(g, usdCash)).toBe(95_000);
    expect(await normalBalance(g, "1.4", "USD", { contractId: lease.contractId })).toBe(0n);
    expect(await normalBalance(g, "2.2", "USD", { personId: lease.ownerPersonId })).toBe(0n);
    expect(await normalBalance(g, "2.3", "USD", { contractId: lease.contractId })).toBe(0n);
    expect(await normalBalance(g, "2.1", "USD", { personId: lease.ownerPersonId })).toBe(89_400n);
    const after = await allBalances(g);
    expect(delta(baseline, after, "2.7", "USD")).toBe(5_600n);
    // Despues de pagar la liquidacion de la cuota (74.400) y la de los danos (15.000): 95.000 - 89.400 = 5.600 = honorarios por retirar.
    expect(95_000n - (74_400n + 15_000n)).toBe(5_600n);
    expect(await unbalancedTransactions(g), "cada asiento cuadra en su moneda").toEqual([]);
  });

  it("nunca se mezclan monedas: todas las cuentas en pesos quedan exactamente como estaban", async () => {
    const after = await allBalances(g);
    const arsChanges = [...new Set([...after.keys(), ...baseline.keys()])]
      .filter((key) => key.endsWith(":ARS"))
      .filter((key) => (after.get(key) ?? 0n) !== (baseline.get(key) ?? 0n));
    expect(arsChanges).toEqual([]);
    expect(await cashBalance(g, arsCash)).toBe(0);
    const mixed = await g.q<{ id: string }>(
      `SELECT t."id" FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
         JOIN "LedgerAccount" a ON a."id" = e."accountId"
        WHERE t."tenantId" = $1 AND a."contractId" = $2 AND e."currency" <> 'USD'`,
      [g.h.seed.a.id, lease.contractId],
    );
    expect(mixed).toEqual([]);
  });

  it("cuenta corriente: el inquilino queda en USD sin deuda y el propietario tiene USD 89.400 a su favor y nada en pesos", async () => {
    const tenant = await lesseeStatement(g, lease.contractId);
    expect(tenant).toMatchObject({ currency: "USD", balanceDue: 0 });
    expect(statementRows(tenant.sections[0]!.lines).map((r) => [r[1], r[2], r[3]])).toEqual([
      ["debit", 80_000, 80_000],
      ["credit", 80_000, 0],
    ]);
    const usd = await ownerStatement(g, lease.ownerPersonId, "USD");
    expect(usd).toMatchObject({ currency: "USD", payable: 89_400 });
    const ars = await ownerStatement(g, lease.ownerPersonId, "ARS");
    expect(ars).toMatchObject({ currency: "ARS", payable: 0, sections: [] });
  });

  it("aislamiento: el tenant B no cambio en todo el caso", async () => {
    await g.expectBUnchanged(bBefore);
  });
});
