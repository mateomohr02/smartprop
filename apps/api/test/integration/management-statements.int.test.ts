import { randomUUID } from "node:crypto";
import {
  AccountStatementDtoSchema,
  LeasePaymentDtoSchema,
  LesseeStatementDtoSchema,
  OwnerStatementDtoSchema,
  type LeasePaymentDto,
  type LesseeStatementDto,
  type OwnerStatementDto,
  type StatementLineDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement, seedActiveContract } from "./installments-fixtures.js";
import {
  contractWithIssuedInstallments,
  setAgentsCanCollect,
  type CollectionsContract,
} from "./management-collections-fixtures.js";

/**
 * Cuentas corrientes del inquilino y del propietario (GM4-07, FUN-32, D47): `GET /ledger/statements/lessee/:contractId` y
 * `GET /ledger/statements/owner/:personId`. Postgres real con RLS y dos tenants (A y B). Se arman con los casos de oro CO-03 (dos
 * cobros con punitorios a la inmobiliaria) y CO-06 (cobro erroneo, reversa y cobro correcto) creados por la API de cobros, y se
 * verifica debe, haber y saldo al centavo, la etiqueta de cada fila, un saldo por moneda, los filtros `from` y `to`, los roles
 * (el agente ve la del inquilino y no la del propietario ni sus honorarios, O-46) y el 404 entre tenants.
 */

const PAYMENTS = "/api/v1/management/payments";
const STATEMENTS = "/api/v1/management/ledger/statements";

