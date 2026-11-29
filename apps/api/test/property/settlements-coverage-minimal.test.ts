import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MGMT,
  client,
  coverage,
  createCashAccount,
  createPerson,
  parseExpense,
  startSettlementsWorld,
  type Client,
  type SettlementsWorld,
} from "../golden/settlements-golden-kit.js";
import { parsePayment, pay } from "../golden/payments-golden-kit.js";
import { fundCash } from "../integration/management-expenses-fixtures.js";

/**
 * REGLA O-66 (antes hallazgo GM5-11-H1, INV-07 contra L19-13). Un propietario con 47.000.000 en `2.1` (el cobro de CO-03: 50.000.000
 * de alquiler y 3.000.000 de honorarios en `2.7`), una caja de terceros con 50.000.000 y la cobertura exacta (excedente 0):
 *
 *  - un gasto de exactamente 47.000.000 a cargo del propietario NO cambia la cobertura (`2.1` baja 47.000.000 y `2.4` sube lo mismo);
 *  - un gasto de UN CENTAVO mas (47.000.001): `2.1` queda en -1 (un saldo negativo no libera fondos de nadie), `2.4` sube 47.000.001 y la
 *    cobertura queda en -1.
 *
 * Segun O-66 el alta NO se frena para ningun rol (201), y como la cobertura queda negativa se abre exactamente una alerta
 * `coverage_deficit` (una por moneda), tambien cuando lo hace el admin.
 */
describe("INV-07 · reconocer un gasto que supera el saldo 2.1 del propietario (O-66)", () => {
  let sw: SettlementsWorld;
  let c: Client;
  let tercerosId: string;
  let propertyId: string;
  let contractId: string;
  let supplierId: string;

  const expenseBody = (amount: number, description: string) => ({
    chargedTo: "owner",
    propertyId,
    contractId,
    supplierId,
    category: "repair",
    description,
    amount,
    currency: "ARS",
    incurredOn: "2026-08-25",
  });

  beforeAll(async () => {
    sw = await startSettlementsWorld();
    const { g } = sw;
    c = client(sw);
    g.at("2026-08-02T15:00:00Z");
    tercerosId = await createCashAccount(c, {
      name: "Banco de terceros H1",
      custody: "third_party",
    });
    // La siembra comun deja pasivos de terceros sin caja: se fondea para partir de una cobertura exacta.
    const base = await coverage(c);
    if (base.surplus < 0) await fundCash(g.h, "a", tercerosId, -base.surplus);
    const lease = await g.createActiveLease({
      ownerName: "Garcia H1",
      lesseeName: "Inquilino H1",
      contract: {
        regime: "dnu70_2023",
        indexType: "none",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRentAmount: 50_000_000,
        dueDay: 10,
        adminFeeBp: 600,
      },
    });
    contractId = lease.contractId;
    propertyId = lease.propertyId;
    supplierId = (await createPerson(c, "Plomero H1", ["supplier"])).id;
    expect(await g.generate()).toMatchObject({ issued: 1 });
    g.at("2026-08-25T15:00:00Z");
    const cobro = await pay(g, {
      contractId,
      cashAccountId: tercerosId,
      method: "bank_transfer",
      amount: 50_000_000,
      receivedOn: "2026-08-25",
    });
    expect(cobro.status, cobro.text).toBe(201);
    expect(parsePayment(cobro).ownerShares[0]).toMatchObject({ netAmount: 47_000_000 });
  }, 300_000);
  afterAll(async () => {
    await sw?.close();
  });

  it("control · un gasto de exactamente el saldo del propietario (47.000.000) no cambia la cobertura", async () => {
    const before = await coverage(c);
    expect(before.surplus).toBeGreaterThanOrEqual(0);
    const res = await c.post(
      "adminA",
      `${MGMT}/expenses`,
      expenseBody(47_000_000, "Control"),
      true,
    );
    expect(res.status, res.text).toBe(201);
    expect(parseExpense(res).shares.map((s) => s.amount)).toEqual([47_000_000]);
    const after = await coverage(c);
    expect(after.surplus).toBe(before.surplus);
  });

  const openDeficitAlerts = async (): Promise<number> =>
    (
      await sw.g.q(
        `SELECT 1 FROM "Alert" WHERE "tenantId" = $1 AND "type" = 'coverage_deficit' AND "status" = 'open'`,
        [sw.g.h.seed.a.id],
      )
    ).length;

  it("O-66 · el ADMIN reconoce un gasto que supera en un centavo el excedente: 201, cobertura -1 y UNA alerta coverage_deficit abierta", async () => {
    const before = await coverage(c);
    expect(await openDeficitAlerts()).toBe(0);
    // El saldo del propietario ya es 0 (control): el gasto entero engorda `2.4` y no libera nada en `2.1`.
    const res = await c.post(
      "adminA",
      `${MGMT}/expenses`,
      expenseBody(before.surplus + 1, "Un centavo mas que el excedente"),
      true,
    );
    expect(res.status, res.text).toBe(201);
    const after = await coverage(c);
    expect(after.surplus).toBe(-1);
    expect(await openDeficitAlerts()).toBe(1);
  });

  it("O-66 · el OWNER reconoce otro gasto que profundiza el deficit: 201 y sigue UNA sola alerta abierta", async () => {
    const res = await c.post("ownerA", `${MGMT}/expenses`, expenseBody(2, "Dos centavos"), true);
    expect(res.status, res.text).toBe(201);
    const after = await coverage(c);
    expect(after.surplus).toBe(-3);
    expect(await openDeficitAlerts()).toBe(1);
  });
});
