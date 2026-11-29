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
 * CONTRAEJEMPLO MINIMO DEL HALLAZGO GM5-11-H1 (INV-07 contra L19-13). Un propietario con 47.000.000 en `2.1` (el cobro de CO-03: 50.000.000
 * de alquiler y 3.000.000 de honorarios en `2.7`), una caja de terceros con 50.000.000 y la cobertura exacta (excedente 0):
 *
 *  - un gasto de exactamente 47.000.000 a cargo del propietario NO cambia la cobertura (`2.1` baja 47.000.000 y `2.4` sube lo mismo);
 *  - un gasto de UN CENTAVO mas (47.000.001): `2.1` queda en -1 (un saldo negativo no libera fondos de nadie), `2.4` sube 47.000.001 y la
 *    cobertura queda en -1, sin que el admin tenga que reconocerlo ni se levante la alerta `coverage_deficit`.
 *
 * Esperado segun el diseno: INV-07 (`modelo-datos.md` §8: «ninguna operacion deja la cobertura negativa; una reversa si, y levanta la
 * alerta») y O-49 (solo el owner puede dejar un deficit, y se levanta `coverage_deficit`). Obtenido: 201 y cobertura -1 por la operacion
 * del admin, sin alerta. L19-13 dice que el gasto «se reconoce igual», pero no dice nada de la cobertura.
 *
 * Las dos pruebas del hallazgo son `it.fails` (D21) con su marca BUG; el control (el gasto exacto) pasa.
 */
describe("INV-07 · reconocer un gasto que supera el saldo 2.1 del propietario (HALLAZGO GM5-11-H1)", () => {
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

  // BUG-GM5-11-H1 2026-11-28
  it.fails(
    "INV-07 / O-49 · el ADMIN reconoce un gasto que supera en un centavo el excedente (con 2.1 del propietario en 0) y la cobertura queda en -1",
    async () => {
      const before = await coverage(c);
      // El saldo del propietario ya es 0 (control): el gasto entero engorda `2.4` y no libera nada en `2.1`. Un centavo mas que el
      // excedente deja la cobertura en -1.
      const res = await c.post(
        "adminA",
        `${MGMT}/expenses`,
        expenseBody(before.surplus + 1, "Un centavo mas que el excedente"),
        true,
      );
      // Esperado segun el diseno: se rechaza (como la reversa del admin, O-49) o la cobertura no queda negativa.
      const after = await coverage(c);
      expect(
        res.status >= 400 || after.surplus >= 0,
        `la operacion del admin respondio ${String(res.status)} y dejo la cobertura en ${String(after.surplus)} (antes ${String(before.surplus)})`,
      ).toBe(true);
    },
  );

  // BUG-GM5-11-H1 2026-11-28
  it.fails(
    "O-49 · cuando el gasto deja la cobertura negativa se levanta la alerta coverage_deficit",
    async () => {
      const res = await c.post("ownerA", `${MGMT}/expenses`, expenseBody(2, "Dos centavos"), true);
      expect(res.status, res.text).toBe(201);
      const after = await coverage(c);
      expect(after.surplus).toBeLessThan(0);
      const alerts = await sw.g.q(
        `SELECT 1 FROM "Alert" WHERE "tenantId" = $1 AND "type" = 'coverage_deficit' AND "status" = 'open'`,
        [sw.g.h.seed.a.id],
      );
      expect(alerts.length, "alerta coverage_deficit abierta").toBeGreaterThan(0);
    },
  );
});
