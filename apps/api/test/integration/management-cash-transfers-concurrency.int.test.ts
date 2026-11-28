import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement } from "./installments-fixtures.js";
import { seedCashAccount } from "./management-collections-fixtures.js";
import {
  co03Contract,
  countOf,
  coverageOf,
  newKey,
  parseTransfer,
  pay,
  payCo03,
  paymentBody,
  reversePayment,
  reverseTransfer,
  rows,
  transfer,
  transferBody,
  type Kit,
} from "./management-cash-transfers-fixtures.js";
import request from "supertest";

/**
 * Carreras de traspasos y cobertura (GM5-05, D47, O-40, O-61, INV-07): Postgres real, cada pedido en su propia transaccion. Nunca
 * debe haber un 500, un interbloqueo ni una cobertura negativa causada por un traspaso: dos retiros con la misma clave son uno; dos
 * con claves distintas que no caben juntos, uno y un 409; retiro y cobro o retiro y reversa de un cobro terminan siempre en un estado
 * valido; un traspaso y la baja de su caja de destino no dejan una caja inactiva con saldo; dos traspasos con las cajas cruzadas no
 * se esperan.
 */

describe("gestion · carreras de traspasos y cobertura (GM5-05)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let k: Kit;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    k = { h, w, app: h.build().app };
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    h.clock.set("2026-09-01T15:00:00Z");
  });

  const ownBank = () => seedCashAccount(h, "a", { kind: "bank", custody: "own" });
  const withdrawal = (from: string, to: string, over: Record<string, unknown> = {}) =>
    transferBody(from, to, {
      kind: "own_funds_withdrawal",
      amount: 3_805_000,
      feesRecognizedAmount: 3_000_000,
      ...over,
    });
  const sorted = (statuses: number[]) => [...statuses].sort((a, b) => a - b);

  /** Un cobro de 50.000.000 el 2026-08-05 (antes del vencimiento: sin punitorios, honorarios 3.000.000). Deja el reloj en ese dia. */
  async function cleanPayment(): Promise<{ cashId: string; paymentId: string }> {
    const c = await co03Contract(h);
    h.clock.set("2026-08-05T15:00:00Z");
    const res = await pay(
      k,
      "ownerA",
      paymentBody(c, { amount: 50_000_000, receivedOn: "2026-08-05" }),
    ).expect(201);
    return { cashId: c.cashId, paymentId: (res.body as { data: { id: string } }).data.id };
  }

  it("dos retiros simultaneos con la misma clave: un solo traspaso y un solo asiento (201 y 200)", async () => {
    const c = await co03Contract(h);
    await payCo03(k, c);
    const own = await ownBank();
    const key = newKey();
    const body = withdrawal(c.cashId, own);
    const txs = await countOf(h, "LedgerTransaction");

    const results = await Promise.all([
      transfer(k, "ownerA", body, key),
      transfer(k, "ownerA", body, key),
    ]);
    expect(sorted(results.map((r) => r.status))).toEqual([200, 201]);
    expect(parseTransfer(results[0]!).id).toBe(parseTransfer(results[1]!).id);
    expect(await countOf(h, "CashTransfer", `"idempotencyKey" = $1`, [key])).toBe(1);
    expect(await countOf(h, "LedgerTransaction")).toBe(txs + 1);
    expect((await coverageOf(k)).covered).toBe(true);
  });

  it("dos retiros con claves distintas que no caben juntos: uno se hace y el otro da 409; la cobertura nunca queda negativa (varias rondas)", async () => {
    for (let round = 0; round < 3; round += 1) {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const own = await ownBank();
      const before = await coverageOf(k);
      const max = before.withdrawable;
      // Cada retiro pide TODO lo retirable: el segundo ve los honorarios en cero y el excedente agotado.
      const body = (amount: number) =>
        withdrawal(c.cashId, own, {
          amount,
          feesRecognizedAmount: before.feesToWithdraw,
        });

      const results = await Promise.all([
        transfer(k, "ownerA", body(max)),
        transfer(k, "ownerA", body(max)),
      ]);
      expect(sorted(results.map((r) => r.status))).toEqual([201, 409]);
      const loser = results.find((r) => r.status === 409)!;
      expect(loser.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      const after = await coverageOf(k);
      expect(after.covered).toBe(true);
      expect(after.surplus).toBeGreaterThanOrEqual(0);
      expect(after.surplus).toBe(0);
      h.clock.set("2026-09-01T15:00:00Z");
    }
  });

  it("un retiro y un cobro simultaneos: los dos se hacen y la cobertura queda cubierta", async () => {
    const c = await co03Contract(h);
    await payCo03(k, c);
    const own = await ownBank();
    const c2 = await co03Contract(h);
    h.clock.set("2026-09-01T15:00:00Z");
    const max = (await coverageOf(k)).withdrawable;

    const [out, payment] = await Promise.all([
      transfer(
        k,
        "ownerA",
        withdrawal(c.cashId, own, { amount: max, feesRecognizedAmount: 3_000_000 }),
      ),
      pay(k, "adminA", paymentBody(c2, { amount: 10_000_000, receivedOn: "2026-09-01" })),
    ]);
    expect(out.status).toBe(201);
    expect(payment.status).toBe(201);
    const after = await coverageOf(k);
    expect(after.covered).toBe(true);
    expect(after.surplus).toBeGreaterThanOrEqual(0);
  });

  it("un retiro y la reversa (del admin) del cobro que lo respalda, simultaneos: uno se hace y el otro da 409; nunca queda sin cobertura (varias rondas)", async () => {
    for (let round = 0; round < 4; round += 1) {
      const { cashId, paymentId } = await cleanPayment();
      const own = await ownBank();
      const baseline = await coverageOf(k);
      expect(baseline.feesToWithdraw).toBeGreaterThanOrEqual(3_000_000);

      const [out, reversal] = await Promise.all([
        transfer(
          k,
          "ownerA",
          withdrawal(cashId, own, {
            amount: 3_000_000,
            feesRecognizedAmount: 3_000_000,
            occurredOn: "2026-08-05",
          }),
        ),
        reversePayment(k, "adminA", paymentId),
      ]);
      // Gana uno: el retiro (y la reversa del admin, que romperia la cobertura, da 409) o la reversa (y el retiro ya no tiene 2.7).
      const outcome = [out.status, reversal.status].join("/");
      expect(["201/409", "409/200"], outcome).toContain(outcome);
      if (out.status === 409) expect(out.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      if (reversal.status === 409)
        expect(reversal.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      const after = await coverageOf(k);
      expect(after.covered, outcome).toBe(true);
      expect(after.surplus, outcome).toBeGreaterThanOrEqual(0);
      // Estado coherente con el ganador.
      const status = (
        await rows<{ status: string }>(h, `SELECT "status" FROM "LeasePayment" WHERE "id" = $1`, [
          paymentId,
        ])
      )[0]!.status;
      expect(status).toBe(out.status === 201 ? "posted" : "reversed");
    }
  });

  it("un traspaso y la baja de su caja de destino, simultaneos: nunca queda una caja inactiva con saldo (varias rondas)", async () => {
    const c = await co03Contract(h);
    await payCo03(k, c);
    for (let round = 0; round < 4; round += 1) {
      const dest = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const [moved, closed] = await Promise.all([
        transfer(k, "ownerA", transferBody(c.cashId, dest, { amount: 1_000 })),
        request(k.app)
          .put(`/api/v1/management/cash-accounts/${dest}`)
          .set(w.as("adminA"))
          .send({ isActive: false }),
      ]);
      const outcome = [moved.status, closed.status].join("/");
      // El traspaso entra primero (la baja ve el saldo y da 409) o la baja entra primero (el traspaso ve la caja inactiva: 422).
      expect(["201/409", "422/200"], outcome).toContain(outcome);
      if (moved.status === 422) expect(moved.body.code).toBe("ACCOUNT_INACTIVE");
      const [box] = await rows<{ isActive: boolean }>(
        h,
        `SELECT "isActive" FROM "CashAccount" WHERE "id" = $1`,
        [dest],
      );
      const [balance] = await rows<{ balance: string }>(
        h,
        `SELECT COALESCE(sum(b."balance"), 0)::text AS balance FROM "LedgerAccount" a
           JOIN "LedgerBalance" b ON b."accountId" = a."id" WHERE a."cashAccountId" = $1`,
        [dest],
      );
      if (!box!.isActive) expect(balance!.balance, outcome).toBe("0");
      expect(balance!.balance, outcome).toBe(moved.status === 201 ? "1000" : "0");
    }
  });

  it("dos traspasos con las cajas cruzadas (A a B y B a A) terminan sin interbloqueo", async () => {
    const c = await co03Contract(h);
    await payCo03(k, c);
    const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
    await transfer(k, "ownerA", transferBody(c.cashId, other, { amount: 5_000_000 })).expect(201);
    for (let round = 0; round < 4; round += 1) {
      const results = await Promise.all([
        transfer(k, "ownerA", transferBody(c.cashId, other, { amount: 10 })),
        transfer(k, "adminA", transferBody(other, c.cashId, { amount: 10 })),
      ]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
    }
  });

  it("dos reversas simultaneas del mismo traspaso: una sola reversa (mismo motivo 200 y 200; otro motivo 200 y 409)", async () => {
    const c = await co03Contract(h);
    await payCo03(k, c);
    const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
    const make = async () =>
      parseTransfer(
        await transfer(k, "ownerA", transferBody(c.cashId, other, { amount: 1_000 })).expect(201),
      );
    const same = await make();
    const sameResults = await Promise.all([
      reverseTransfer(k, "ownerA", same.id),
      reverseTransfer(k, "ownerA", same.id),
    ]);
    expect(sameResults.map((r) => r.status)).toEqual([200, 200]);
    expect(
      await countOf(h, "LedgerTransaction", `"idempotencyKey" = $1`, [
        `cash_transfer:${same.id}:reversal`,
      ]),
    ).toBe(1);

    const diff = await make();
    const mixed = await Promise.all([
      reverseTransfer(k, "ownerA", diff.id, { reasonCode: "wrong_amount" }),
      reverseTransfer(k, "ownerA", diff.id, { reasonCode: "duplicate" }),
    ]);
    expect(sorted(mixed.map((r) => r.status))).toEqual([200, 409]);
    expect(await countOf(h, "LedgerTransaction", `"kind" = 'reversal'`)).toBe(2);
  });
});
