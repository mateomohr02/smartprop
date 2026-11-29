import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GoldenWorld } from "../../test-utils/golden-world.js";
import {
  allBalances,
  cashBalance,
  delta,
  ledgerFootprint,
  normalBalance,
  parsePayment,
  pay,
  unbalancedTransactions,
} from "./payments-golden-kit.js";
import {
  MGMT,
  client,
  coverage,
  createCashAccount,
  doc,
  expectDocumentBalanced,
  labeledEntries,
  parseTransfer,
  startSettlementsWorld,
  type Client,
  type SettlementsWorld,
} from "./settlements-golden-kit.js";

/**
 * CASO DE ORO CO-03, RETIRO DE FONDOS PROPIOS (D47.6, `docs/gestion-casos-de-oro.md`, asiento E) de PUNTA A PUNTA por la API real: los dos
 * cobros de CO-03 (punitorios del 0,10 % diario a la inmobiliaria, honorarios del 6 %) y el retiro del 2026-09-01. Antes de retirar, la
 * cobertura de terceros deja 805.000 de fondos propios disponibles y 3.805.000 retirables; el retiro de 3.805.000 (3.000.000 de
 * honorarios + 805.000 de punitorios ya reconocidos) mueve `1.2 -> 1.3` y reconoce `2.7 -> 4.1`. Los limites (INV-07, O-61, FUN-24, SEC-40):
 * un centavo mas se rechaza sin cambiar nada, el admin no retira, el reintento no duplica y la reversa devuelve la plata a terceros. Los
 * importes son los del documento, escritos a mano. Ramas L18-22, L18-23, L18-24 y L22-13.
 */
