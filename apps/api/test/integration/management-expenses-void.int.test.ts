import { randomUUID } from "node:crypto";
import { ExpenseDtoSchema, type ExpenseDto } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { enableManagement } from "./installments-fixtures.js";
import { balancesByCode, ledgerRows } from "./management-collections-fixtures.js";
import {
  cashBalance,
  issueSettlementWithExpenseShare,
  seedFundedCash,
  seedSupplier,
  seedTwoOwnerContract,
} from "./management-expenses-fixtures.js";

/**
 * Modulo `expenses` (GM5-03), segunda parte: el cargo de reintegro al inquilino (L19-03, L15-15) y la anulacion del gasto (L19-15,
 * L19-16, L19-17, L22-11). Postgres real con RLS y dos tenants. Asientos y estados EXACTOS; las carreras de anular contra pagar y
 * contra otra anulacion; y la generacion REAL de cuotas (el job `installments-generate`) para ver el reintegro en la cuota.
 */

const EXPENSES = "/api/v1/management/expenses";

describe("gestion · gastos: reintegro y anulacion (GM5-03)", () => {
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
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    h.clock.set("2026-08-20T15:00:00Z");
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const key = (): string => `key-${randomUUID()}`;
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const create = (as: As, body: object, idempotencyKey: string = key()) =>
    request(app).post(EXPENSES).set(w.as(as)).set("Idempotency-Key", idempotencyKey).send(body);
  const pay = (as: As, id: string, body: object) =>
    request(app)
      .post(`${EXPENSES}/${id}/pay`)
      .set(w.as(as))
      .set("Idempotency-Key", key())
      .send(body);
  const voidExpense = (as: As, id: string, body: object = { reasonCode: "entered_in_error" }) =>
    request(app).post(`${EXPENSES}/${id}/void`).set(w.as(as)).send(body);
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
  const footprint = async () => ({
    expenses: await countOf("Expense"),
    voided: await countOf("Expense", `"status" = 'void'`),
    shares: await countOf("ExpenseOwnerShare"),
    sharesVoided: await countOf("ExpenseOwnerShare", `"voidedAt" IS NOT NULL`),
    transactions: await countOf("LedgerTransaction"),
    entries: await countOf("LedgerEntry"),
    templates: await countOf("ContractLineTemplate"),
    lines: await countOf("InstallmentLine"),
    audits: await countOf("AuditLog", `"entity" = 'Expense'`),
  });
  const asRows = (r: { code: string; direction: string; amount: string }[]) =>
    r.map((x) => [x.code, x.direction, x.amount]);

  async function scene(
    over: { funds?: number; contract?: Parameters<typeof seedTwoOwnerContract>[2] } = {},
  ) {
    const contract = await seedTwoOwnerContract(h, "a", over.contract);
    const supplierId = await seedSupplier(h, "a");
    const cashId = await seedFundedCash(h, "a", over.funds ?? 10_000_000, {
      custody: "third_party",
    });
    return { contract, supplierId, cashId };
  }
  type Scene = Awaited<ReturnType<typeof scene>>;

  const body = (s: Scene, over: Record<string, unknown> = {}): Record<string, unknown> => ({
    chargedTo: "owner",
    propertyId: s.contract.propertyId,
    contractId: s.contract.id,
    supplierId: s.supplierId,
    category: "repair",
    description: "Arreglo de la caldera",
    amount: 4_000_000,
    currency: "ARS",
    incurredOn: "2026-08-19",
    ...over,
  });
  const lesseeBody = (s: Scene, over: Record<string, unknown> = {}) =>
    body(s, { chargedTo: "lessee", amount: 1_500_000, description: "Cerradura", ...over });

  /** Cuotas del contrato en el orden de sus periodos, con sus lineas. */
  const installmentsOf = async (contractId: string) => {
    const installments = await rows<{
      id: string;
      periodMonth: string;
      status: string;
      totalAmount: string;
    }>(
      `SELECT "id", to_char("periodMonth",'YYYY-MM-DD') AS "periodMonth", "status", "totalAmount"::text AS "totalAmount"
         FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth"`,
      [contractId],
    );
    const out: Array<(typeof installments)[number] & { lines: Record<string, unknown>[] }> = [];
    for (const i of installments) {
      out.push({
        ...i,
        lines: await rows(
          `SELECT "kind", "amount"::text AS "amount", "reimbursesExpenseId", "templateId", "position"
             FROM "InstallmentLine" WHERE "installmentId" = $1 ORDER BY "position"`,
          [i.id],
        ),
      });
    }
    return out;
  };
  const generateAt = async (iso: string) => {
    h.clock.set(iso);
    await generateInstallments({ sequelize: h.sequelize }, h.clock);
  };

  // =====================================================================================================================
  describe("L19-03 · gasto a cargo del inquilino y su cargo de reintegro", () => {
    it("registra el gasto como el del propietario (partes y asiento C) y crea el cargo de reintegro en la proxima cuota", async () => {
      const s = await scene();
      await generateAt("2026-08-02T15:00:00Z"); // existe la cuota de agosto
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(await create("ownerA", lesseeBody(s)).expect(201));
      expect(dto).toMatchObject({ chargedTo: "lessee", status: "registered", amount: 1_500_000 });
      expect(dto.shares.reduce((sum, x) => sum + x.amount, 0)).toBe(1_500_000);
      expect(dto.shares).toHaveLength(2);
      expect(dto.reimbursement).toMatchObject({ periodMonth: "2026-09-01", amount: 1_500_000 });

      // Mismo asiento C que el del propietario: Debe 2.1 de cada titular, Haber 2.4 del proveedor.
      const entries = await ledgerRows(h, `expense:${dto.id}:register`);
      expect(entries.map((e) => [e.code, e.direction])).toEqual([
        ["2.1", "debit"],
        ["2.1", "debit"],
        ["2.4", "credit"],
      ]);
      expect(entries[2]!.amount).toBe("1500000");

      // El cargo programado: `charge` de un solo mes con `reimbursesExpenseId`, sin datos personales en el texto.
      const [template] = await rows<{
        id: string;
        kind: string;
        description: string;
        amount: string;
        fromPeriod: string;
        toPeriod: string;
        reimbursesExpenseId: string;
      }>(
        `SELECT "id","kind","description","amount"::text AS "amount",to_char("fromPeriod",'YYYY-MM-DD') AS "fromPeriod",
                to_char("toPeriod",'YYYY-MM-DD') AS "toPeriod","reimbursesExpenseId"
           FROM "ContractLineTemplate" WHERE "reimbursesExpenseId" = $1`,
        [dto.id],
      );
      expect(template).toMatchObject({
        kind: "charge",
        amount: "1500000",
        fromPeriod: "2026-09-01",
        toPeriod: "2026-09-01",
        reimbursesExpenseId: dto.id,
      });
      expect(template!.description).not.toContain("Cerradura");
      expect(dto.reimbursement!.templateId).toBe(template!.id);
    });

    it("L15-15 · el job de cuotas arma la cuota de septiembre con la linea `charge` que reintegra el gasto (y agosto no cambia)", async () => {
      const s = await scene();
      await generateAt("2026-08-02T15:00:00Z");
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(await create("ownerA", lesseeBody(s)).expect(201));
      const august = await installmentsOf(s.contract.id);
      expect(august).toHaveLength(1);

      await generateAt("2026-09-02T15:00:00Z");
      const [aug, sep] = await installmentsOf(s.contract.id);
      expect(aug).toEqual(august[0]);
      expect(sep).toMatchObject({ periodMonth: "2026-09-01", status: "issued" });
      expect(sep!.lines.map((l) => [l.kind, l.amount])).toEqual([
        ["rent", "50000000"],
        ["charge", "1500000"],
      ]);
      expect(sep!.lines[1]!.reimbursesExpenseId).toBe(dto.id);
      expect(sep!.totalAmount).toBe("51500000");
    });

    it("con la cuota de septiembre ya existente, el reintegro cae en octubre", async () => {
      const s = await scene();
      await generateAt("2026-09-02T15:00:00Z"); // agosto y septiembre
      h.clock.set("2026-09-15T15:00:00Z");
      const dto = parse(
        await create("ownerA", lesseeBody(s, { incurredOn: "2026-09-14" })).expect(201),
      );
      expect(dto.reimbursement!.periodMonth).toBe("2026-10-01");
    });

    it("contrato sin proxima cuota (todas las cuotas ya existen): 422 sobre contractId y no se crea nada", async () => {
      const s = await scene({ contract: { endDate: "2026-09-30" } });
      await generateAt("2026-09-02T15:00:00Z");
      h.clock.set("2026-09-15T15:00:00Z");
      const before = await footprint();
      const res = await create("ownerA", lesseeBody(s, { incurredOn: "2026-09-14" })).expect(422);
      expect(res.body.errors[0].field).toBe("contractId");
      expect(await footprint()).toEqual(before);
    });

    it("el gasto del inquilino con `payNow` tambien se paga con caja de terceros (asiento de pago) y conserva el reintegro", async () => {
      const s = await scene();
      await generateAt("2026-08-02T15:00:00Z");
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(
        await create("ownerA", {
          ...lesseeBody(s),
          payNow: { cashAccountId: s.cashId, paidOn: "2026-08-20" },
        }).expect(201),
      );
      expect(dto.status).toBe("paid");
      expect(dto.reimbursement).not.toBeNull();
      expect(asRows(await ledgerRows(h, `expense:${dto.id}:pay`))).toEqual([
        ["2.4", "debit", "1500000"],
        ["1.2", "credit", "1500000"],
      ]);
    });

    it("el reintegro es del mismo contrato: el gasto de A no crea cargos en un contrato de B", async () => {
      const s = await scene();
      const contractB = await seedTwoOwnerContract(h, "b");
      await generateAt("2026-08-02T15:00:00Z");
      h.clock.set("2026-08-20T15:00:00Z");
      parse(await create("ownerA", lesseeBody(s)).expect(201));
      expect(await countOf("ContractLineTemplate", `"contractId" = $1`, [contractB.id])).toBe(0);
    });

    it("anular antes de generar la cuota: el job saltea el cargo del gasto anulado y la cuota no lo lleva", async () => {
      const s = await scene();
      await generateAt("2026-08-02T15:00:00Z");
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(await create("ownerA", lesseeBody(s)).expect(201));
      const voided = parse(await voidExpense("ownerA", dto.id).expect(200));
      expect(voided).toMatchObject({ status: "void", reimbursement: null });
      await generateAt("2026-09-02T15:00:00Z");
      const [, sep] = await installmentsOf(s.contract.id);
      expect(sep!.lines.map((l) => l.kind)).toEqual(["rent"]);
      expect(sep!.totalAmount).toBe("50000000");
    });

    it("anular cuando el reintegro ya esta en una cuota EMITIDA: 409 INVALID_TRANSITION y no cambia nada (primero se anula la cuota)", async () => {
      const s = await scene();
      await generateAt("2026-08-02T15:00:00Z");
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(await create("ownerA", lesseeBody(s)).expect(201));
      await generateAt("2026-09-02T15:00:00Z");
      const before = await footprint();
      const res = await voidExpense("ownerA", dto.id).expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      expect(await footprint()).toEqual(before);
      expect(parse(await get("ownerA", `${EXPENSES}/${dto.id}`).expect(200)).status).toBe(
        "registered",
      );
    });

    it("anular cuando el reintegro esta en un BORRADOR: se quita la linea, se recalcula el total provisional y el gasto queda anulado", async () => {
      // Un cargo variable sin monto deja la cuota de septiembre en borrador (O-36), con la linea de reintegro adentro.
      const s = await scene({
        contract: {
          templates: [
            { kind: "expenses", description: "Expensas", amount: null, fromPeriod: "2026-09-01" },
          ],
        },
      });
      await generateAt("2026-08-02T15:00:00Z");
      h.clock.set("2026-08-20T15:00:00Z");
      const dto = parse(await create("ownerA", lesseeBody(s)).expect(201));
      await generateAt("2026-09-02T15:00:00Z");
      const [, draft] = await installmentsOf(s.contract.id);
      expect(draft).toMatchObject({ status: "draft", totalAmount: "51500000" });
      expect(draft!.lines.some((l) => l.reimbursesExpenseId === dto.id)).toBe(true);

      parse(await voidExpense("ownerA", dto.id).expect(200));
      const [, after] = await installmentsOf(s.contract.id);
      expect(after!.status).toBe("draft");
      expect(after!.lines.some((l) => l.reimbursesExpenseId !== null)).toBe(false);
      expect(after!.totalAmount).toBe("50000000");
    });
  });

  // =====================================================================================================================
  describe("anulacion: L19-15, L19-16, L19-17, L22-11", () => {
    it("L19-15 · anular un gasto registrado: reversa EXACTA del reconocimiento, partes anuladas y saldos en cero", async () => {
      const s = await scene();
      const dto = parse(await create("ownerA", body(s)).expect(201));
      const voided = parse(
        await voidExpense("ownerA", dto.id, { reasonCode: "wrong_amount" }).expect(200),
      );
      expect(voided).toMatchObject({ status: "void", reimbursement: null });
      expect(voided.voidedAt).not.toBeNull();
      expect(voided.shares.every((x) => x.voidedAt !== null)).toBe(true);

      const original = await ledgerRows(h, `expense:${dto.id}:register`);
      const reversal = await ledgerRows(h, `expense:${dto.id}:register:reversal`);
      expect(reversal).toHaveLength(original.length);
      // La reversa invierte cada movimiento (mismo importe y cuenta, lado contrario) y no toca la original.
      const flip = (d: string) => (d === "debit" ? "credit" : "debit");
      expect(asRows(reversal).sort()).toEqual(
        asRows(original.map((e) => ({ ...e, direction: flip(e.direction) }))).sort(),
      );
      const [tx] = await rows<{ kind: string; reasonCode: string; reverses: string | null }>(
        `SELECT "kind", "reasonCode", "reversesTransactionId" AS reverses FROM "LedgerTransaction"
          WHERE "idempotencyKey" = $1`,
        [`expense:${dto.id}:register:reversal`],
      );
      expect(tx).toMatchObject({ kind: "reversal", reasonCode: "wrong_amount" });
      const balances = await balancesByCode(h, "a");
      expect(balances["2.4"] ?? 0n).toBe(0n);
      expect(balances["2.1"] ?? 0n).toBe(0n);
      expect(
        await countOf("LedgerTransaction", `"idempotencyKey" = $1`, [
          `expense:${dto.id}:pay:reversal`,
        ]),
      ).toBe(0);

      // Estado en la base: el motivo vive en el gasto; el AuditLog lleva solo codigos e ids.
      const [stored] = await rows<{
        status: string;
        voidReasonCode: string;
        voidNote: string | null;
      }>(`SELECT "status","voidReasonCode","voidNote" FROM "Expense" WHERE "id" = $1`, [dto.id]);
      expect(stored).toEqual({ status: "void", voidReasonCode: "wrong_amount", voidNote: null });
      const [audit] = await rows<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.expense.voided' AND "entityId" = $1`,
        [dto.id],
      );
      expect(audit!.after).toMatchObject({ reasonCode: "wrong_amount", wasPaid: false });
      expect(JSON.stringify(audit!.after)).not.toContain("caldera");
    });

    it("L19-16 / L22-11 · anular un gasto pagado: primero la reversa del pago y luego la del reconocimiento; la caja recupera su plata", async () => {
      const s = await scene({ funds: 10_000_000 });
      const dto = parse(
        await create("ownerA", {
          ...body(s),
          payNow: { cashAccountId: s.cashId, paidOn: "2026-08-20" },
        }).expect(201),
      );
      expect(await cashBalance(h, s.cashId)).toBe(6_000_000n);
      const voided = parse(await voidExpense("ownerA", dto.id).expect(200));
      expect(voided.status).toBe("void");
      // Un gasto anulado despues de pagarse conserva el pago (fecha y caja) para la auditoria.
      expect(voided).toMatchObject({ paidOn: "2026-08-20", paidCashAccount: { id: s.cashId } });

      expect(asRows(await ledgerRows(h, `expense:${dto.id}:pay:reversal`))).toEqual([
        ["2.4", "credit", "4000000"],
        ["1.2", "debit", "4000000"],
      ]);
      expect(await ledgerRows(h, `expense:${dto.id}:register:reversal`)).toHaveLength(3);
      // Las dos reversas apuntan a sus originales (pago y reconocimiento).
      const links = await rows<{ key: string; originalKey: string }>(
        `SELECT r."idempotencyKey" AS key, o."idempotencyKey" AS "originalKey"
           FROM "LedgerTransaction" r JOIN "LedgerTransaction" o ON o."id" = r."reversesTransactionId"
          WHERE r."sourceId" = $1 AND r."kind" = 'reversal' ORDER BY r."idempotencyKey"`,
        [dto.id],
      );
      expect(links).toEqual([
        { key: `expense:${dto.id}:pay:reversal`, originalKey: `expense:${dto.id}:pay` },
        { key: `expense:${dto.id}:register:reversal`, originalKey: `expense:${dto.id}:register` },
      ]);
      expect(await cashBalance(h, s.cashId)).toBe(10_000_000n);
      const balances = await balancesByCode(h, "a");
      expect(balances["2.4"] ?? 0n).toBe(0n);
      expect(balances["2.1"] ?? 0n).toBe(0n);
      const [audit] = await rows<{ after: Record<string, unknown> }>(
        `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.expense.voided' AND "entityId" = $1`,
        [dto.id],
      );
      expect(audit!.after).toMatchObject({ wasPaid: true });
    });

    it("anular un gasto de la inmobiliaria: reversa de 5.2 y 2.4", async () => {
      const supplierId = await seedSupplier(h, "a");
      const dto = parse(
        await create("ownerA", {
          chargedTo: "agency",
          supplierId,
          category: "other",
          description: "Limpieza",
          amount: 90_000,
          currency: "ARS",
          incurredOn: "2026-08-19",
        }).expect(201),
      );
      parse(await voidExpense("adminA", dto.id).expect(200));
      expect(asRows(await ledgerRows(h, `expense:${dto.id}:register:reversal`))).toEqual([
        ["5.2", "credit", "90000"],
        ["2.4", "debit", "90000"],
      ]);
      const balances = await balancesByCode(h, "a");
      expect(balances["5.2"] ?? 0n).toBe(0n);
    });

    it("la caja desactivada despues del pago no impide anular: la reversa le devuelve la plata", async () => {
      const s = await scene({ funds: 4_000_000 });
      const dto = parse(
        await create("ownerA", {
          ...body(s),
          payNow: { cashAccountId: s.cashId, paidOn: "2026-08-20" },
        }).expect(201),
      );
      // La caja quedo en cero: se puede dar de baja.
      await request(app)
        .put(`/api/v1/management/cash-accounts/${s.cashId}`)
        .set(w.as("ownerA"))
        .send({ isActive: false })
        .expect(200);
      parse(await voidExpense("ownerA", dto.id).expect(200));
      expect(await cashBalance(h, s.cashId)).toBe(4_000_000n);
    });

    it("repetir la anulacion con el mismo motivo: 200 y una sola reversa; con otro motivo: 409 ALREADY_REVERSED", async () => {
      const s = await scene();
      const dto = parse(await create("ownerA", body(s)).expect(201));
      const first = parse(
        await voidExpense("ownerA", dto.id, { reasonCode: "wrong_amount" }).expect(200),
      );
      const before = await footprint();
      const again = parse(
        await voidExpense("ownerA", dto.id, { reasonCode: "wrong_amount" }).expect(200),
      );
      expect(again).toEqual(first);
      const other = await voidExpense("ownerA", dto.id, { reasonCode: "other" }).expect(409);
      expect(other.body.code).toBe("ALREADY_REVERSED");
      expect(await footprint()).toEqual(before);
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(1);
      expect(await countOf("AuditLog", `"action" = 'management.expense.voided'`)).toBe(1);
    });

    it("L19-17 · una parte en una liquidacion EMITIDA: 409 IN_ISSUED_SETTLEMENT y no cambia nada (ni pagado ni registrado)", async () => {
      const s = await scene();
      const registered = parse(await create("ownerA", body(s)).expect(201));
      const paid = parse(
        await create("ownerA", {
          ...body(s, { amount: 1_000_000 }),
          payNow: { cashAccountId: s.cashId, paidOn: "2026-08-20" },
        }).expect(201),
      );
      for (const dto of [registered, paid]) {
        const [share] = await rows<{ id: string }>(
          `SELECT "id" FROM "ExpenseOwnerShare" WHERE "expenseId" = $1 ORDER BY "ownerPersonId" LIMIT 1`,
          [dto.id],
        );
        await issueSettlementWithExpenseShare(h, "a", share!.id);
      }
      const before = await footprint();
      for (const dto of [registered, paid]) {
        const res = await voidExpense("ownerA", dto.id).expect(409);
        expect(res.body.code).toBe("IN_ISSUED_SETTLEMENT");
      }
      expect(await footprint()).toEqual(before);
      expect(parse(await get("ownerA", `${EXPENSES}/${paid.id}`).expect(200)).status).toBe("paid");
    });

    it("el mismo gasto con partes sin liquidar (borrador no marca nada) se anula sin problema", async () => {
      const s = await scene();
      const dto = parse(await create("ownerA", body(s)).expect(201));
      expect(dto.shares.every((x) => x.settlementId === null)).toBe(true);
      await voidExpense("ownerA", dto.id).expect(200);
    });

    it("L22-02 · anular un gasto de B: 404 con el mismo cuerpo que uno inexistente; el agente 403; motivo invalido 422", async () => {
      const s = await scene();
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
          incurredOn: "2026-08-19",
        }).expect(201),
      );
      const own = parse(await create("ownerA", body(s)).expect(201));
      const foreign = await voidExpense("ownerA", b1.id).expect(404);
      const missing = await voidExpense("ownerA", randomUUID()).expect(404);
      expect(JSON.stringify(foreign.body)).toBe(JSON.stringify(missing.body));
      expect((await voidExpense("agentA", own.id).expect(403)).body.code).toBe("FORBIDDEN");
      await voidExpense("ownerA", own.id, { reasonCode: "no-existe" }).expect(422);
      await voidExpense("ownerA", own.id, {}).expect(422);
      expect(parse(await get("ownerB", `${EXPENSES}/${b1.id}`).expect(200)).status).toBe(
        "registered",
      );
    });

    it("un gasto anulado ya no se paga ni se vuelve a anular con otro motivo, y el listado lo muestra como void", async () => {
      const s = await scene();
      const dto = parse(await create("ownerA", body(s)).expect(201));
      await voidExpense("ownerA", dto.id).expect(200);
      const list = await get("ownerA", `${EXPENSES}?status=void`).expect(200);
      expect(list.body.data.items.map((i: { id: string }) => i.id)).toEqual([dto.id]);
      expect(
        (await pay("ownerA", dto.id, { cashAccountId: s.cashId, paidOn: "2026-08-20" }).expect(409))
          .body.code,
      ).toBe("INVALID_TRANSITION");
    });
  });

  // =====================================================================================================================
  describe("carreras: anular contra pagar y contra anular", () => {
    it("pagar y anular a la vez (repetido): se serializan y el resultado es siempre consistente (saldos y caja intactos)", async () => {
      for (let round = 0; round < 5; round += 1) {
        const s = await scene({ funds: 10_000_000 });
        const dto = parse(await create("ownerA", body(s)).expect(201));
        const [paying, voiding] = await Promise.all([
          pay("ownerA", dto.id, { cashAccountId: s.cashId, paidOn: "2026-08-20" }),
          voidExpense("ownerA", dto.id),
        ]);
        // O pago y luego anulacion (200, 200), o anulacion y luego el pago rechazado (200, 409): nunca un gasto pagado y anulado a medias.
        expect(voiding.status).toBe(200);
        if (paying.status === 200) {
          expect(
            await countOf("LedgerTransaction", `"idempotencyKey" = $1`, [
              `expense:${dto.id}:pay:reversal`,
            ]),
          ).toBe(1);
        } else {
          expect(paying.status).toBe(409);
          expect(paying.body.code).toBe("INVALID_TRANSITION");
          expect(
            await countOf("LedgerTransaction", `"idempotencyKey" = $1`, [`expense:${dto.id}:pay`]),
          ).toBe(0);
        }
        expect(parse(await get("ownerA", `${EXPENSES}/${dto.id}`).expect(200)).status).toBe("void");
        expect(await cashBalance(h, s.cashId)).toBe(10_000_000n);
        expect(
          await countOf("LedgerTransaction", `"idempotencyKey" = $1`, [
            `expense:${dto.id}:register:reversal`,
          ]),
        ).toBe(1);
      }
      const balances = await balancesByCode(h, "a");
      expect(balances["2.4"] ?? 0n).toBe(0n);
      expect(balances["2.1"] ?? 0n).toBe(0n);
    });

    it("tres anulaciones simultaneas del mismo gasto: todas 200 y UNA sola reversa", async () => {
      const s = await scene();
      const dto = parse(await create("ownerA", body(s)).expect(201));
      const results = await Promise.all([1, 2, 3].map(() => voidExpense("ownerA", dto.id)));
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await countOf("LedgerTransaction", `"kind" = 'reversal'`)).toBe(1);
      expect(await countOf("AuditLog", `"action" = 'management.expense.voided'`)).toBe(1);
    });

    it("anular a la vez dos gastos del mismo contrato y proveedor (cuentas compartidas): sin interbloqueo", async () => {
      const s = await scene();
      const a = parse(await create("ownerA", body(s)).expect(201));
      const b = parse(await create("ownerA", body(s, { amount: 2_000_000 })).expect(201));
      const results = await Promise.all([voidExpense("ownerA", a.id), voidExpense("ownerA", b.id)]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const balances = await balancesByCode(h, "a");
      expect(balances["2.4"] ?? 0n).toBe(0n);
    });
  });
});