describe("gestion · cuentas corrientes (GM4-07)", () => {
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
    // La siembra comun deja un contrato activo, una cuota y un cobro por tenant: se cierra el contrato para partir solo con lo propio.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await setAgentsCanCollect(h, "a", false);
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const pay = (as: As, body: object) =>
    request(app)
      .post(PAYMENTS)
      .set(w.as(as))
      .set("Idempotency-Key", `key-${randomUUID()}`)
      .send(body);
  const reverse = (as: As, id: string, body: object) =>
    request(app).post(`${PAYMENTS}/${id}/reverse`).set(w.as(as)).send(body);

  const lesseeUrl = (contractId: string, query = "") =>
    `${STATEMENTS}/lessee/${contractId}${query}`;
  const ownerUrl = (personId: string, query = "?currency=ARS") =>
    `${STATEMENTS}/owner/${personId}${query}`;
  const lessee = async (as: As, contractId: string, query = ""): Promise<LesseeStatementDto> =>
    LesseeStatementDtoSchema.parse(
      (await get(as, lesseeUrl(contractId, query)).expect(200)).body.data,
    );
  const owner = async (as: As, personId: string, query?: string): Promise<OwnerStatementDto> =>
    OwnerStatementDtoSchema.parse((await get(as, ownerUrl(personId, query)).expect(200)).body.data);

  const parsePayment = (res: { body: { data: unknown } }): LeasePaymentDto =>
    LeasePaymentDtoSchema.parse(res.body.data);

  /** Contrato de agosto de CO-03: alquiler 50.000.000, mora diaria 10 bp a la inmobiliaria y honorarios 600 bp. */
  const co03 = (tenant: "a" | "b" = "a") =>
    contractWithIssuedInstallments(h, {
      tenant,
      startDate: "2026-08-01",
      endDate: "2028-07-31",
      baseRent: 50_000_000,
      first: "2026-08-01",
      generatedAt: "2026-08-02T15:00:00Z",
      terms: { lateFeeDailyBp: 10, lateFeeDestination: "agency", adminFeeBp: 600 },
    });

  /** Contrato de octubre de CO-06: alquiler 50.000.000, honorarios 600 bp, sin punitorios. */
  const co06 = () =>
    contractWithIssuedInstallments(h, {
      startDate: "2026-10-01",
      endDate: "2028-09-30",
      baseRent: 50_000_000,
      first: "2026-10-01",
      generatedAt: "2026-10-02T15:00:00Z",
      terms: { lateFeeDailyBp: 0, adminFeeBp: 600 },
    });

  const bodyFor = (c: CollectionsContract, over: Record<string, unknown>) => ({
    contractId: c.contract.id,
    cashAccountId: c.cashId,
    method: "bank_transfer",
    ...over,
  });

  /** Las filas de una seccion como las lee una persona: etiqueta, lado, monto y saldo. */
  const rowsOf = (lines: readonly StatementLineDto[]) =>
    lines.map((l) => [l.label, l.direction, l.amount, l.balanceAfter]);

  /** CO-03: dos cobros (20.000.000 el 20/08 y 30.805.000 el 30/08) que cancelan la cuota de agosto. */
  async function payCo03(c: CollectionsContract): Promise<[LeasePaymentDto, LeasePaymentDto]> {
    h.clock.set("2026-08-20T15:00:00Z");
    const first = parsePayment(
      await pay("ownerA", bodyFor(c, { amount: 20_000_000, receivedOn: "2026-08-20" })).expect(201),
    );
    h.clock.set("2026-08-30T15:00:00Z");
    const second = parsePayment(
      await pay("ownerA", bodyFor(c, { amount: 30_805_000, receivedOn: "2026-08-30" })).expect(201),
    );
    return [first, second];
  }

  // =====================================================================================================================
  describe("CO-03 · cobro con punitorios (debe, haber y saldo exactos)", () => {
    it("cuenta del inquilino: cuota, punitorio y cobro de cada pago, con su recibo y saldo 0 al cancelar", async () => {
      const c = await co03();
      const [first, second] = await payCo03(c);
      const r1 = first.receipt!.label;
      const r2 = second.receipt!.label;

      const statement = await lessee("ownerA", c.contract.id);
      expect(statement).toMatchObject({
        currency: "ARS",
        from: "2026-08-02",
        to: "2026-08-30",
        balanceDue: 0,
      });
      expect(statement.contract).toMatchObject({ id: c.contract.id, number: c.contract.number });
      expect(statement.contract.lessee.id).toBe(c.contract.lesseeId);
      expect(statement.contract.property.id).toBe(c.contract.propertyId);
      expect(statement.sections).toHaveLength(1);
      const [section] = statement.sections;
      expect(section!.account).toMatchObject({ code: "1.4", contractId: c.contract.id });
      expect(rowsOf(section!.lines)).toEqual([
        ["Cuota 08/2026", "debit", 50_000_000, 50_000_000],
        [`Punitorios del cobro ${r1}`, "debit", 500_000, 50_500_000],
        [`Cobro ${r1}`, "credit", 20_000_000, 30_500_000],
        [`Punitorios del cobro ${r2}`, "debit", 305_000, 30_805_000],
        [`Cobro ${r2}`, "credit", 30_805_000, 0],
      ]);
      expect(section).toMatchObject({
        openingBalance: 0,
        totalDebit: 50_805_000,
        totalCredit: 50_805_000,
        closingBalance: 0,
      });
      expect(r1).toMatch(/^R \d{4}-\d{8}$/);
      // Compatible con el extracto del libro (GM1): un cliente que solo conoce `AccountStatementDto` lo sigue leyendo.
      expect(AccountStatementDtoSchema.safeParse(statement).success).toBe(true);
    });

    it("cuenta del propietario: 2.1 (neto de honorarios) y 2.2 (renta devengada) al centavo", async () => {
      const c = await co03();
      const [first, second] = await payCo03(c);
      const r1 = first.receipt!.label;
      const r2 = second.receipt!.label;

      const statement = await owner("ownerA", c.contract.ownerIds[0]!);
      expect(statement).toMatchObject({
        currency: "ARS",
        from: "2026-08-02",
        to: "2026-08-30",
        payable: 47_000_000,
      });
      expect(statement.owner.id).toBe(c.contract.ownerIds[0]);
      expect(statement.sections.map((s) => s.account.code)).toEqual(["2.1", "2.2"]);
      const [payable, accrued] = statement.sections;
      expect(rowsOf(payable!.lines)).toEqual([
        [`Cobro ${r1} (neto de honorarios)`, "credit", 18_330_000, 18_330_000],
        [`Cobro ${r2} (neto de honorarios)`, "credit", 28_670_000, 47_000_000],
      ]);
      expect(payable).toMatchObject({
        openingBalance: 0,
        totalDebit: 0,
        totalCredit: 47_000_000,
        closingBalance: 47_000_000,
      });
      expect(rowsOf(accrued!.lines)).toEqual([
        ["Cuota 08/2026", "credit", 50_000_000, 50_000_000],
        [`Cobro ${r1}`, "debit", 19_500_000, 30_500_000],
        [`Cobro ${r2}`, "debit", 30_500_000, 0],
      ]);
      expect(accrued).toMatchObject({ closingBalance: 0, totalCredit: 50_000_000 });
    });

    it("`from` y `to` recortan los movimientos y el saldo inicial arrastra lo anterior", async () => {
      const c = await co03();
      const [first, second] = await payCo03(c);

      const upTo = await lessee("ownerA", c.contract.id, "?to=2026-08-25");
      expect(upTo).toMatchObject({ from: "2026-08-02", to: "2026-08-25", balanceDue: 30_500_000 });
      expect(upTo.sections[0]!.lines.map((l) => l.label)).toEqual([
        "Cuota 08/2026",
        `Punitorios del cobro ${first.receipt!.label}`,
        `Cobro ${first.receipt!.label}`,
      ]);

      const from = await lessee("ownerA", c.contract.id, "?from=2026-08-25");
      expect(from).toMatchObject({ from: "2026-08-25", to: "2026-08-30", balanceDue: 0 });
      expect(from.sections[0]).toMatchObject({
        openingBalance: 30_500_000,
        totalDebit: 305_000,
        totalCredit: 30_805_000,
        closingBalance: 0,
      });
      expect(from.sections[0]!.lines.map((l) => l.label)).toEqual([
        `Punitorios del cobro ${second.receipt!.label}`,
        `Cobro ${second.receipt!.label}`,
      ]);

      const ownerRange = await owner(
        "ownerA",
        c.contract.ownerIds[0]!,
        "?currency=ARS&from=2026-08-25&to=2026-08-31",
      );
      expect(ownerRange.sections[0]).toMatchObject({
        openingBalance: 18_330_000,
        closingBalance: 47_000_000,
      });
      expect(ownerRange.payable).toBe(47_000_000);
    });

    it("un saldo por moneda: el propietario en USD no tiene movimientos; el inquilino lleva la moneda de su contrato", async () => {
      const c = await co03();
      await payCo03(c);
      const usd = await owner("ownerA", c.contract.ownerIds[0]!, "?currency=USD");
      expect(usd).toMatchObject({ currency: "USD", payable: 0, sections: [] });
      const ars = await owner("ownerA", c.contract.ownerIds[0]!, "?currency=ARS");
      expect(ars.payable).toBe(47_000_000);
      expect(ars.sections.every((s) => s.account.currency === "ARS")).toBe(true);
    });

    it("el agente ve la cuenta del inquilino y no encuentra honorarios; la del propietario es 403", async () => {
      const c = await co03();
      await payCo03(c);
      const asAgent = await get("agentA", lesseeUrl(c.contract.id)).expect(200);
      expect(LesseeStatementDtoSchema.parse(asAgent.body.data).balanceDue).toBe(0);
      const text = JSON.stringify(asAgent.body).toLowerCase();
      expect(text).not.toContain("honorarios");
      for (const fee of ["1170000", "1830000", "3000000"]) expect(text).not.toContain(fee);
      const denied = await get("agentA", ownerUrl(c.contract.ownerIds[0]!)).expect(403);
      expect(denied.body.code).toBe("FORBIDDEN");
      expect(JSON.stringify(denied.body)).not.toContain("18330000");
    });

    it("el admin ve las dos cuentas", async () => {
      const c = await co03();
      await payCo03(c);
      await lessee("adminA", c.contract.id);
      expect((await owner("adminA", c.contract.ownerIds[0]!)).payable).toBe(47_000_000);
    });
  });

  // =====================================================================================================================
  describe("CO-06 · cobro erroneo, reversa y cobro correcto", () => {
    it("la reversa aparece etiquetada, con el lado invertido y el saldo exacto, en las dos cuentas", async () => {
      const c = await co06();
      h.clock.set("2026-10-06T15:00:00Z");
      const wrong = parsePayment(
        await pay("ownerA", bodyFor(c, { amount: 5_000_000, receivedOn: "2026-10-06" })).expect(
          201,
        ),
      );
      h.clock.set("2026-10-07T15:00:00Z");
      await reverse("ownerA", wrong.id, { reasonCode: "wrong_amount" }).expect(200);
      const right = parsePayment(
        await pay("ownerA", bodyFor(c, { amount: 50_000_000, receivedOn: "2026-10-07" })).expect(
          201,
        ),
      );
      const rw = wrong.receipt!.label;
      const rr = right.receipt!.label;

      const tenant = await lessee("ownerA", c.contract.id);
      expect(tenant.balanceDue).toBe(0);
      expect(rowsOf(tenant.sections[0]!.lines)).toEqual([
        ["Cuota 10/2026", "debit", 50_000_000, 50_000_000],
        [`Cobro ${rw}`, "credit", 5_000_000, 45_000_000],
        [`Reversa del cobro ${rw}`, "debit", 5_000_000, 50_000_000],
        [`Cobro ${rr}`, "credit", 50_000_000, 0],
      ]);

      const person = await owner("ownerA", c.contract.ownerIds[0]!);
      expect(person.payable).toBe(47_000_000);
      const [payable, accrued] = person.sections;
      expect(rowsOf(payable!.lines)).toEqual([
        [`Cobro ${rw} (neto de honorarios)`, "credit", 4_700_000, 4_700_000],
        [`Reversa del cobro ${rw} (neto de honorarios)`, "debit", 4_700_000, 0],
        [`Cobro ${rr} (neto de honorarios)`, "credit", 47_000_000, 47_000_000],
      ]);
      expect(rowsOf(accrued!.lines)).toEqual([
        ["Cuota 10/2026", "credit", 50_000_000, 50_000_000],
        [`Cobro ${rw}`, "debit", 5_000_000, 45_000_000],
        [`Reversa del cobro ${rw}`, "credit", 5_000_000, 50_000_000],
        [`Cobro ${rr}`, "debit", 50_000_000, 0],
      ]);
    });
  });

  // =====================================================================================================================
  describe("bordes y validaciones", () => {
    it("un contrato sin cuotas emitidas devuelve la cuenta vacia con su moneda", async () => {
      const c = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRent: 50_000_000,
        first: "2026-08-01",
        currency: "USD",
      });
      h.clock.set("2026-08-15T15:00:00Z");
      const statement = await lessee("ownerA", c.id);
      expect(statement).toMatchObject({
        currency: "USD",
        sections: [],
        balanceDue: 0,
        from: "2026-08-15",
        to: "2026-08-15",
      });
      const ranged = await lessee("ownerA", c.id, "?from=2026-08-01&to=2026-08-31");
      expect(ranged).toMatchObject({ from: "2026-08-01", to: "2026-08-31", sections: [] });
    });

    it("una persona sin cuentas devuelve la cuenta vacia (no es un error)", async () => {
      const c = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-08-01",
        endDate: "2028-07-31",
        baseRent: 50_000_000,
        first: "2026-08-01",
      });
      const statement = await owner("ownerA", c.ownerIds[0]!);
      expect(statement).toMatchObject({ sections: [], payable: 0, currency: "ARS" });
    });

    it("query invalida: 422 con el detalle (rango al reves, fecha mala, moneda faltante o desconocida)", async () => {
      const c = await co03();
      const person = c.contract.ownerIds[0]!;
      for (const url of [
        lesseeUrl(c.contract.id, "?from=2026-09-01&to=2026-08-01"),
        lesseeUrl(c.contract.id, "?from=2026-02-31"),
        ownerUrl(person, ""),
        ownerUrl(person, "?currency=BRL"),
        ownerUrl(person, "?currency=ARS&to=ayer"),
      ]) {
        const res = await get("ownerA", url).expect(422);
        expect(res.body.code).toBe("VALIDATION_ERROR");
      }
      await get("ownerA", `${STATEMENTS}/lessee/no-es-uuid`).expect(404);
    });

    it("sin sesion: 401", async () => {
      const c = await co03();
      await request(app).get(lesseeUrl(c.contract.id)).expect(401);
      await request(app).get(ownerUrl(c.contract.ownerIds[0]!)).expect(401);
    });
  });

  // =====================================================================================================================
  describe("aislamiento entre tenants (SEC-01)", () => {
    it("un recurso de B pedido desde A responde 404 identico al de un id inexistente, sin datos de B", async () => {
      const a = await co03("a");
      const b = await co03("b");
      await payCo03(a);
      const [bName, bOwner] = await Promise.all([
        h.migrator.query<{ name: string }>(`SELECT "name" FROM "Person" WHERE "id" = $1`, [
          b.contract.lesseeId,
        ]),
        h.migrator.query<{ name: string }>(`SELECT "name" FROM "Person" WHERE "id" = $1`, [
          b.contract.ownerIds[0],
        ]),
      ]);

      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      const missing = await get("ownerA", lesseeUrl(randomUUID())).expect(404);
      const foreign = await get("ownerA", lesseeUrl(b.contract.id)).expect(404);
      expect(foreign.body).toEqual(missing.body);
      const missingOwner = await get("ownerA", ownerUrl(randomUUID())).expect(404);
      const foreignOwner = await get("ownerA", ownerUrl(b.contract.ownerIds[0]!)).expect(404);
      expect(foreignOwner.body).toEqual(missingOwner.body);
      for (const res of [foreign, foreignOwner]) {
        const text = JSON.stringify(res.body);
        expect(text).not.toContain(bName.rows[0]!.name);
        expect(text).not.toContain(bOwner.rows[0]!.name);
        expect(text).not.toContain(h.seed.b.id);
      }
      // Lo propio no se mezcla con lo ajeno y B no cambio.
      const own = await lessee("ownerA", a.contract.id);
      expect(JSON.stringify(own)).not.toContain(bName.rows[0]!.name);
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      // Y a la inversa, B no ve la cuenta de A.
      await get("ownerB", lesseeUrl(a.contract.id)).expect(404);
      await get("ownerB", ownerUrl(a.contract.ownerIds[0]!)).expect(404);
    });
  });
});
