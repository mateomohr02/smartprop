import { randomUUID } from "node:crypto";
import {
  CoverageDtoSchema,
  ExpenseDtoSchema,
  ExpenseListDtoSchema,
  type ExpenseDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { seedDraftContract } from "../../test-utils/management-fixtures.js";
import { enableManagement } from "./installments-fixtures.js";
import { balancesByCode, ledgerRows } from "./management-collections-fixtures.js";
import {
  cashBalance,
  fundCash,
  seedBarePropertyId,
  seedFundedCash,
  seedOwnerLiability,
  seedPropertyWithOwners,
  seedSupplier,
  seedTwoOwnerContract,
} from "./management-expenses-fixtures.js";

/**
 * Modulo `expenses` (GM5-03, D47): `POST /expenses`, `GET /expenses`, `GET /expenses/:id` y `POST /expenses/:id/pay` (L19). Postgres real
 * con RLS y dos tenants (A y B). Cada rama de L19 (01..18 menos la anulacion, que esta en `management-expenses-void.int.test.ts`), el
 * caso de oro CO-04 (gasto del plomero) con los asientos EXACTOS de `docs/gestion-casos-de-oro.md`, la idempotencia (secuencial y
 * concurrente) y las carreras de pagar contra pagar y contra la baja de la caja.
 */

const EXPENSES = "/api/v1/management/expenses";

describe("gestion · gastos (GM5-03)", () => {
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
    // La siembra comun deja un contrato activo por tenant: se cierra para que cada prueba parta solo con lo que siembra.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    h.clock.set("2026-09-12T15:00:00Z");
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const key = (): string => `key-${randomUUID()}`;
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const create = (as: As, body: object, idempotencyKey: string = key()) =>
    request(app).post(EXPENSES).set(w.as(as)).set("Idempotency-Key", idempotencyKey).send(body);
  const payExpense = (as: As, id: string, body: object, idempotencyKey: string = key()) =>
    request(app)
      .post(`${EXPENSES}/${id}/pay`)
      .set(w.as(as))
      .set("Idempotency-Key", idempotencyKey)
      .send(body);
  const parse = (res: { body: { data: unknown } }): ExpenseDto =>
    ExpenseDtoSchema.parse(res.body.data);

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const countOf = async (table: string, where = "TRUE", params: unknown[] = []) =>
    Number(
      (
        await rows<{ n: string }>(
          `SELECT count(*)::text AS n FROM "${table}" WHERE ${where}`,
          params,
        )
      )[0]!.n,
    );

  /** Lo que un rechazo NO debe tocar: gastos, partes, asientos, cargos programados y auditoria de gastos. */
  const footprint = async () => ({
    expenses: await countOf("Expense"),
    shares: await countOf("ExpenseOwnerShare"),
    transactions: await countOf("LedgerTransaction"),
    entries: await countOf("LedgerEntry"),
    templates: await countOf("ContractLineTemplate"),
    audits: await countOf("AuditLog", `"entity" = 'Expense'`),
  });

  const asRows = (r: { code: string; direction: string; amount: string }[]) =>
    r.map((x) => [x.code, x.direction, x.amount]);

  /** Escena de CO-04: contrato con García (60 %) y López (40 %), proveedor y bancos de terceros con fondos. */
  async function scene(
    over: {
      funds?: number;
      cash?: Parameters<typeof seedFundedCash>[3];
      currency?: "ARS" | "USD";
    } = {},
  ) {
    const contract = await seedTwoOwnerContract(h, "a", {
      ...(over.currency ? { currency: over.currency } : {}),
    });
    const supplierId = await seedSupplier(h, "a");
    const cashId = await seedFundedCash(h, "a", over.funds ?? 10_000_000, {
      custody: "third_party",
      currency: over.currency ?? "ARS",
      ...over.cash,
    });
    const [garcia, lopez] = contract.ownerIds as [string, string];
    return { contract, supplierId, cashId, garcia, lopez };
  }

  const ownerBody = (
    s: Awaited<ReturnType<typeof scene>>,
    over: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    chargedTo: "owner",
    propertyId: s.contract.propertyId,
    contractId: s.contract.id,
    supplierId: s.supplierId,
    category: "repair",
    description: "Arreglo de la caldera",
    amount: 4_000_000,
    currency: "ARS",
    incurredOn: "2026-09-12",
    ...over,
  });

  /** Partes esperadas ordenadas por `personId` (el orden del reparto), con el 60 % de García y el 40 % de López. */
  const expectedShares = (s: Awaited<ReturnType<typeof scene>>, garcia: number, lopez: number) =>
    [
      { id: s.garcia, amount: garcia },
      { id: s.lopez, amount: lopez },
    ].sort((a, b) => (a.id < b.id ? -1 : 1));

  // =====================================================================================================================
  describe("feature, sesion y permisos (L19-18)", () => {
    it("sin la feature `management`: 403 FEATURE_NOT_AVAILABLE en las cinco rutas y no cambia nada", async () => {
      const s = await scene();
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const before = await footprint();
      const id = randomUUID();
      for (const call of [
        create("ownerA", ownerBody(s)),
        get("ownerA", EXPENSES),
        get("ownerA", `${EXPENSES}/${id}`),
        payExpense("ownerA", id, { cashAccountId: s.cashId, paidOn: "2026-09-12" }),
        request(app)
          .post(`${EXPENSES}/${id}/void`)
          .set(w.as("ownerA"))
          .send({ reasonCode: "entered_in_error" }),
      ]) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      expect(await footprint()).toEqual(before);
    });

    it("sin sesion: 401 en todas las rutas", async () => {
      const id = randomUUID();
      for (const call of [
        request(app).post(EXPENSES).send({}),
        request(app).get(EXPENSES),
        request(app).get(`${EXPENSES}/${id}`),
        request(app).post(`${EXPENSES}/${id}/pay`).send({}),
        request(app).post(`${EXPENSES}/${id}/void`).send({}),
      ]) {
        await call.expect(401);
      }
    });

    it("L19-18: el agente recibe 403 FORBIDDEN en las cinco rutas (con un gasto propio y uno ajeno) y no cambia nada", async () => {
      const s = await scene();
      const own = parse(await create("ownerA", ownerBody(s)).expect(201));
      const before = await footprint();
      for (const call of [
        create("agentA", ownerBody(s)),
        get("agentA", EXPENSES),
        get("agentA", `${EXPENSES}/${own.id}`),
        payExpense("agentA", own.id, { cashAccountId: s.cashId, paidOn: "2026-09-12" }),
        request(app)
          .post(`${EXPENSES}/${own.id}/void`)
          .set(w.as("agentA"))
          .send({ reasonCode: "entered_in_error" }),
      ]) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
      expect(await footprint()).toEqual(before);
    });

    it("el admin registra, lista, ve y paga (owner y admin pueden)", async () => {
      const s = await scene();
      const created = parse(await create("adminA", ownerBody(s)).expect(201));
      expect(parse(await get("adminA", `${EXPENSES}/${created.id}`).expect(200)).id).toBe(
        created.id,
      );
      // Mas el gasto sembrado del tenant (siembra comun de aislamiento).
      expect(
        ExpenseListDtoSchema.parse((await get("adminA", EXPENSES).expect(200)).body.data).total,
      ).toBe(2);
      const paid = parse(
        await payExpense("adminA", created.id, {
          cashAccountId: s.cashId,
          paidOn: "2026-09-12",
        }).expect(200),
      );
      expect(paid.status).toBe("paid");
    });

    it("Idempotency-Key obligatoria en el alta y en el pago: 422 sobre la cabecera y no cambia nada", async () => {
      const s = await scene();
      const own = parse(await create("ownerA", ownerBody(s)).expect(201));
      const before = await footprint();
      for (const res of [
        await request(app).post(EXPENSES).set(w.as("ownerA")).send(ownerBody(s)).expect(422),
        await request(app)
          .post(`${EXPENSES}/${own.id}/pay`)
          .set(w.as("ownerA"))
          .send({ cashAccountId: s.cashId, paidOn: "2026-09-12" })
          .expect(422),
        await request(app)
          .post(EXPENSES)
          .set(w.as("ownerA"))
          .set("Idempotency-Key", "corta")
          .send(ownerBody(s))
          .expect(422),
      ]) {
        expect(res.body.code).toBe("VALIDATION_ERROR");
        expect(JSON.stringify(res.body.errors)).toContain("Idempotency-Key");
      }
      expect(await footprint()).toEqual(before);
    });
  });

  // =====================================================================================================================
  describe("alta: L19-01 a L19-04, L19-08, L19-13 y CO-04", () => {
    it("L19-01 / L19-02 / L19-08 / CO-04 · gasto del propietario con dos titulares: asiento C exacto, partes 60/40 y queda a pagar", async () => {
      const s = await scene();
      const idem = key();
      const res = await create("ownerA", ownerBody(s), idem).expect(201);
      const dto = parse(res);
      expect(dto).toMatchObject({
        chargedTo: "owner",
        status: "registered",
        amount: 4_000_000,
        currency: "ARS",
        paidOn: null,
        paidCashAccount: null,
        reimbursement: null,
        voidedAt: null,
        supplier: { id: s.supplierId },
        contract: { id: s.contract.id, number: s.contract.number },
        property: { id: s.contract.propertyId },
      });
      expect(dto.shares.map((x) => ({ id: x.owner.id, amount: x.amount }))).toEqual(
        expectedShares(s, 2_400_000, 1_600_000),
      );
      expect(dto.shares.every((x) => x.settlementId === null && x.voidedAt === null)).toBe(true);

      // Asiento C de reconocimiento (CO-04): Debe 2.1 de cada titular, Haber 2.4 del proveedor; clave `expense:<id>:register`.
      const parts = expectedShares(s, 2_400_000, 1_600_000);
      const entries = await ledgerRows(h, `expense:${dto.id}:register`);
      expect(asRows(entries)).toEqual([
        ["2.1", "debit", String(parts[0]!.amount)],
        ["2.1", "debit", String(parts[1]!.amount)],
        ["2.4", "credit", "4000000"],
      ]);
      expect(entries.slice(0, 2).map((e) => e.personId)).toEqual(parts.map((x) => x.id));
      expect(entries[2]!.personId).toBe(s.supplierId);

      // Saldos: el proveedor es acreedor (a pagar) y los titulares quedaron debitados.
      const balances = await balancesByCode(h, "a");
      expect(balances["2.4"]).toBe(4_000_000n);
      expect(balances["2.1"]).toBe(-4_000_000n);
      expect(await countOf("LedgerTransaction", `"kind" = 'expense_payment'`)).toBe(0);

      // Sin datos personales en AuditLog (ni descripcion ni nombres) y la accion nombrada.
      const audits = await rows<{ action: string; after: Record<string, unknown> }>(
        `SELECT "action", "after" FROM "AuditLog" WHERE "entity" = 'Expense' AND "entityId" = $1`,
        [dto.id],
      );
      expect(audits.map((a) => a.action)).toEqual(["management.expense.created"]);
      const text = JSON.stringify(audits[0]!.after);
      expect(text).not.toContain("caldera");
      expect(text).toContain(s.supplierId);
      // Y el OutboxJob no se usa: ningun efecto lateral por correo en el alta.
      expect(await countOf("OutboxJob", `"payload"::text LIKE $1`, [`%${dto.id}%`])).toBe(0);
    });

    it("L19-01 · un solo titular (100 %): una parte por el monto y un solo Debe 2.1", async () => {
      const contract = await seedTwoOwnerContract(h, "a", { shares: [10_000] });
      const supplierId = await seedSupplier(h, "a");
      const dto = parse(
        await create("ownerA", {
          chargedTo: "owner",
          propertyId: contract.propertyId,
          contractId: contract.id,
          supplierId,
          category: "taxes",
          description: "ABL",
          amount: 123_457,
          currency: "ARS",
          incurredOn: "2026-09-10",
        }).expect(201),
      );
      expect(dto.shares).toHaveLength(1);
      expect(dto.shares[0]).toMatchObject({ amount: 123_457 });
      expect(asRows(await ledgerRows(h, `expense:${dto.id}:register`))).toEqual([
        ["2.1", "debit", "123457"],
        ["2.4", "credit", "123457"],
      ]);
    });

    it("L19-02 · el reparto es exacto con un monto que no divide parejo (sin centavos sueltos)", async () => {
      const s = await scene();
      const dto = parse(await create("ownerA", ownerBody(s, { amount: 1_000_001 })).expect(201));
      expect(dto.shares.reduce((sum, x) => sum + x.amount, 0)).toBe(1_000_001);
      const parts = new Map(dto.shares.map((x) => [x.owner.id, x.amount]));
      // splitByShares por acumulado ordenado por personId.
      const sorted = [s.garcia, s.lopez].sort();
      const bp = new Map([
        [s.garcia, 6_000],
        [s.lopez, 4_000],
      ]);
      const first = Math.floor((1_000_001 * bp.get(sorted[0]!)!) / 10_000);
      expect(parts.get(sorted[0]!)).toBe(first);
      expect(parts.get(sorted[1]!)).toBe(1_000_001 - first);
    });

    it("sin contrato, los titulares salen del inmueble (PropertyOwner) y el reparto sigue sus porcentajes", async () => {
      const supplierId = await seedSupplier(h, "a");
      const property = await seedPropertyWithOwners(
        h,
        "a",
        w.catalog.propertyTypeId,
        [7_000, 3_000],
      );
      const dto = parse(
        await create("ownerA", {
          chargedTo: "owner",
          propertyId: property.propertyId,
          supplierId,
          category: "maintenance",
          description: "Pintura",
          amount: 1_000_000,
          currency: "ARS",
          incurredOn: "2026-09-12",
        }).expect(201),
      );
      expect(dto.contract).toBeNull();
      expect(dto.shares.map((x) => x.owner.id).sort()).toEqual([...property.ownerIds].sort());
      const byOwner = new Map(dto.shares.map((x) => [x.owner.id, x.amount]));
      expect(byOwner.get(property.ownerIds[0]!)).toBe(700_000);
      expect(byOwner.get(property.ownerIds[1]!)).toBe(300_000);
    });

    it("un inmueble sin titulares: 422 OWNERS_REQUIRED y no se crea nada", async () => {
      const supplierId = await seedSupplier(h, "a");
      const propertyId = await seedBarePropertyId(h, "a", w.catalog.propertyTypeId);
      const before = await footprint();
      const res = await create("ownerA", {
        chargedTo: "owner",
        propertyId,
        supplierId,
        category: "other",
        description: "Sin titulares",
        amount: 1_000,
        currency: "ARS",
        incurredOn: "2026-09-12",
      }).expect(422);
      expect(res.body.code).toBe("OWNERS_REQUIRED");
      expect(await footprint()).toEqual(before);
    });

    it("L19-04 · gasto de la inmobiliaria: Debe 5.2, Haber 2.4, sin partes ni liquidacion", async () => {
      const supplierId = await seedSupplier(h, "a");
      const dto = parse(
        await create("ownerA", {
          chargedTo: "agency",
          supplierId,
          category: "other",
          description: "Papeleria de la oficina",
          amount: 90_000,
          currency: "ARS",
          incurredOn: "2026-09-11",
        }).expect(201),
      );
      expect(dto).toMatchObject({
        chargedTo: "agency",
        status: "registered",
        shares: [],
        property: null,
        contract: null,
      });
      expect(asRows(await ledgerRows(h, `expense:${dto.id}:register`))).toEqual([
        ["5.2", "debit", "90000"],
        ["2.4", "credit", "90000"],
      ]);
      expect(await countOf("ExpenseOwnerShare", `"expenseId" = $1`, [dto.id])).toBe(0);
      const balances = await balancesByCode(h, "a");
      expect(balances["5.2"]).toBe(90_000n);
      expect(balances["2.4"]).toBe(90_000n);
    });

    it("L19-13 · un titular sin saldo en 2.1: el gasto se reconoce igual y el saldo queda negativo", async () => {
      const s = await scene({ funds: 0 });
      expect((await balancesByCode(h, "a"))["2.1"] ?? 0n).toBe(0n);
      parse(await create("ownerA", ownerBody(s)).expect(201));
      expect((await balancesByCode(h, "a"))["2.1"]).toBe(-4_000_000n);
    });

    it("el cuerpo no puede traer `tenantId` ni partes ni asientos: no se obedecen", async () => {
      const s = await scene();
      const dto = parse(
        await create("ownerA", {
          ...ownerBody(s),
          tenantId: h.seed.b.id,
          shares: [{ ownerPersonId: s.garcia, amount: 4_000_000 }],
        }).expect(201),
      );
      expect(dto.shares).toHaveLength(2);
      // Solo el gasto sembrado de B: ninguno nuevo.
      expect(await countOf("Expense", `"tenantId" = $1`, [h.seed.b.id])).toBe(1);
    });
  });

  // =====================================================================================================================
  describe("datos validos y referencias (L19-05, L19-06, L19-07)", () => {
    it("L19-05 · proveedor sin el rol `supplier`: 422 sobre supplierId y no se crea nada", async () => {
      const s = await scene();
      const notSupplier = await seedSupplier(h, "a", ["owner", "lessee"]);
      const before = await footprint();
      const res = await create("ownerA", ownerBody(s, { supplierId: notSupplier })).expect(422);
      expect(res.body.code).toBe("VALIDATION_ERROR");
      expect(res.body.errors[0].field).toBe("supplierId");
      expect(await footprint()).toEqual(before);
    });

    it("L19-05 · un gasto de la inmobiliaria tambien exige un proveedor (el asiento acredita 2.4 de una persona)", async () => {
      const before = await footprint();
      const res = await create("ownerA", {
        chargedTo: "agency",
        category: "other",
        description: "Sin proveedor",
        amount: 1_000,
        currency: "ARS",
        incurredOn: "2026-09-12",
      }).expect(422);
      expect(res.body.errors[0].field).toBe("supplierId");
      expect(await footprint()).toEqual(before);
    });

    it("L19-05 / L19-06 · proveedor, inmueble o contrato de B dan el MISMO 404 que uno inexistente, y B no cambia", async () => {
      const s = await scene();
      const supplierB = await seedSupplier(h, "b");
      const contractB = await seedTwoOwnerContract(h, "b");
      const before = await footprint();
      const shapeOf = (res: request.Response) =>
        JSON.stringify({ status: res.status, message: res.body.message, code: res.body.code });
      const attempts: [string, Record<string, unknown>, Record<string, unknown>][] = [
        [
          "proveedor de B",
          ownerBody(s, { supplierId: supplierB }),
          ownerBody(s, { supplierId: randomUUID() }),
        ],
        [
          "inmueble de B",
          ownerBody(s, { propertyId: contractB.propertyId, contractId: undefined }),
          ownerBody(s, { propertyId: randomUUID(), contractId: undefined }),
        ],
        [
          "contrato de B",
          ownerBody(s, { contractId: contractB.id }),
          ownerBody(s, { contractId: randomUUID() }),
        ],
      ];
      for (const [what, foreign, missing] of attempts) {
        const a = await create("ownerA", foreign);
        const b = await create("ownerA", missing);
        expect(a.status, what).toBe(404);
        expect(shapeOf(a), what).toBe(shapeOf(b));
        expect(a.text).not.toContain(contractB.id);
        expect(a.text).not.toContain(supplierB);
      }
      expect(await footprint()).toEqual(before);
      // Solo el gasto sembrado de B: ninguno nuevo.
      expect(await countOf("Expense", `"tenantId" = $1`, [h.seed.b.id])).toBe(1);
    });

    it("L19-06 · un contrato en borrador no se ve (404) y uno de otro inmueble es 422 sobre contractId", async () => {
      const s = await scene();
      const other = await seedTwoOwnerContract(h, "a");
      const draft = await seedDraftContract(h.migrator, h.seed.a.id);
      const before = await footprint();
      const mismatch = await create("ownerA", ownerBody(s, { contractId: other.id })).expect(422);
      expect(mismatch.body.errors[0].field).toBe("contractId");
      const hidden = await create("ownerA", ownerBody(s, { contractId: draft })).expect(404);
      const missing = await create("ownerA", ownerBody(s, { contractId: randomUUID() })).expect(
        404,
      );
      expect(JSON.stringify(hidden.body)).toBe(JSON.stringify(missing.body));
      expect(await footprint()).toEqual(before);
    });

    it("L19-07 · moneda distinta de la del contrato: 422 CURRENCY_MISMATCH y no se crea nada", async () => {
      const s = await scene();
      const before = await footprint();
      const res = await create("ownerA", ownerBody(s, { currency: "USD" })).expect(422);
      expect(res.body.code).toBe("CURRENCY_MISMATCH");
      expect(await footprint()).toEqual(before);
    });

    it("el cuerpo invalido (monto 0, sin inmueble en un gasto de propietario, descripcion vacia) es 422 por campo", async () => {
      const s = await scene();
      const before = await footprint();
      for (const [body, field] of [
        [ownerBody(s, { amount: 0 }), "amount"],
        [ownerBody(s, { propertyId: undefined }), "propertyId"],
        [ownerBody(s, { description: "   " }), "description"],
        [ownerBody(s, { chargedTo: "lessee", contractId: undefined }), "contractId"],
      ] as const) {
        const res = await create("ownerA", body).expect(422);
        expect(JSON.stringify(res.body.errors)).toContain(field);
      }
      expect(await footprint()).toEqual(before);
    });
  });

  // =====================================================================================================================
  describe("pago: L19-09, L19-10, L19-11", () => {
    it("L19-09 / CO-04 · `payNow` registra y paga en el acto: asiento de pago exacto, estado paid y caja descontada", async () => {
      const s = await scene({ funds: 10_000_000 });
      const dto = parse(
        await create("ownerA", {
          ...ownerBody(s),
          payNow: { cashAccountId: s.cashId, paidOn: "2026-09-12" },
        }).expect(201),
      );
      expect(dto).toMatchObject({
        status: "paid",
        paidOn: "2026-09-12",
        paidCashAccount: { id: s.cashId },
      });
      const pay = await ledgerRows(h, `expense:${dto.id}:pay`);
      expect(asRows(pay)).toEqual([
        ["2.4", "debit", "4000000"],
        ["1.2", "credit", "4000000"],
      ]);
      expect(pay[0]!.personId).toBe(s.supplierId);
      const balances = await balancesByCode(h, "a");
      expect(balances["2.4"]).toBe(0n);
      expect(await cashBalance(h, s.cashId)).toBe(6_000_000n);
      const audits = await rows<{ action: string }>(
        `SELECT "action" FROM "AuditLog" WHERE "entity" = 'Expense' AND "entityId" = $1 ORDER BY "action"`,
        [dto.id],
      );
      expect(audits.map((a) => a.action)).toEqual([
        "management.expense.created",
        "management.expense.paid",
      ]);
    });

    it("pagar despues (POST /expenses/:id/pay): mismos asientos; repetirlo igual devuelve 200 y no asienta de nuevo", async () => {
      const s = await scene();
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const body = { cashAccountId: s.cashId, paidOn: "2026-09-12" };
      const first = parse(await payExpense("ownerA", created.id, body).expect(200));
      expect(first.status).toBe("paid");
      expect(asRows(await ledgerRows(h, `expense:${created.id}:pay`))).toEqual([
        ["2.4", "debit", "4000000"],
        ["1.2", "credit", "4000000"],
      ]);
      const again = parse(await payExpense("ownerA", created.id, body, key()).expect(200));
      expect(again).toEqual(first);
      expect(await countOf("LedgerTransaction", `"kind" = 'expense_payment'`)).toBe(1);
      expect(await cashBalance(h, s.cashId)).toBe(6_000_000n);
      expect(await countOf("AuditLog", `"action" = 'management.expense.paid'`)).toBe(1);
    });

    it("un gasto ya pagado con OTRA caja u otro dia: 409 INVALID_TRANSITION y no asienta nada", async () => {
      const s = await scene();
      const other = await seedFundedCash(h, "a", 5_000_000, { custody: "third_party" });
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      await payExpense("ownerA", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(200);
      const before = await footprint();
      for (const body of [
        { cashAccountId: other, paidOn: "2026-09-12" },
        { cashAccountId: s.cashId, paidOn: "2026-09-11" },
      ]) {
        const res = await payExpense("ownerA", created.id, body).expect(409);
        expect(res.body.code).toBe("INVALID_TRANSITION");
      }
      expect(await footprint()).toEqual(before);
    });

    it("L19-10 · gasto de propietario con caja PROPIA: 422 EXPENSE_CUSTODY_MISMATCH (en el alta con payNow y en /pay)", async () => {
      const s = await scene();
      const own = await seedFundedCash(h, "a", 10_000_000, { custody: "own" });
      const before = await footprint();
      const res = await create("ownerA", {
        ...ownerBody(s),
        payNow: { cashAccountId: own, paidOn: "2026-09-12" },
      }).expect(422);
      expect(res.body.code).toBe("EXPENSE_CUSTODY_MISMATCH");
      expect(await footprint()).toEqual(before);

      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const afterCreate = await footprint();
      const pay = await payExpense("ownerA", created.id, {
        cashAccountId: own,
        paidOn: "2026-09-12",
      }).expect(422);
      expect(pay.body.code).toBe("EXPENSE_CUSTODY_MISMATCH");
      expect(await footprint()).toEqual(afterCreate);
      expect(parse(await get("ownerA", `${EXPENSES}/${created.id}`).expect(200)).status).toBe(
        "registered",
      );
      expect(await cashBalance(h, own)).toBe(10_000_000n);
    });

    it("L19-10 · gasto del inquilino con caja propia: tambien 422 EXPENSE_CUSTODY_MISMATCH", async () => {
      const contract = await seedTwoOwnerContract(h, "a");
      const supplierId = await seedSupplier(h, "a");
      const own = await seedFundedCash(h, "a", 10_000_000, { custody: "own" });
      h.clock.set("2026-08-20T15:00:00Z");
      const res = await create("ownerA", {
        chargedTo: "lessee",
        propertyId: contract.propertyId,
        contractId: contract.id,
        supplierId,
        category: "repair",
        description: "Cerradura",
        amount: 100_000,
        currency: "ARS",
        incurredOn: "2026-08-19",
        payNow: { cashAccountId: own, paidOn: "2026-08-20" },
      }).expect(422);
      expect(res.body.code).toBe("EXPENSE_CUSTODY_MISMATCH");
    });

    it("L19-10 · gasto de la inmobiliaria con caja de TERCEROS: 422 EXPENSE_CUSTODY_MISMATCH y la plata de terceros no se toca", async () => {
      const supplierId = await seedSupplier(h, "a");
      const thirdParty = await seedFundedCash(h, "a", 10_000_000, { custody: "third_party" });
      const body = {
        chargedTo: "agency",
        supplierId,
        category: "other",
        description: "Limpieza",
        amount: 50_000,
        currency: "ARS",
        incurredOn: "2026-09-12",
      };
      const before = await footprint();
      const res = await create("ownerA", {
        ...body,
        payNow: { cashAccountId: thirdParty, paidOn: "2026-09-12" },
      }).expect(422);
      expect(res.body.code).toBe("EXPENSE_CUSTODY_MISMATCH");
      expect(await footprint()).toEqual(before);

      const created = parse(await create("ownerA", body).expect(201));
      const pay = await payExpense("ownerA", created.id, {
        cashAccountId: thirdParty,
        paidOn: "2026-09-12",
      }).expect(422);
      expect(pay.body.code).toBe("EXPENSE_CUSTODY_MISMATCH");
      expect(await cashBalance(h, thirdParty)).toBe(10_000_000n);
    });

    it("gasto de la inmobiliaria con caja propia: se paga (Debe 2.4, Haber 1.3 del banco propio)", async () => {
      const supplierId = await seedSupplier(h, "a");
      const own = await seedFundedCash(h, "a", 200_000, { custody: "own", kind: "bank" });
      const dto = parse(
        await create("ownerA", {
          chargedTo: "agency",
          supplierId,
          category: "other",
          description: "Limpieza",
          amount: 50_000,
          currency: "ARS",
          incurredOn: "2026-09-12",
          payNow: { cashAccountId: own, paidOn: "2026-09-12" },
        }).expect(201),
      );
      expect(dto.status).toBe("paid");
      expect(asRows(await ledgerRows(h, `expense:${dto.id}:pay`))).toEqual([
        ["2.4", "debit", "50000"],
        ["1.3", "credit", "50000"],
      ]);
      expect(await cashBalance(h, own)).toBe(150_000n);
    });

    it("L19-11 · caja sin saldo: 409 INSUFFICIENT_THIRD_PARTY_FUNDS (con payNow no se crea nada; con /pay queda registrado)", async () => {
      const s = await scene({ funds: 1_000_000 });
      const before = await footprint();
      const res = await create("ownerA", {
        ...ownerBody(s),
        payNow: { cashAccountId: s.cashId, paidOn: "2026-09-12" },
      }).expect(409);
      expect(res.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await footprint()).toEqual(before);

      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const afterCreate = await footprint();
      const pay = await payExpense("ownerA", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(409);
      expect(pay.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await footprint()).toEqual(afterCreate);
      expect(await cashBalance(h, s.cashId)).toBe(1_000_000n);
      // Con fondos justos (igual al monto) si se puede: la caja queda en cero.
      await fundCash(h, "a", s.cashId, 3_000_000);
      await payExpense("ownerA", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(200);
      expect(await cashBalance(h, s.cashId)).toBe(0n);
    });

    it("INV-07 / SEC-40 · pagar con la plata de OTROS propietarios: 409 INSUFFICIENT_THIRD_PARTY_FUNDS aunque la caja tenga saldo; con cobertura se paga", async () => {
      const s = await scene({ funds: 5_000_000 });
      // Otro propietario tiene 4.000.000 a su favor que no esta en ninguna caja: el efectivo de terceros (5.000.000) los cubre y sobra 1.000.000.
      const other = await seedSupplier(h, "a", ["owner"]);
      await seedOwnerLiability(h, "a", other, 4_000_000);

      // Pagar en el alta: el gasto reconocido suma 4.000.000 de `2.4` y los titulares no tienen saldo que lo absorba (L19-13).
      const before = await footprint();
      const rejected = await create("ownerA", {
        ...ownerBody(s),
        payNow: { cashAccountId: s.cashId, paidOn: "2026-09-12" },
      }).expect(409);
      expect(rejected.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await footprint()).toEqual(before);

      // Registrar sin pagar si se puede (reconocer no mueve plata); pagarlo despues, no.
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const afterCreate = await footprint();
      const pay = await payExpense("ownerA", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(409);
      expect(pay.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await footprint()).toEqual(afterCreate);
      expect(await cashBalance(h, s.cashId)).toBe(5_000_000n);
      expect(await countOf("LedgerTransaction", `"kind" = 'expense_payment'`)).toBe(0);

      // Con efectivo para el gasto Y para el otro propietario (9.000.000 >= 4.000.000 + 4.000.000), se paga y la cobertura sigue en pie.
      await fundCash(h, "a", s.cashId, 4_000_000);
      await payExpense("ownerA", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(200);
      expect(await cashBalance(h, s.cashId)).toBe(5_000_000n);
    });

    it("gasto de la inmobiliaria con caja PROPIA sin saldo: 409 con el codigo de saldo insuficiente de caja y un mensaje que no habla de terceros; no escribe nada", async () => {
      const supplierId = await seedSupplier(h, "a");
      const own = await seedFundedCash(h, "a", 20_000, { custody: "own", kind: "bank" });
      const body = {
        chargedTo: "agency",
        supplierId,
        category: "other",
        description: "Limpieza",
        amount: 50_000,
        currency: "ARS",
        incurredOn: "2026-09-12",
      };
      const before = await footprint();
      // Alta con pago en el acto: 409 y no se crea nada.
      const now = await create("ownerA", {
        ...body,
        payNow: { cashAccountId: own, paidOn: "2026-09-12" },
      }).expect(409);
      expect(now.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(now.body.message).not.toMatch(/terceros/i);
      expect(await footprint()).toEqual(before);
      // Alta sin pago y pago despues con /pay: el mismo rechazo y el gasto queda registrado, sin pagar.
      const created = parse(await create("ownerA", body).expect(201));
      const afterCreate = await footprint();
      const pay = await payExpense("ownerA", created.id, {
        cashAccountId: own,
        paidOn: "2026-09-12",
      }).expect(409);
      expect(pay.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(pay.body.message).not.toMatch(/terceros/i);
      expect(await footprint()).toEqual(afterCreate);
      expect(await cashBalance(h, own)).toBe(20_000n);
      // Con saldo justo se paga.
      await fundCash(h, "a", own, 30_000);
      await payExpense("ownerA", created.id, { cashAccountId: own, paidOn: "2026-09-12" }).expect(
        200,
      );
      expect(await cashBalance(h, own)).toBe(0n);
    });

    it("el rechazo por saldo de una caja de TERCEROS conserva su mensaje de fondos de terceros", async () => {
      const s = await scene({ funds: 1_000_000 });
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const pay = await payExpense("ownerA", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(409);
      expect(pay.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(pay.body.message).toMatch(/terceros/i);
    });

    it("INV-07 no frena a un gasto de la inmobiliaria pagado con caja PROPIA aunque falte cobertura de terceros", async () => {
      const s = await scene({ funds: 1_000_000 });
      const other = await seedSupplier(h, "a", ["owner"]);
      await seedOwnerLiability(h, "a", other, 5_000_000); // terceros sin cobertura: 1.000.000 de caja contra 5.000.000
      const ownCash = await seedFundedCash(h, "a", 500_000, { custody: "own", kind: "bank" });
      const dto = parse(
        await create("ownerA", {
          chargedTo: "agency",
          supplierId: s.supplierId,
          category: "other",
          description: "Limpieza",
          amount: 50_000,
          currency: "ARS",
          incurredOn: "2026-09-12",
          payNow: { cashAccountId: ownCash, paidOn: "2026-09-12" },
        }).expect(201),
      );
      expect(dto.status).toBe("paid");
    });

    it("caja de otra moneda 422 CURRENCY_MISMATCH, inactiva 422 ACCOUNT_INACTIVE, de B o inexistente 404 (mismo cuerpo) y fecha futura 422", async () => {
      const s = await scene();
      const usd = await seedFundedCash(h, "a", 10_000_000, {
        custody: "third_party",
        currency: "USD",
      });
      const inactive = await seedFundedCash(h, "a", 10_000_000, {
        custody: "third_party",
        isActive: false,
      });
      const cashB = await seedFundedCash(h, "b", 10_000_000, { custody: "third_party" });
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const before = await footprint();
      const pay = (cashAccountId: string, paidOn = "2026-09-12") =>
        payExpense("ownerA", created.id, { cashAccountId, paidOn });
      expect((await pay(usd).expect(422)).body.code).toBe("CURRENCY_MISMATCH");
      expect((await pay(inactive).expect(422)).body.code).toBe("ACCOUNT_INACTIVE");
      const foreign = await pay(cashB).expect(404);
      const missing = await pay(randomUUID()).expect(404);
      expect(JSON.stringify(foreign.body)).toBe(JSON.stringify(missing.body));
      expect((await pay(s.cashId, "2026-09-13").expect(422)).body.code).toBe(
        "BACKDATE_NOT_ALLOWED",
      );
      expect(await footprint()).toEqual(before);
    });

    it("pagar un gasto anulado o de otro tenant: 409 INVALID_TRANSITION / 404", async () => {
      const s = await scene();
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      await request(app)
        .post(`${EXPENSES}/${created.id}/void`)
        .set(w.as("ownerA"))
        .send({ reasonCode: "entered_in_error" })
        .expect(200);
      const res = await payExpense("ownerA", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      await payExpense("ownerB", created.id, {
        cashAccountId: s.cashId,
        paidOn: "2026-09-12",
      }).expect(404);
    });
  });

  // =====================================================================================================================
  describe("lectura: listado y detalle, aislamiento", () => {
    it("el listado filtra por inmueble, contrato, proveedor y estado, pagina y no trae gastos de B", async () => {
      const s = await scene();
      const other = await seedSupplier(h, "a");
      const a1 = parse(await create("ownerA", ownerBody(s)).expect(201));
      const a2 = parse(
        await create("ownerA", ownerBody(s, { supplierId: other, amount: 1_000_000 })).expect(201),
      );
      await payExpense("ownerA", a2.id, { cashAccountId: s.cashId, paidOn: "2026-09-12" }).expect(
        200,
      );
      // Un gasto del tenant B (sembrado por la API con el usuario de B).
      const contractB = await seedTwoOwnerContract(h, "b");
      const supplierB = await seedSupplier(h, "b");
      const b1 = parse(
        await create("ownerB", {
          chargedTo: "owner",
          propertyId: contractB.propertyId,
          contractId: contractB.id,
          supplierId: supplierB,
          category: "repair",
          description: "Gasto de B",
          amount: 777_777,
          currency: "ARS",
          incurredOn: "2026-09-12",
        }).expect(201),
      );

      const list = async (query: string) =>
        ExpenseListDtoSchema.parse(
          (await get("ownerA", `${EXPENSES}${query}`).expect(200)).body.data,
        );
      // La siembra comun deja un gasto registrado por tenant: el listado de A lo incluye y el de B nunca.
      const seeded = h.seed.a.expenseId;
      const all = await list("");
      expect(all.total).toBe(3);
      expect(all.items.map((i) => i.id).sort()).toEqual([a1.id, a2.id, seeded].sort());
      expect(JSON.stringify(all)).not.toContain(b1.id);
      expect(JSON.stringify(all)).not.toContain(h.seed.b.expenseId);
      expect((await list(`?status=paid`)).items.map((i) => i.id)).toEqual([a2.id]);
      expect((await list(`?status=registered`)).items.map((i) => i.id).sort()).toEqual(
        [a1.id, seeded].sort(),
      );
      expect((await list(`?supplierId=${other}`)).items.map((i) => i.id)).toEqual([a2.id]);
      expect((await list(`?contractId=${s.contract.id}`)).total).toBe(2);
      expect((await list(`?propertyId=${s.contract.propertyId}`)).total).toBe(2);
      expect(
        (await list(`?supplierId=${h.seed.a.supplierPersonId}`)).items.map((i) => i.id),
      ).toEqual([seeded]);
      // Filtros con ids de B: vacio (no revelan nada).
      expect((await list(`?contractId=${contractB.id}`)).total).toBe(0);
      expect((await list(`?supplierId=${supplierB}`)).total).toBe(0);
      const paged = await list(`?page=2&pageSize=1`);
      expect(paged).toMatchObject({ page: 2, pageSize: 1, total: 3, totalPages: 3 });
      expect(paged.items).toHaveLength(1);
    });

    it("el detalle de un gasto de B es 404 con el mismo cuerpo que uno inexistente", async () => {
      const contractB = await seedTwoOwnerContract(h, "b");
      const supplierB = await seedSupplier(h, "b");
      const b1 = parse(
        await create("ownerB", {
          chargedTo: "owner",
          propertyId: contractB.propertyId,
          contractId: contractB.id,
          supplierId: supplierB,
          category: "repair",
          description: "Gasto de B",
          amount: 777_777,
          currency: "ARS",
          incurredOn: "2026-09-12",
        }).expect(201),
      );
      const foreign = await get("ownerA", `${EXPENSES}/${b1.id}`).expect(404);
      const missing = await get("ownerA", `${EXPENSES}/${randomUUID()}`).expect(404);
      expect(JSON.stringify(foreign.body)).toBe(JSON.stringify(missing.body));
      await get("ownerA", `${EXPENSES}/no-es-uuid`).expect(404);
    });

    it("el detalle y el listado no filtran ids de asientos, clave de idempotencia ni hash", async () => {
      const s = await scene();
      const res = await create("ownerA", ownerBody(s), "clave-secreta-123").expect(201);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain("clave-secreta-123");
      expect(text).not.toContain("registerTransactionId");
      expect(text).not.toContain("requestHash");
      expect(text).not.toContain("tenantId");
      expect(text).not.toContain(h.seed.a.id);
    });
  });

  // =====================================================================================================================
  describe("idempotencia (alta y pago)", () => {
    it("reintento identico: 200 con el mismo gasto, sin segundo asiento ni segunda parte", async () => {
      const s = await scene();
      const idem = key();
      const first = await create("ownerA", ownerBody(s), idem).expect(201);
      const before = await footprint();
      const retry = await create("ownerA", ownerBody(s), idem).expect(200);
      expect(parse(retry)).toEqual(parse(first));
      expect(await footprint()).toEqual(before);
    });

    it("la misma clave con OTRO cuerpo: 409 IDEMPOTENCY_CONFLICT y no cambia nada", async () => {
      const s = await scene();
      const idem = key();
      await create("ownerA", ownerBody(s), idem).expect(201);
      const before = await footprint();
      const res = await create("ownerA", ownerBody(s, { amount: 4_000_001 }), idem).expect(409);
      expect(res.body.code).toBe("IDEMPOTENCY_CONFLICT");
      expect(await footprint()).toEqual(before);
    });

    it("la clave es por tenant: la de A usada por B no devuelve el gasto de A", async () => {
      const s = await scene();
      const idem = key();
      const mine = parse(await create("ownerA", ownerBody(s), idem).expect(201));
      const contractB = await seedTwoOwnerContract(h, "b");
      const supplierB = await seedSupplier(h, "b");
      const theirs = parse(
        await create(
          "ownerB",
          {
            chargedTo: "owner",
            propertyId: contractB.propertyId,
            contractId: contractB.id,
            supplierId: supplierB,
            category: "repair",
            description: "Otro",
            amount: 1_000,
            currency: "ARS",
            incurredOn: "2026-09-12",
          },
          idem,
        ).expect(201),
      );
      expect(theirs.id).not.toBe(mine.id);
    });

    it("cinco altas simultaneas con la misma clave y el mismo cuerpo: UN gasto (un 201 y cuatro 200)", async () => {
      const s = await scene();
      const idem = key();
      const before = await footprint();
      const results = await Promise.all(
        Array.from({ length: 5 }, () => create("ownerA", ownerBody(s), idem)),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
      expect(new Set(results.map((r) => parse(r).id)).size).toBe(1);
      const after = await footprint();
      expect(after.expenses).toBe(before.expenses + 1);
      expect(after.shares).toBe(before.shares + 2);
      expect(after.transactions).toBe(before.transactions + 1);
      expect(after.audits).toBe(before.audits + 1);
    });

    it("dos altas simultaneas con la misma clave y DISTINTO cuerpo: gana una y la otra es 409 IDEMPOTENCY_CONFLICT", async () => {
      const s = await scene();
      const idem = key();
      const results = await Promise.all([
        create("ownerA", ownerBody(s, { amount: 1_000_000 }), idem),
        create("ownerA", ownerBody(s, { amount: 2_000_000 }), idem),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await countOf("Expense", `"idempotencyKey" = $1`, [idem])).toBe(1);
    });
  });

  // =====================================================================================================================
  describe("carreras: pagar contra pagar y contra la baja de la caja", () => {
    const staysPending = async (promise: Promise<unknown>, ms = 800): Promise<boolean> =>
      Promise.race([
        promise.then(() => false),
        new Promise<boolean>((r) => setTimeout(r, ms, true)),
      ]);

    it("tres pagos simultaneos IGUALES del mismo gasto: un solo asiento de pago y los tres responden 200", async () => {
      const s = await scene();
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const body = { cashAccountId: s.cashId, paidOn: "2026-09-12" };
      const results = await Promise.all(
        [1, 2, 3].map(() => payExpense("ownerA", created.id, body)),
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await countOf("LedgerTransaction", `"kind" = 'expense_payment'`)).toBe(1);
      expect(await cashBalance(h, s.cashId)).toBe(6_000_000n);
    });

    it("dos pagos simultaneos con CAJAS distintas: uno paga (200) y el otro es 409 INVALID_TRANSITION; sale plata de una sola caja", async () => {
      const s = await scene();
      const second = await seedFundedCash(h, "a", 10_000_000, { custody: "third_party" });
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      const results = await Promise.all([
        payExpense("ownerA", created.id, { cashAccountId: s.cashId, paidOn: "2026-09-12" }),
        payExpense("ownerA", created.id, { cashAccountId: second, paidOn: "2026-09-12" }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe("INVALID_TRANSITION");
      expect(await countOf("LedgerTransaction", `"kind" = 'expense_payment'`)).toBe(1);
      const left = [await cashBalance(h, s.cashId), await cashBalance(h, second)].sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0,
      );
      expect(left).toEqual([6_000_000n, 10_000_000n]);
    });

    it("dos gastos de la inmobiliaria que se pagan a la vez con la misma caja propia y fondos para uno solo: uno 200 y el otro 409 (nunca saldo negativo)", async () => {
      const supplierId = await seedSupplier(h, "a");
      const own = await seedFundedCash(h, "a", 5_000_000, { custody: "own", kind: "bank" });
      const agency = (description: string) => ({
        chargedTo: "agency",
        supplierId,
        category: "other",
        description,
        amount: 3_000_000,
        currency: "ARS",
        incurredOn: "2026-09-12",
      });
      const a = parse(await create("ownerA", agency("Primero")).expect(201));
      const b = parse(await create("ownerA", agency("Segundo")).expect(201));
      const body = { cashAccountId: own, paidOn: "2026-09-12" };
      const results = await Promise.all([
        payExpense("ownerA", a.id, body),
        payExpense("ownerA", b.id, body),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(
        "INSUFFICIENT_THIRD_PARTY_FUNDS",
      );
      expect(await cashBalance(h, own)).toBe(2_000_000n);
    });

    it("el pago espera a una baja de la caja en curso (FOR UPDATE) y despues la ve inactiva: 422 ACCOUNT_INACTIVE y el gasto sigue registrado", async () => {
      const s = await scene();
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      // Una primera operacion crea la sub-cuenta de la caja en el libro; la baja (caja en cero) la desactiva a mano.
      const baja = await h.pg.connect("migrator");
      try {
        await baja.query("BEGIN");
        await baja.query(`SELECT 1 FROM "CashAccount" WHERE "id" = $1 FOR UPDATE`, [s.cashId]);
        await baja.query(`UPDATE "CashAccount" SET "isActive" = false WHERE "id" = $1`, [s.cashId]);
        const paying = payExpense("ownerA", created.id, {
          cashAccountId: s.cashId,
          paidOn: "2026-09-12",
        });
        expect(await staysPending(paying)).toBe(true);
        await baja.query("COMMIT");
        const res = await paying;
        expect(res.status).toBe(422);
        expect(res.body.code).toBe("ACCOUNT_INACTIVE");
        expect(await countOf("LedgerTransaction", `"kind" = 'expense_payment'`)).toBe(0);
        expect(parse(await get("ownerA", `${EXPENSES}/${created.id}`).expect(200)).status).toBe(
          "registered",
        );
      } finally {
        await baja.query("ROLLBACK").catch(() => undefined);
        await baja.end();
      }
    });

    it("la baja de la caja espera a un pago en curso (FOR SHARE) y lee el saldo DESPUES", async () => {
      const s = await scene({ funds: 4_000_000 });
      const created = parse(await create("ownerA", ownerBody(s)).expect(201));
      // Un pago en curso: tiene la caja FOR SHARE y todavia no confirmo. La baja debe esperar.
      const pago = await h.pg.connect("migrator");
      try {
        await pago.query("BEGIN");
        await pago.query(`SELECT 1 FROM "CashAccount" WHERE "id" = $1 FOR SHARE`, [s.cashId]);
        const deactivating = request(app)
          .put(`/api/v1/management/cash-accounts/${s.cashId}`)
          .set(w.as("ownerA"))
          .send({ isActive: false })
          .then((res) => res);
        expect(await staysPending(deactivating)).toBe(true);
        await pago.query("COMMIT");
        // La caja tiene 4.000.000: la baja lee el saldo ya confirmado y se rechaza.
        expect((await deactivating).status).toBe(409);
      } finally {
        await pago.query("ROLLBACK").catch(() => undefined);
        await pago.end();
      }
      expect(created.status).toBe("registered");
    });

    it("pagar y dar de baja la caja a la vez (repetido): el pago siempre gana; la baja solo entra DESPUES (caja en cero) o se rechaza con 409", async () => {
      const outcomes = { deactivated: 0, kept: 0 };
      for (let round = 0; round < 6; round += 1) {
        const s = await scene({ funds: 4_000_000 });
        const created = parse(await create("ownerA", ownerBody(s)).expect(201));
        const [payment, deactivation] = await Promise.all([
          payExpense("ownerA", created.id, { cashAccountId: s.cashId, paidOn: "2026-09-12" }),
          request(app)
            .put(`/api/v1/management/cash-accounts/${s.cashId}`)
            .set(w.as("ownerA"))
            .send({ isActive: false }),
        ]);
        // La caja tiene saldo hasta que el pago se confirma: la baja o espera al pago (FOR SHARE) y lo ve en cero, o llega antes y
        // lee el saldo completo (409). Nunca deja al pago sin caja ni a la caja inactiva con saldo.
        expect(payment.status).toBe(200);
        expect([200, 409]).toContain(deactivation.status);
        const [state] = await rows<{ isActive: boolean }>(
          `SELECT "isActive" FROM "CashAccount" WHERE "id" = $1`,
          [s.cashId],
        );
        expect(state!.isActive).toBe(deactivation.status !== 200);
        expect(await cashBalance(h, s.cashId)).toBe(0n);
        if (deactivation.status === 200) outcomes.deactivated += 1;
        else outcomes.kept += 1;
      }
      expect(outcomes.deactivated + outcomes.kept).toBe(6);
    });
  });

  // =====================================================================================================================
  describe("cobertura de terceros al reconocer un gasto (O-66, INV-07, L19-13)", () => {
    const deficitAlerts = (status?: string) =>
      rows<{ status: string; data: { deficitAmount: number; currency: string } }>(
        `SELECT "status","data" FROM "Alert"
          WHERE "tenantId" = $1 AND "type" = 'coverage_deficit' ${status ? `AND "status" = '${status}'` : ""}`,
        [h.seed.a.id],
      );

    /** Excedente de cobertura de ARS que informa la API (negativo = deficit). */
    const surplus = async (): Promise<number> => {
      const res = await get("ownerA", "/api/v1/management/cash/coverage").expect(200);
      const ars = CoverageDtoSchema.parse(res.body.data).currencies.find(
        (x) => x.currency === "ARS",
      );
      return ars!.surplus;
    };

    it("owner y admin: el gasto sin cobertura responde 201 y abre UNA alerta coverage_deficit con el faltante", async () => {
      for (const as of ["adminA", "ownerA"] as const) {
        await h.reset();
        w = await prepareInventoryWorld(h);
        ({ app } = h.build());
        await enableManagement(h, "a");
        await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
        h.clock.set("2026-09-12T15:00:00Z");
        // Caja de terceros con 1.000.000 y un gasto de 4.000.000 a cargo del propietario sin saldo: `2.4` sube 4.000.000 y la
        // cobertura baja 4.000.000 (la siembra comun deja un excedente propio, por eso el faltante se compara con la API).
        const s = await scene({ funds: 1_000_000 });
        const before = await surplus();
        const res = await create(as, ownerBody(s)).expect(201);
        expect(parse(res).status).toBe("registered");
        const after = await surplus();
        expect(after, as).toBe(before - 4_000_000);
        expect(after).toBeLessThan(0);
        const alerts = await deficitAlerts();
        expect(alerts, as).toHaveLength(1);
        expect(alerts[0]).toMatchObject({
          status: "open",
          data: { deficitAmount: -after, currency: "ARS" },
        });
      }
    });

    it("un segundo gasto sigue con UNA sola alerta, con el faltante actualizado", async () => {
      const s = await scene({ funds: 1_000_000 });
      await create("adminA", ownerBody(s)).expect(201);
      const first = await deficitAlerts();
      await create("ownerA", ownerBody(s, { amount: 500_000, description: "Otro" })).expect(201);
      const after = await surplus();
      const alerts = await deficitAlerts();
      expect(alerts).toHaveLength(1);
      expect(Number(alerts[0]!.data.deficitAmount)).toBe(
        Number(first[0]!.data.deficitAmount) + 500_000,
      );
      expect(alerts[0]).toMatchObject({ status: "open", data: { deficitAmount: -after } });
    });

    it("una alerta descartada no se reabre aunque el deficit se profundice", async () => {
      const s = await scene({ funds: 1_000_000 });
      await create("adminA", ownerBody(s)).expect(201);
      await h.migrator.query(
        `UPDATE "Alert" SET "status" = 'dismissed' WHERE "tenantId" = $1 AND "type" = 'coverage_deficit'`,
        [h.seed.a.id],
      );
      await create("adminA", ownerBody(s, { amount: 700_000, description: "Mas" })).expect(201);
      expect(await deficitAlerts("open")).toHaveLength(0);
      const all = await deficitAlerts();
      expect(all).toHaveLength(1);
      expect(all[0]!.status).toBe("dismissed");
    });

    it("un gasto que no deja deficit (caja con fondos) o que se paga en el acto no abre alerta; el tenant B no cambia", async () => {
      const s = await scene({ funds: 10_000_000 });
      const alertsOfB = await countOf("Alert", `"tenantId" = $1`, [h.seed.b.id]);
      await create("adminA", ownerBody(s)).expect(201);
      expect(await deficitAlerts()).toHaveLength(0);
      // Pagado en el acto desde terceros con cobertura: tampoco.
      await create("adminA", {
        ...ownerBody(s, { description: "Con pago" }),
        payNow: { cashAccountId: s.cashId, paidOn: "2026-09-12" },
      }).expect(201);
      expect(await deficitAlerts()).toHaveLength(0);
      expect(await countOf("Alert", `"tenantId" = $1`, [h.seed.b.id])).toBe(alertsOfB);
    });
  });
});
