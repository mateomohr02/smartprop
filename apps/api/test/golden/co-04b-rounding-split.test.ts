import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GoldenWorld } from "../../test-utils/golden-world.js";
import {
  allBalances,
  delta,
  normalBalance,
  parsePayment,
  pay,
  unbalancedTransactions,
} from "./payments-golden-kit.js";
import {
  MGMT,
  client,
  createCashAccount,
  createOwnersInOrder,
  createTwoOwnerLease,
  doc,
  expectDocumentBalanced,
  labeledEntries,
  mergedByAccount,
  parseSettlement,
  startSettlementsWorld,
  type Client,
  type Person,
  type SettlementsWorld,
  type TwoOwnerLease,
} from "./settlements-golden-kit.js";

/**
 * CASO DE ORO CO-04b (D47.6, `docs/gestion-casos-de-oro.md`) · reparto con redondeo, de punta a punta por la API real: alquiler de
 * 33.333.333 ($ 333.333,33) con los mismos porcentajes 60/40. Reparto Garcia 19.999.999 y Lopez 13.333.334; honorarios 1.200.000 y
 * 800.000; netos 18.799.999 y 12.533.334; la cuota y el cobro usan la misma division: ningun centavo suelto en `2.2`. Los importes son
 * los del documento, escritos a mano. Cubre FUN-22 y O-43/O-56.
 */
describe("CO-04b · reparto con redondeo 33.333.333 al 60/40, de punta a punta", () => {
  let sw: SettlementsWorld;
  let c: Client;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  let baseline: Map<string, bigint>;
  let garcia: Person;
  let lopez: Person;
  let lease: TwoOwnerLease;
  let tercerosId: string;
  let labels: Map<string, string>;

  beforeAll(async () => {
    sw = await startSettlementsWorld();
    c = client(sw);
    await sw.g.seedTenantB();
    bBefore = await sw.g.snapshotB();
    sw.g.at("2026-09-02T15:00:00Z");
    tercerosId = await createCashAccount(c, {
      name: "Banco de terceros CO-04b",
      custody: "third_party",
    });
    const owners = await createOwnersInOrder(c, { first: "Garcia", second: "Lopez" });
    garcia = owners.first;
    lopez = owners.second;
    lease = await createTwoOwnerLease(sw, c, {
      owners,
      lesseeName: "Inquilino Perez",
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        startDate: "2026-09-01",
        endDate: "2028-08-31",
        baseRentAmount: 33_333_333,
        dueDay: 10,
        lateFeeDailyBp: 0,
        lateFeeDestination: "agency",
        adminFeeBp: 600,
      },
    });
    labels = new Map([
      [garcia.id, "Garcia"],
      [lopez.id, "Lopez"],
      [lease.contractId, "contrato"],
      [tercerosId, "terceros"],
    ]);
    baseline = await allBalances(sw.g);
  }, 300_000);
  afterAll(async () => {
    await sw?.close();
  });

  it("la cuota y el cobro usan la misma division: Garcia 19.999.999 y Lopez 13.333.334, y 2.2 de ambos cierra en 0", async () => {
    const { g } = sw;
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0, tenantErrors: 0 });
    const [installment] = await g.installments(lease.contractId);
    expect(installment).toMatchObject({ total: "33333333", status: "issued" });
    const issue = doc(
      ["1.4", "debit", 33_333_333, "contrato"],
      ["2.2", "credit", 19_999_999, "Garcia"],
      ["2.2", "credit", 13_333_334, "Lopez"],
    );
    expectDocumentBalanced(issue, "A");
    expect(await labeledEntries(g, `installment:${installment!.id}:issue`, labels)).toEqual(issue);

    g.at("2026-09-08T15:00:00Z");
    const res = await pay(g, {
      contractId: lease.contractId,
      cashAccountId: tercerosId,
      method: "bank_transfer",
      amount: 33_333_333,
      receivedOn: "2026-09-08",
    });
    expect(res.status, res.text).toBe(201);
    const payment = parsePayment(res);
    const shares = new Map(payment.ownerShares.map((s) => [s.owner.id, s]));
    expect(shares.get(garcia.id)).toMatchObject({
      grossAmount: 19_999_999,
      feeAmount: 1_200_000,
      netAmount: 18_799_999,
    });
    expect(shares.get(lopez.id)).toMatchObject({
      grossAmount: 13_333_334,
      feeAmount: 800_000,
      netAmount: 12_533_334,
    });
    const expected = doc(
      ["1.2", "debit", 33_333_333, "terceros"],
      ["1.4", "credit", 33_333_333, "contrato"],
      ["2.2", "debit", 19_999_999, "Garcia"],
      ["2.1", "credit", 18_799_999, "Garcia"],
      ["2.7", "credit", 1_200_000, "-"],
      ["2.2", "debit", 13_333_334, "Lopez"],
      ["2.1", "credit", 12_533_334, "Lopez"],
      ["2.7", "credit", 800_000, "-"],
    );
    expectDocumentBalanced(expected, "B");
    // H3 (corregido en el documento): una sola fila de 2.7 con la suma (2.000.000); `expected` abre por propietario y se compara fusionada.
    const actual = await labeledEntries(g, `lease_payment:${payment.id}`, labels);
    expect(actual.filter((r) => r[0] === "2.7")).toEqual(doc(["2.7", "credit", 2_000_000, "-"]));
    expect(mergedByAccount(actual)).toEqual(mergedByAccount(expected));
    expect(await normalBalance(g, "2.2", "ARS", { personId: garcia.id })).toBe(0n);
    expect(await normalBalance(g, "2.2", "ARS", { personId: lopez.id })).toBe(0n);
    expect(await normalBalance(g, "1.4", "ARS", { contractId: lease.contractId })).toBe(0n);
    expect(delta(baseline, await allBalances(g), "2.7")).toBe(2_000_000n);
  });

  it("netos 18.799.999 y 12.533.334; netos + honorarios = 33.333.333; pagadas, el banco de terceros queda en los 2.000.000 de honorarios", async () => {
    const { g } = sw;
    g.at("2026-09-30T15:00:00Z");
    const nets: number[] = [];
    for (const owner of [garcia, lopez]) {
      const draft = parseSettlement(
        await c.post("ownerA", `${MGMT}/settlements`, {
          ownerPersonId: owner.id,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }),
      );
      nets.push(draft.netAmount);
      const issued = parseSettlement(
        await c.post("ownerA", `${MGMT}/settlements/${draft.id}/issue`),
      );
      expect(issued.status).toBe("issued");
      const paid = parseSettlement(
        await c.post(
          "ownerA",
          `${MGMT}/settlements/${draft.id}/pay`,
          { cashAccountId: tercerosId, paidOn: "2026-09-30" },
          true,
        ),
      );
      expect(paid.status).toBe("paid");
    }
    expect(nets).toEqual([18_799_999, 12_533_334]);
    expect(nets[0]! + nets[1]! + 2_000_000).toBe(33_333_333);
    expect(await normalBalance(g, "1.2", "ARS", { cashAccountId: tercerosId })).toBe(2_000_000n);
    expect(await normalBalance(g, "2.1", "ARS", { personId: garcia.id })).toBe(0n);
    expect(await normalBalance(g, "2.1", "ARS", { personId: lopez.id })).toBe(0n);
    expect(await unbalancedTransactions(g)).toEqual([]);
  });

  it("el tenant B no cambio", async () => {
    await sw.g.expectBUnchanged(bBefore);
  });
});