describe("CO-03 · retiro de fondos propios (asiento E) y cobertura de terceros, de punta a punta", () => {
  let sw: SettlementsWorld;
  let c: Client;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  let baseline: Map<string, bigint>;
  let covBefore: Awaited<ReturnType<typeof coverage>>;
  let tercerosId: string;
  let operativoId: string;
  let propietarioId: string;
  let contractId: string;
  let labels: Map<string, string>;
  let transferId: string;
  const withdrawKey = `key-co03-retiro-0001`;

  const withdraw = (
    over: Record<string, unknown> = {},
    as: "ownerA" | "adminA" = "ownerA",
    key: string | true = withdrawKey,
  ) =>
    c.post(
      as,
      `${MGMT}/cash/transfers`,
      {
        kind: "own_funds_withdrawal",
        fromCashAccountId: tercerosId,
        toCashAccountId: operativoId,
        amount: 3_805_000,
        feesRecognizedAmount: 3_000_000,
        occurredOn: "2026-09-01",
        ...over,
      },
      key,
    );

  beforeAll(async () => {
    sw = await startSettlementsWorld();
    const { g } = sw;
    c = client(sw);
    await g.seedTenantB();
    bBefore = await g.snapshotB();
    g.at("2026-08-02T15:00:00Z");
    tercerosId = await createCashAccount(c, {
      name: "Banco de terceros CO-03",
      custody: "third_party",
    });
    operativoId = await createCashAccount(c, { name: "Banco operativo CO-03", custody: "own" });
    const created = await g.createActiveLease({
      ownerName: "Garcia",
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
    contractId = created.contractId;
    propietarioId = created.ownerPersonId;
    labels = new Map([
      [propietarioId, "Garcia"],
      [contractId, "contrato"],
      [tercerosId, "terceros"],
      [operativoId, "operativo"],
    ]);
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0, tenantErrors: 0 });
    baseline = await allBalances(g);
    covBefore = await coverage(c);
  }, 300_000);
  afterAll(async () => {
    await sw?.close();
  });

  it("los dos cobros de CO-03 (20.000.000 el 08-20 y 30.805.000 el 08-30) dejan 47.000.000 a Garcia, 3.000.000 de honorarios y 805.000 de punitorios", async () => {
    const { g } = sw;
    for (const [at, amount, receivedOn] of [
      ["2026-08-20T15:00:00Z", 20_000_000, "2026-08-20"],
      ["2026-08-30T15:00:00Z", 30_805_000, "2026-08-30"],
    ] as const) {
      g.at(at);
      const res = await pay(g, {
        contractId,
        cashAccountId: tercerosId,
        method: "bank_transfer",
        amount,
        receivedOn,
      });
      expect(res.status, res.text).toBe(201);
      expect(parsePayment(res).status).toBe("posted");
    }
    const after = await allBalances(g);
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: tercerosId })).toBe(50_805_000n);
    expect(await normalBalance(g, "2.1", "ARS", { personId: propietarioId })).toBe(47_000_000n);
    expect(delta(baseline, after, "2.7")).toBe(3_000_000n);
    expect(delta(baseline, after, "4.4")).toBe(805_000n);
  });

  it("antes de retirar: excedente de cobertura +805.000, honorarios por retirar 3.000.000, retirable 3.805.000", async () => {
    sw.g.at("2026-09-01T15:00:00Z");
    const now = await coverage(c);
    expect(now.thirdPartyCash - covBefore.thirdPartyCash).toBe(50_805_000);
    expect(now.liabilitiesTotal - covBefore.liabilitiesTotal).toBe(50_000_000);
    expect(now.surplus - covBefore.surplus).toBe(805_000);
    expect(now.feesToWithdraw - covBefore.feesToWithdraw).toBe(3_000_000);
    expect(now.withdrawable - covBefore.withdrawable).toBe(3_805_000);
    expect(now.covered).toBe(true);
    // 1.2 propio de la caja: 50.805.000 menos lo que paga 2.1 (47.000.000) y 2.7 (3.000.000) = 805.000 de fondos propios.
    expect(50_805_000 - (47_000_000 + 3_000_000)).toBe(805_000);
  });

  it("FUN-24 / SEC-40 · el retiro de un centavo mas que lo retirable se rechaza con 409 y no escribe nada", async () => {
    const { g } = sw;
    const limit = (await coverage(c)).withdrawable;
    const before = await ledgerFootprint(g);
    const balances = await allBalances(g);
    const transfers = async () =>
      (await g.q(`SELECT 1 FROM "CashTransfer" WHERE "tenantId" = $1`, [g.h.seed.a.id])).length;
    const transfersBefore = await transfers();
    const res = await withdraw(
      { amount: limit + 1, feesRecognizedAmount: 3_000_000 },
      "ownerA",
      true,
    );
    expect(res.status, res.text).toBe(409);
    expect(res.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
    expect(await ledgerFootprint(g)).toEqual(before);
    expect(await allBalances(g)).toEqual(balances);
    expect(await transfers()).toBe(transfersBefore);
  });

  it("los honorarios reconocidos no pueden superar lo que hay en 2.7: 3.000.001 se rechaza y no escribe nada", async () => {
    const { g } = sw;
    const before = await ledgerFootprint(g);
    const res = await withdraw(
      { amount: 3_805_000, feesRecognizedAmount: 3_000_001 },
      "ownerA",
      true,
    );
    expect([409, 422], res.text).toContain(res.status);
    expect(await ledgerFootprint(g)).toEqual(before);
  });

  it("solo el owner retira: el admin recibe 403 y no cambia nada", async () => {
    const { g } = sw;
    const before = await ledgerFootprint(g);
    const res = await withdraw({}, "adminA", true);
    expect(res.status, res.text).toBe(403);
    expect(await ledgerFootprint(g)).toEqual(before);
  });

  it("E · retiro del 2026-09-01 por 3.805.000 (3.000.000 de honorarios + 805.000 de punitorios): 1.3 y 2.7 al Debe, 1.2 y 4.1 al Haber", async () => {
    const { g } = sw;
    const res = await withdraw();
    expect(res.status, res.text).toBe(201);
    const transfer = parseTransfer(res);
    transferId = transfer.id;
    expect(transfer).toMatchObject({
      kind: "own_funds_withdrawal",
      amount: 3_805_000,
      feesRecognizedAmount: 3_000_000,
      ownFundsAmount: 805_000,
      occurredOn: "2026-09-01",
      status: "posted",
    });
    const expected = doc(
      ["1.3", "debit", 3_805_000, "operativo"],
      ["1.2", "credit", 3_805_000, "terceros"],
      ["2.7", "debit", 3_000_000, "-"],
      ["4.1", "credit", 3_000_000, "-"],
    );
    expectDocumentBalanced(expected, "E");
    expect(await labeledEntries(g, `cash_transfer:${transferId}`, labels)).toEqual(expected);
  });

  it("el reintento con la misma clave y el mismo cuerpo responde 200 con el mismo traspaso y no duplica el asiento", async () => {
    const { g } = sw;
    const before = await ledgerFootprint(g);
    const res = await withdraw();
    expect(res.status, res.text).toBe(200);
    expect(parseTransfer(res).id).toBe(transferId);
    expect(await ledgerFootprint(g)).toEqual(before);
    const otherBody = await withdraw({ amount: 3_804_999 });
    expect(otherBody.status, "la misma clave con otro cuerpo no es un reintento").toBe(409);
  });

  it("saldos finales del documento: terceros 47.000.000 = 2.1 de Garcia, operativo 3.805.000, 2.7 en 0, 4.1 3.000.000, 4.4 805.000", async () => {
    const { g } = sw;
    const after = await allBalances(g);
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: tercerosId })).toBe(47_000_000n);
    expect(await cashBalance(g, tercerosId)).toBe(47_000_000);
    expect(await normalBalance(g, "1.3", "ARS", { cashAccountId: operativoId })).toBe(3_805_000n);
    expect(await normalBalance(g, "1.4", "ARS", { contractId })).toBe(0n);
    expect(await normalBalance(g, "2.1", "ARS", { personId: propietarioId })).toBe(47_000_000n);
    expect(await normalBalance(g, "2.2", "ARS", { personId: propietarioId })).toBe(0n);
    expect(delta(baseline, after, "2.7")).toBe(0n);
    expect(delta(baseline, after, "4.1")).toBe(3_000_000n);
    expect(delta(baseline, after, "4.4")).toBe(805_000n);
    expect(await unbalancedTransactions(g)).toEqual([]);
    // Cobertura exacta: lo que habia antes de los cobros, ni un centavo mas ni menos (el retiro se llevo todo lo propio).
    const now = await coverage(c);
    expect(now.surplus - covBefore.surplus).toBe(0);
    expect(now.withdrawable - covBefore.withdrawable).toBe(0);
    expect(now.covered).toBe(true);
  });

  it("con el excedente en cero no se retira ni un centavo mas (O-61)", async () => {
    const { g } = sw;
    const before = await ledgerFootprint(g);
    const limit = (await coverage(c)).withdrawable;
    const res = await withdraw({ amount: limit + 1, feesRecognizedAmount: 0 }, "ownerA", true);
    expect(res.status, res.text).toBe(409);
    expect(res.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
    expect(await ledgerFootprint(g)).toEqual(before);
  });

  it("L22-13 · la reversa del retiro (solo owner) devuelve 3.805.000 a terceros y reinstala 2.7; el admin recibe 403", async () => {
    const { g } = sw;
    const denied = await c.post("adminA", `${MGMT}/cash/transfers/${transferId}/reverse`, {
      reasonCode: "entered_in_error",
    });
    expect(denied.status, denied.text).toBe(403);
    const before = await allBalances(g);
    const res = await c.post("ownerA", `${MGMT}/cash/transfers/${transferId}/reverse`, {
      reasonCode: "entered_in_error",
    });
    expect(res.status, res.text).toBe(200);
    expect(parseTransfer(res).status).toBe("reversed");
    const after = await allBalances(g);
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: tercerosId })).toBe(50_805_000n);
    expect(await normalBalance(g, "1.3", "ARS", { cashAccountId: operativoId })).toBe(0n);
    expect(delta(before, after, "2.7")).toBe(3_000_000n);
    expect(delta(before, after, "4.1")).toBe(-3_000_000n);
    expect(await unbalancedTransactions(g)).toEqual([]);
    // Repetir la reversa con el mismo motivo es un reintento; con otro motivo, 409.
    const retry = await c.post("ownerA", `${MGMT}/cash/transfers/${transferId}/reverse`, {
      reasonCode: "entered_in_error",
    });
    expect(retry.status, retry.text).toBe(200);
    const other = await c.post("ownerA", `${MGMT}/cash/transfers/${transferId}/reverse`, {
      reasonCode: "wrong_amount",
    });
    expect(other.status, other.text).toBe(409);
    expect(other.body.code).toBe("ALREADY_REVERSED");
  });

  it("el tenant B no cambio", async () => {
    await sw.g.expectBUnchanged(bBefore);
  });
});
