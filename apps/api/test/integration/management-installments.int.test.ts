import { randomUUID } from "node:crypto";
import {
  RentAdjustmentDetailDtoSchema,
  InstallmentDetailDtoSchema,
  InstallmentListDtoSchema,
  type InstallmentDetailDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import {
  enableManagement,
  seedActiveContract,
  seedAdjustment,
  type SeedContractOptions,
  type SeededContract,
  type SeedTemplate,
  type TenantKey,
} from "./installments-fixtures.js";
import { seedAgencyExpenseId } from "./management-expenses-fixtures.js";

/**
 * Modulo `installments` (GM3-04, D47): `GET /installments`, `GET /installments/:id`, `PUT /installments/:id/lines`,
 * `POST /installments/:id/issue` y `POST /installments/:id/void`. Postgres real con RLS y dos tenants (A y B). Las cuotas no se crean
 * por la API: las genera el job (se usa para sembrar borradores y emitidas). Cubre FUN-16 (edicion, emision y descarte de
 * borradores), SEC-28 (permisos por rol; solo owner y admin emiten y descartan) y la parte de la API de L15-06, L15-07 y D48 O-36/O-37.
 * El aislamiento generico (SEC-01) lo repite la suite de `test/isolation` con los casos de `management-cases.ts`.
 */

const INSTALLMENTS = "/api/v1/management/installments";

describe("gestion · cuotas (GM3-04)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];
  let seeded: Set<string>;
  const mine = <T extends { id: string }>(items: readonly T[]): T[] =>
    items.filter((item) => !seeded.has(item.id));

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
    // La siembra comun deja un contrato activo por tenant: se cierran para que cada prueba parta solo con los suyos.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    // ... y deja una cuota emitida y un borrador por tenant: se apartan para que cada lista cuente solo lo que siembra la prueba.
    seeded = new Set(
      (await h.migrator.query<{ id: string }>(`SELECT "id" FROM "Installment"`)).rows.map(
        (r) => r.id,
      ),
    );
  });

  type As = "ownerA" | "adminA" | "agentA" | "ownerB";
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const put = (as: As, url: string, body: object = {}) =>
    request(app).put(url).set(w.as(as)).send(body);
  const post = (as: As, url: string, body: object = {}) =>
    request(app).post(url).set(w.as(as)).send(body);

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const generate = () => generateInstallments({ sequelize: h.sequelize }, h.clock);

  /** Contrato del tenant con su primera cuota generada por el job al `clock` actual (2026-11-11 por defecto). */
  async function contractWithInstallment(
    over: Partial<SeedContractOptions> = {},
    tenant: TenantKey = "a",
  ): Promise<{ contract: SeededContract; installmentId: string }> {
    const contract = await seedActiveContract(h, {
      tenant,
      startDate: "2026-11-01",
      endDate: "2028-10-31",
      baseRent: 5_000_000,
      first: "2026-11-01",
      shares: [7_000, 3_000],
      ...over,
    });
    await generate();
    const [first] = await rows<{ id: string }>(
      `SELECT "id" FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth"`,
      [contract.id],
    );
    return { contract, installmentId: first!.id };
  }

  const variableExpenses = [
    { kind: "expenses", description: "Expensas", amount: null, fromPeriod: "2026-11-01" },
  ] as const;

  const detail = async (as: As, id: string): Promise<InstallmentDetailDto> =>
    InstallmentDetailDtoSchema.parse(
      (await get(as, `${INSTALLMENTS}/${id}`).expect(200)).body.data,
    );

  const ledgerOf = (installmentId: string) =>
    rows<{ code: string; direction: string; amount: string; personId: string | null; key: string }>(
      `SELECT a."code", e."direction", e."amount"::text AS "amount", a."personId", t."idempotencyKey" AS "key"
         FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
         JOIN "LedgerAccount" a ON a."id" = e."accountId"
        WHERE t."sourceType" = 'installment' AND t."sourceId" = $1 ORDER BY t."id", e."lineNo"`,
      [installmentId],
    );

  // =====================================================================================================================
  describe("feature, sesion y permisos por rol (SEC-28)", () => {
    it("sin la feature `management`: 403 FEATURE_NOT_AVAILABLE en todas las rutas y no cambia nada", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const calls = [
        get("ownerA", INSTALLMENTS),
        get("ownerA", `${INSTALLMENTS}/${installmentId}`),
        put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, { lines: [] }),
        post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`),
        post("ownerA", `${INSTALLMENTS}/${installmentId}/void`, { reasonCode: "entered_in_error" }),
      ];
      for (const call of calls) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      }
      const [row] = await rows<{ status: string }>(
        `SELECT "status" FROM "Installment" WHERE "id" = $1`,
        [installmentId],
      );
      expect(row!.status).toBe("draft");
    });

    it("sin sesion: 401 en todas las rutas", async () => {
      const id = randomUUID();
      for (const call of [
        request(app).get(INSTALLMENTS),
        request(app).get(`${INSTALLMENTS}/${id}`),
        request(app).put(`${INSTALLMENTS}/${id}/lines`).send({}),
        request(app).post(`${INSTALLMENTS}/${id}/issue`).send({}),
        request(app).post(`${INSTALLMENTS}/${id}/void`).send({}),
      ]) {
        await call.expect(401);
      }
    });

    it("el agente lee y completa borradores; emitir y descartar son de owner y admin (403)", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      await get("agentA", INSTALLMENTS).expect(200);
      await get("agentA", `${INSTALLMENTS}/${installmentId}`).expect(200);
      const lines = (await detail("agentA", installmentId)).lines;
      await put("agentA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: lines.map((l) => ({
          kind: l.kind,
          description: l.description,
          amount: l.amount ?? 100_000,
          templateId: l.templateId,
        })),
      }).expect(200);
      for (const call of [
        post("agentA", `${INSTALLMENTS}/${installmentId}/issue`),
        post("agentA", `${INSTALLMENTS}/${installmentId}/void`, { reasonCode: "entered_in_error" }),
      ]) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
      expect((await detail("ownerA", installmentId)).status).toBe("draft");
      expect(await ledgerOf(installmentId)).toEqual([]);
    });
  });

  // =====================================================================================================================
  describe("lectura: lista y detalle", () => {
    it("lista con filtros por contrato, estado, periodo y vencidas; el estado `vencida` se deduce con la zona horaria", async () => {
      const { contract } = await contractWithInstallment({
        startDate: "2026-09-01",
        first: "2026-09-01",
        templates: [],
      }); // sep, oct y nov emitidas (hoy 2026-11-11, dueDay 10)
      await contractWithInstallment({ templates: variableExpenses }); // otro contrato con un borrador de noviembre

      const all = InstallmentListDtoSchema.parse(
        (await get("ownerA", INSTALLMENTS).expect(200)).body.data,
      );
      expect(mine(all.items).map((i) => i.periodMonth)).toEqual([
        "2026-11-01",
        "2026-11-01",
        "2026-10-01",
        "2026-09-01",
      ]);
      const overdue = InstallmentListDtoSchema.parse(
        (await get("ownerA", `${INSTALLMENTS}?overdue=true`).expect(200)).body.data,
      );
      // Hoy es el 11: las tres de sep, oct y nov del contrato 1 vencieron el dia 10; el borrador no esta vencido.
      expect(mine(overdue.items).map((i) => [i.periodMonth, i.isOverdue, i.daysOverdue])).toEqual([
        ["2026-11-01", true, 1],
        ["2026-10-01", true, 32],
        ["2026-09-01", true, 62],
      ]);
      const notOverdue = InstallmentListDtoSchema.parse(
        (await get("ownerA", `${INSTALLMENTS}?overdue=false`).expect(200)).body.data,
      );
      expect(mine(notOverdue.items).map((i) => i.status)).toEqual(["draft"]);

      const byContract = InstallmentListDtoSchema.parse(
        (await get("ownerA", `${INSTALLMENTS}?contractId=${contract.id}&status=issued`).expect(200))
          .body.data,
      );
      expect(byContract.total).toBe(3);
      expect(byContract.items.every((i) => i.contractId === contract.id)).toBe(true);
      const byPeriod = InstallmentListDtoSchema.parse(
        (await get("ownerA", `${INSTALLMENTS}?period=2026-10-01`).expect(200)).body.data,
      );
      expect(byPeriod.items.map((i) => i.periodMonth)).toEqual(["2026-10-01"]);
      const paged = InstallmentListDtoSchema.parse(
        (await get("ownerA", `${INSTALLMENTS}?page=2&pageSize=3`).expect(200)).body.data,
      );
      const total = 4 + seeded.size / 2; // la siembra deja dos cuotas por tenant
      expect(paged).toMatchObject({
        page: 2,
        pageSize: 3,
        total,
        totalPages: Math.ceil(total / 3),
      });
      expect(paged.items).toHaveLength(total - 3);

      // Mismo dia en otra zona: el 10 a las 22:00 en Cordoba todavia no esta vencida.
      h.clock.set("2026-11-11T00:30:00Z"); // 10-nov 21:30 en Cordoba
      const early = InstallmentListDtoSchema.parse(
        (
          await get("ownerA", `${INSTALLMENTS}?contractId=${contract.id}&period=2026-11-01`).expect(
            200,
          )
        ).body.data,
      );
      expect(early.items[0]).toMatchObject({ isOverdue: false, daysOverdue: 0 });
      expect(JSON.stringify(early)).not.toContain(h.seed.a.id);
    });

    it("el listado y el detalle de A no muestran cuotas de B; la cuota de B es 404 identico a una inexistente", async () => {
      await contractWithInstallment({ templates: variableExpenses });
      const { installmentId: foreign } = await contractWithInstallment(
        { templates: variableExpenses },
        "b",
      );
      const list = InstallmentListDtoSchema.parse(
        (await get("ownerA", INSTALLMENTS).expect(200)).body.data,
      );
      expect(list.items.map((i) => i.id)).not.toContain(foreign);
      expect(mine(list.items)).toHaveLength(1);
      expect(list.total).toBe(1 + seeded.size / 2);
      const stranger = await get("ownerA", `${INSTALLMENTS}/${foreign}`).expect(404);
      const unknown = await get("ownerA", `${INSTALLMENTS}/${randomUUID()}`).expect(404);
      expect(stranger.body).toEqual(unknown.body);
      for (const call of [
        put("ownerA", `${INSTALLMENTS}/${foreign}/lines`, {
          lines: [{ kind: "rent", description: "Alquiler", amount: 1_000 }],
        }),
        post("ownerA", `${INSTALLMENTS}/${foreign}/issue`),
        post("ownerA", `${INSTALLMENTS}/${foreign}/void`, { reasonCode: "entered_in_error" }),
      ]) {
        const res = await call.expect(404);
        expect(res.body).toEqual(unknown.body);
      }
      expect((await detail("ownerB", foreign)).status).toBe("draft");
    });

    it("el detalle valida contra el contrato de packages/shared y no expone el tenant ni los asientos", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      const res = await get("ownerA", `${INSTALLMENTS}/${installmentId}`).expect(200);
      const dto = InstallmentDetailDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        status: "draft",
        reviewReason: "variable_amount",
        totalAmount: 5_000_000,
        paidAmount: 0,
        balanceAmount: 5_000_000,
        interestFromDate: null,
        issuedAt: null,
        dueDate: "2026-11-10",
      });
      expect(dto.lines.map((l) => [l.position, l.kind, l.amount])).toEqual([
        [1, "rent", 5_000_000],
        [2, "expenses", null],
      ]);
      expect(res.text).not.toContain("tenantId");
      expect(res.text).not.toContain("issueTransactionId");
    });
  });

  // =====================================================================================================================
  describe("PUT /installments/:id/lines (borradores)", () => {
    it("completa la linea variable: reemplaza las lineas, recalcula el total y deja `AuditLog` sin datos personales", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      const before = await detail("ownerA", installmentId);
      const template = before.lines[1]!.templateId;
      const res = await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: [
          { kind: "rent", description: "Alquiler", amount: 5_000_000 },
          {
            kind: "expenses",
            description: "Expensas octubre",
            amount: 350_000,
            templateId: template,
          },
          { kind: "discount", description: "Bonificación", amount: -50_000 },
        ],
      }).expect(200);
      const dto = InstallmentDetailDtoSchema.parse(res.body.data);
      expect(dto.status).toBe("draft");
      expect(dto.totalAmount).toBe(5_300_000);
      expect(
        dto.lines.map((l) => [l.position, l.kind, l.description, l.amount, l.templateId]),
      ).toEqual([
        [1, "rent", "Alquiler", 5_000_000, null],
        [2, "expenses", "Expensas octubre", 350_000, template],
        [3, "discount", "Bonificación", -50_000, null],
      ]);
      const audit = await rows<{
        userId: string;
        before: Record<string, unknown> | null;
        after: Record<string, unknown>;
      }>(
        `SELECT "userId","before","after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.installment.lines_replaced'`,
        [installmentId],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]!.userId).toBe(w.userId.ownerA);
      expect(audit[0]!.after).toMatchObject({ lineCount: 3, totalAmount: 5_300_000 });
      expect(JSON.stringify(audit[0]!.after)).not.toMatch(/Expensas|Bonificaci/);
      // H6: `before` lleva el total y la cantidad de lineas anteriores, y nada mas (ni descripciones ni nombres).
      expect(audit[0]!.before).toEqual({
        totalAmount: before.totalAmount,
        lineCount: before.lines.length,
      });
      expect(JSON.stringify(audit[0]!.before)).not.toMatch(/Alquiler|Expensas/);
    });

    it("409 INVALID_TRANSITION si la cuota ya no es borrador (emitida o descartada) y no se toca", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      const lines = [{ kind: "rent", description: "Alquiler", amount: 5_000_000 }];
      await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, { lines }).expect(200);
      await post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`).expect(200);
      const issued = await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: [{ kind: "rent", description: "Otro", amount: 1 }],
      }).expect(409);
      expect(issued.body.code).toBe("INVALID_TRANSITION");

      const second = await contractWithInstallment({ templates: variableExpenses });
      await post("ownerA", `${INSTALLMENTS}/${second.installmentId}/void`, {
        reasonCode: "entered_in_error",
      }).expect(200);
      const voided = await put("ownerA", `${INSTALLMENTS}/${second.installmentId}/lines`, {
        lines,
      }).expect(409);
      expect(voided.body.code).toBe("INVALID_TRANSITION");
      expect((await detail("ownerA", installmentId)).lines.map((l) => l.description)).toEqual([
        "Alquiler",
      ]);
    });

    it("422: monto con el signo equivocado, descuento positivo, total negativo, mas de 50 lineas, sin lineas", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      const url = `${INSTALLMENTS}/${installmentId}/lines`;
      const invalid: object[] = [
        { lines: [{ kind: "rent", description: "Alquiler", amount: -1 }] },
        {
          lines: [
            { kind: "rent", description: "Alquiler", amount: 100 },
            { kind: "discount", description: "Desc", amount: 50 },
          ],
        },
        {
          lines: [
            { kind: "rent", description: "Alquiler", amount: 100 },
            { kind: "discount", description: "Desc", amount: -150 },
          ],
        },
        { lines: [] },
        {
          lines: Array.from({ length: 51 }, () => ({
            kind: "charge",
            description: "Cargo",
            amount: 1,
          })),
        },
        { lines: [{ kind: "rent", description: "Alquiler", amount: 1.5 }] },
      ];
      for (const body of invalid) {
        const res = await put("ownerA", url, body);
        expect([422], JSON.stringify(body).slice(0, 80)).toContain(res.status);
        expect(res.body.code).toBe("VALIDATION_ERROR");
      }
      expect((await detail("ownerA", installmentId)).lines).toHaveLength(2);
    });

    it("un `tenantId` en el cuerpo se descarta: la cuota y su auditoria son siempre del tenant de la sesion", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        tenantId: h.seed.b.id,
        lines: [{ kind: "rent", description: "Alquiler", amount: 100, tenantId: h.seed.b.id }],
      }).expect(200);
      const audit = await rows<{ tenantId: string }>(
        `SELECT "tenantId" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.installment.lines_replaced'`,
        [installmentId],
      );
      expect(audit).toEqual([{ tenantId: h.seed.a.id }]);
      const stored = await rows<{ tenantId: string }>(
        `SELECT "tenantId" FROM "InstallmentLine" WHERE "installmentId" = $1`,
        [installmentId],
      );
      expect(stored).toEqual([{ tenantId: h.seed.a.id }]);
    });

    it("422: un `templateId` de otro contrato o un gasto que la cuota no traia", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      const other = await contractWithInstallment({ templates: variableExpenses });
      const foreignTemplate = (await detail("ownerA", other.installmentId)).lines[1]!.templateId!;
      const url = `${INSTALLMENTS}/${installmentId}/lines`;
      const withTemplate = await put("ownerA", url, {
        lines: [
          { kind: "expenses", description: "Expensas", amount: 100, templateId: foreignTemplate },
        ],
      }).expect(422);
      expect(withTemplate.body.errors[0].field).toBe("lines.0.templateId");
      const withExpense = await put("ownerA", url, {
        lines: [
          {
            kind: "charge",
            description: "Reintegro",
            amount: 100,
            reimbursesExpenseId: randomUUID(),
          },
        ],
      }).expect(422);
      expect(withExpense.body.errors[0].field).toBe("lines.0.reimbursesExpenseId");
      expect((await detail("ownerA", installmentId)).lines).toHaveLength(2);
    });

    it("conserva el vinculo con el gasto reintegrado cuando el cliente lo devuelve tal como lo recibio", async () => {
      // Desde la 067 el gasto debe existir (FK compuesta): se siembra uno real.
      const expenseId = await seedAgencyExpenseId(h, "a");
      const { installmentId } = await contractWithInstallment({
        templates: [
          {
            kind: "charge",
            description: "Reintegro",
            amount: 100_000,
            fromPeriod: "2026-11-01",
            toPeriod: "2026-11-01",
            reimbursesExpenseId: expenseId,
          },
          { kind: "expenses", description: "Expensas", amount: null, fromPeriod: "2026-11-01" },
        ],
      });
      const current = await detail("ownerA", installmentId);
      const charge = current.lines.find((l) => l.kind === "charge")!;
      expect(charge.reimbursesExpenseId).toBe(expenseId);
      const res = await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: current.lines.map((l) => ({
          kind: l.kind,
          description: l.description,
          amount: l.amount ?? 200_000,
          templateId: l.templateId,
          reimbursesExpenseId: l.reimbursesExpenseId,
        })),
      }).expect(200);
      const lines = InstallmentDetailDtoSchema.parse(res.body.data).lines;
      expect(lines.find((l) => l.kind === "charge")!.reimbursesExpenseId).toBe(expenseId);
    });
  });

  // =====================================================================================================================
  describe("POST /installments/:id/issue", () => {
    it("emite el borrador completo: asiento A por linea y por propietario, `issued`, auditoria y estado derivado", async () => {
      const { contract, installmentId } = await contractWithInstallment({
        templates: variableExpenses,
      });
      const template = (await detail("ownerA", installmentId)).lines[1]!.templateId;
      await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: [
          { kind: "rent", description: "Alquiler", amount: 5_000_000 },
          { kind: "expenses", description: "Expensas", amount: 350_000, templateId: template },
        ],
      }).expect(200);
      const res = await post("adminA", `${INSTALLMENTS}/${installmentId}/issue`).expect(200);
      const dto = InstallmentDetailDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        status: "issued",
        reviewReason: null,
        totalAmount: 5_350_000,
        paidAmount: 0,
        balanceAmount: 5_350_000,
        interestFromDate: "2026-11-10",
      });
      expect(dto.issuedAt).toBe("2026-11-11T12:00:00.000Z");

      const posted = await ledgerOf(installmentId);
      expect(posted.every((e) => e.key === `installment:${installmentId}:issue`)).toBe(true);
      expect(posted.filter((e) => e.direction === "debit")).toMatchObject([
        { code: "1.4", amount: "5350000" },
      ]);
      // 70 % / 30 % por linea: 3.500.000 + 245.000 y 1.500.000 + 105.000.
      const credit = new Map(
        posted.filter((e) => e.direction === "credit").map((e) => [e.personId, e.amount]),
      );
      expect(credit.get(contract.ownerIds[0]!)).toBe("3745000");
      expect(credit.get(contract.ownerIds[1]!)).toBe("1605000");

      const audit = await rows<{ userId: string }>(
        `SELECT "userId" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.installment.issued'`,
        [installmentId],
      );
      expect(audit.map((a) => a.userId)).toEqual([w.userId.adminA]);
      // Lo emitido es inmutable: el job no la regenera ni cambia su asiento.
      await generate();
      expect(await ledgerOf(installmentId)).toEqual(posted);
    });

    it("409 INVALID_TRANSITION al emitir de nuevo; dos emisiones en paralelo dejan un solo asiento", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: [{ kind: "rent", description: "Alquiler", amount: 5_000_000 }],
      }).expect(200);
      const [x, y] = await Promise.all([
        post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`),
        post("adminA", `${INSTALLMENTS}/${installmentId}/issue`),
      ]);
      expect([x.status, y.status].sort()).toEqual([200, 409]);
      expect((x.status === 409 ? x : y).body.code).toBe("INVALID_TRANSITION");
      const posted = await ledgerOf(installmentId);
      expect(posted).toHaveLength(3); // 1.4 + dos propietarios (70/30)
      const again = await post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`).expect(409);
      expect(again.body.code).toBe("INVALID_TRANSITION");
      expect(await ledgerOf(installmentId)).toHaveLength(3);
    });

    it("422 si falta el monto de una linea (D48 O-36) o el total es 0 o negativo (D48 O-37); nada se asienta", async () => {
      // 1) la linea variable sigue sin monto
      const variable = await contractWithInstallment({ templates: variableExpenses });
      const incomplete = await post(
        "ownerA",
        `${INSTALLMENTS}/${variable.installmentId}/issue`,
      ).expect(422);
      expect(incomplete.body.code).toBe("VALIDATION_ERROR");
      expect(incomplete.body.errors[0].field).toBe("lines");
      // 2) periodo parcial: el alquiler esta sin monto
      const partial = await contractWithInstallment({ startDate: "2026-11-15", templates: [] });
      expect((await detail("ownerA", partial.installmentId)).reviewReason).toBe("partial_period");
      await post("ownerA", `${INSTALLMENTS}/${partial.installmentId}/issue`).expect(422);
      // 3) total negativo generado por el job
      const negative = await contractWithInstallment({
        templates: [
          {
            kind: "discount",
            description: "Bonificación",
            amount: 9_000_000,
            fromPeriod: "2026-11-01",
          },
        ],
      });
      const draft = await detail("ownerA", negative.installmentId);
      expect(draft).toMatchObject({
        status: "draft",
        reviewReason: "negative_total",
        // O-37: el DTO publica el total real del borrador (5.000.000 de alquiler - 9.000.000 de bonificacion), con el saldo en 0.
        totalAmount: -4_000_000,
        balanceAmount: 0,
      });
      await post("ownerA", `${INSTALLMENTS}/${negative.installmentId}/issue`).expect(422);
      for (const id of [variable.installmentId, partial.installmentId, negative.installmentId]) {
        expect(await ledgerOf(id)).toEqual([]);
        expect((await detail("ownerA", id)).status).toBe("draft");
      }
      // Corregido el monto, la misma cuota se emite.
      await put("ownerA", `${INSTALLMENTS}/${negative.installmentId}/lines`, {
        lines: [
          { kind: "rent", description: "Alquiler", amount: 5_000_000 },
          { kind: "discount", description: "Bonificación", amount: -1_000_000 },
        ],
      }).expect(200);
      const ok = await post("ownerA", `${INSTALLMENTS}/${negative.installmentId}/issue`).expect(
        200,
      );
      expect(InstallmentDetailDtoSchema.parse(ok.body.data)).toMatchObject({
        status: "issued",
        totalAmount: 4_000_000,
      });
      // Total cero: un descuento que iguala al alquiler tampoco se emite (la base exige total >= 1).
      const zero = await contractWithInstallment({ templates: variableExpenses });
      await put("ownerA", `${INSTALLMENTS}/${zero.installmentId}/lines`, {
        lines: [
          { kind: "rent", description: "Alquiler", amount: 100 },
          { kind: "discount", description: "Bonificación", amount: -100 },
        ],
      }).expect(200);
      const none = await post("ownerA", `${INSTALLMENTS}/${zero.installmentId}/issue`).expect(422);
      expect(none.body.errors[0].field).toBe("lines");
      expect(await ledgerOf(zero.installmentId)).toEqual([]);
    });
  });

  // =====================================================================================================================
  describe("POST /installments/:id/issue con un ajuste abierto (L15-08, O-34)", () => {
    const INDEXED = {
      indexType: "ipc",
      adjustEveryMonths: 3,
      templates: variableExpenses,
    } as const;

    /** Inserta un ajuste como `migrator` (el job no lo produciria en estas fechas). */
    async function adjustment(
      contractId: string,
      period: string,
      status: "pending_index" | "proposed" | "applied" | "skipped" | "reverted",
      tenant: TenantKey = "a",
    ): Promise<void> {
      const levels = status !== "pending_index" && status !== "skipped";
      await h.migrator.query(
        `INSERT INTO "RentAdjustment"
           ("tenantId","contractId","effectivePeriod","status","previousAmount","newAmount","startIndexDate","startIndexE6",
            "endIndexDate","endIndexE6","skipReason")
         VALUES ($1,$2,$3,$4,5000000,$5,'2025-11-01',$6,'2026-02-01',$7,$8)`,
        [
          h.seed[tenant].id,
          contractId,
          period,
          status,
          status === "pending_index" || status === "skipped" ? null : 5_500_000,
          levels ? 100_000_000 : null,
          levels ? 110_000_000 : null,
          status === "skipped" ? "other" : null,
        ],
      );
    }

    async function completeLines(installmentId: string): Promise<void> {
      await put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: [{ kind: "rent", description: "Alquiler", amount: 5_000_000 }],
      }).expect(200);
    }

    it.each([
      ["pending_index", "2026-11-01"],
      ["proposed", "2026-11-01"],
      ["pending_index", "2026-08-01"],
      ["proposed", "2026-08-01"],
    ] as const)(
      "409 ADJUSTMENT_ORDER con un ajuste %s del periodo %s: la cuota sigue en borrador y no se asienta",
      async (status, period) => {
        const { contract, installmentId } = await contractWithInstallment(INDEXED);
        await completeLines(installmentId);
        await adjustment(contract.id, period, status);
        for (const as of ["ownerA", "adminA"] as const) {
          const res = await post(as, `${INSTALLMENTS}/${installmentId}/issue`).expect(409);
          expect(res.body.code).toBe("ADJUSTMENT_ORDER");
        }
        expect((await detail("ownerA", installmentId)).status).toBe("draft");
        expect(await ledgerOf(installmentId)).toEqual([]);
        expect(
          await rows(`SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" = $2`, [
            installmentId,
            "management.installment.issued",
          ]),
        ).toEqual([]);
      },
    );

    it("un ajuste resuelto (applied, skipped, reverted) o de un periodo posterior no bloquea la emision", async () => {
      for (const [status, period] of [
        ["applied", "2026-11-01"],
        ["skipped", "2026-08-01"],
        ["reverted", "2026-11-01"],
        ["proposed", "2027-02-01"],
        ["pending_index", "2027-02-01"],
      ] as const) {
        const { contract, installmentId } = await contractWithInstallment(INDEXED);
        await completeLines(installmentId);
        await adjustment(contract.id, period, status);
        const res = await post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`).expect(200);
        expect(InstallmentDetailDtoSchema.parse(res.body.data).status).toBe("issued");
        // Cada vuelta usa un contrato propio: no se arrastran ajustes de una a otra.
      }
    });

    it("al resolver el ajuste abierto, la misma cuota se emite", async () => {
      const { contract, installmentId } = await contractWithInstallment(INDEXED);
      await completeLines(installmentId);
      await adjustment(contract.id, "2026-11-01", "pending_index");
      await post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`).expect(409);
      await h.migrator.query(
        `UPDATE "RentAdjustment" SET "status" = 'skipped', "skipReason" = 'other' WHERE "contractId" = $1`,
        [contract.id],
      );
      await post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`).expect(200);
    });

    it("el ajuste de otro contrato o de otro tenant no bloquea", async () => {
      const { contract: other } = await contractWithInstallment(INDEXED, "b");
      const { installmentId } = await contractWithInstallment(INDEXED);
      await completeLines(installmentId);
      await adjustment(other.id, "2026-11-01", "pending_index", "b");
      await post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`).expect(200);
    });
  });

  // =====================================================================================================================
  describe("POST /installments/:id/void (descartar borrador)", () => {
    it("descarta el borrador: `void`, sin asiento, con auditoria y el motivo codificado", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      const res = await post("ownerA", `${INSTALLMENTS}/${installmentId}/void`, {
        reasonCode: "entered_in_error",
      }).expect(200);
      const dto = InstallmentDetailDtoSchema.parse(res.body.data);
      expect(dto.status).toBe("void");
      expect(dto.voidedAt).toBe("2026-11-11T12:00:00.000Z");
      expect(await ledgerOf(installmentId)).toEqual([]);
      const audit = await rows<{ after: Record<string, unknown>; userId: string }>(
        `SELECT "userId","after" FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'management.installment.voided'`,
        [installmentId],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        userId: w.userId.ownerA,
        after: { reasonCode: "entered_in_error", wasDraft: true },
      });
      // Descartar de nuevo, o emitirla, es 409.
      expect(
        (
          await post("ownerA", `${INSTALLMENTS}/${installmentId}/void`, {
            reasonCode: "entered_in_error",
          }).expect(409)
        ).body.code,
      ).toBe("INVALID_TRANSITION");
      expect(
        (await post("ownerA", `${INSTALLMENTS}/${installmentId}/issue`).expect(409)).body.code,
      ).toBe("INVALID_TRANSITION");
    });

    it("422 sin motivo o con un motivo que no existe; una cuota emitida SIN cobros se anula con su reversa (GM4-06, L22-09)", async () => {
      const { installmentId } = await contractWithInstallment({ templates: variableExpenses });
      for (const body of [{}, { reasonCode: "porque-si" }, { reasonCode: 7 }]) {
        const res = await post("ownerA", `${INSTALLMENTS}/${installmentId}/void`, body);
        expect(res.status).toBe(422);
      }
      expect((await detail("ownerA", installmentId)).status).toBe("draft");
      const issued = await contractWithInstallment({ templates: [] });
      expect((await detail("ownerA", issued.installmentId)).status).toBe("issued");
      await post("ownerA", `${INSTALLMENTS}/${issued.installmentId}/void`, {
        reasonCode: "entered_in_error",
      }).expect(200);
      expect((await detail("ownerA", issued.installmentId)).status).toBe("void");
      // El asiento A sigue en el libro y su reversa lo cancela (el detalle de la anulacion esta en management-installments-void).
      expect(await ledgerOf(issued.installmentId)).not.toEqual([]);
      expect(
        await rows(`SELECT 1 FROM "LedgerTransaction" WHERE "kind" = 'reversal'`),
      ).toHaveLength(1);
    });

    it("el periodo descartado vuelve a generarse en la proxima corrida (una anulada se puede volver a emitir) sin tocar a B", async () => {
      const { contract, installmentId } = await contractWithInstallment({
        templates: variableExpenses,
      });
      await contractWithInstallment({ templates: variableExpenses }, "b");
      await post("ownerA", `${INSTALLMENTS}/${installmentId}/void`, {
        reasonCode: "entered_in_error",
      }).expect(200);
      const before = await snapshotTenant(h.migrator, h.seed.b.id);
      await generateInstallments({ sequelize: h.sequelize }, h.clock, { tenantIds: [h.seed.a.id] });
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
      const list = await rows<{ id: string; status: string }>(
        `SELECT "id","status" FROM "Installment" WHERE "contractId" = $1 ORDER BY "createdAt"`,
        [contract.id],
      );
      expect(list.map((i) => i.status)).toEqual(["void", "draft"]);
    });
  });

  // =====================================================================================================================
  describe("revision de seguridad GM3: revertir un ajuste y emitir cuotas (O-40, H1, H2)", () => {
    const ADJUSTMENTS = "/api/v1/management/adjustments";
    const BASE_RENT = 5_000_000;
    const ADJUSTED_RENT = 5_500_000;
    /** Reloj por defecto: 2026-11-11, asi que con el primer periodo en septiembre hay 3 periodos vencidos (sep, oct, nov). */
    const everyPeriod: SeedTemplate[] = [
      { kind: "expenses", description: "Expensas", amount: null, fromPeriod: "2026-09-01" },
    ];
    const septemberOnly: SeedTemplate[] = [
      {
        kind: "expenses",
        description: "Expensas",
        amount: null,
        fromPeriod: "2026-09-01",
        toPeriod: "2026-09-01",
      },
    ];

    /** Solo noviembre (el periodo en curso) vencido: la unica cuota que genera el job es la de P. */
    const novemberOnly: SeedTemplate[] = [
      {
        kind: "expenses",
        description: "Expensas",
        amount: null,
        fromPeriod: "2026-11-01",
        toPeriod: "2026-11-01",
      },
    ];

    /**
     * Contrato con el ajuste de P YA aplicado (alquiler 5.500.000), sin cuotas todavia. P es septiembre (con octubre y noviembre
     * vencidos tambien) o, con `single`, noviembre (el unico periodo vencido).
     */
    async function adjustedContract(templates: SeedTemplate[], single = false) {
      const effective = single ? "2026-11-01" : "2026-09-01";
      const contract = await seedActiveContract(h, {
        tenant: "a",
        startDate: single ? "2026-08-01" : "2026-06-01",
        endDate: "2028-05-31",
        baseRent: BASE_RENT,
        first: effective,
        indexType: "ipc",
        adjustEveryMonths: 3,
        templates,
      });
      const adjustmentId = await seedAdjustment(h, "a", contract.id, {
        effectivePeriod: effective,
        status: "applied",
        previousAmount: BASE_RENT,
        newAmount: ADJUSTED_RENT,
      });
      await h.migrator.query(
        `UPDATE "LeaseContract" SET "currentRentAmount" = $2, "currentRentFrom" = $3::date, "adjustmentAnchor" = $3::date
          WHERE "id" = $1`,
        [contract.id, ADJUSTED_RENT, effective],
      );
      return { contract, adjustmentId };
    }

    const installmentsOf = (contractId: string) =>
      rows<{ id: string; period: string; status: string; total: string }>(
        `SELECT "id", to_char("periodMonth",'YYYY-MM-DD') AS period, "status", "totalAmount"::text AS total
           FROM "Installment" WHERE "contractId" = $1 ORDER BY "periodMonth", "createdAt"`,
        [contractId],
      );
    const adjustmentState = async (adjustmentId: string, contractId: string) => ({
      status: (
        await rows<{ status: string }>(`SELECT "status" FROM "RentAdjustment" WHERE "id" = $1`, [
          adjustmentId,
        ])
      )[0]!.status,
      rent: (
        await rows<{ rent: string }>(
          `SELECT "currentRentAmount"::text AS rent FROM "LeaseContract" WHERE "id" = $1`,
          [contractId],
        )
      )[0]!.rent,
    });
    const rentLines = (installmentId: string) =>
      rows<{ amount: string }>(
        `SELECT "amount"::text AS amount FROM "InstallmentLine" WHERE "installmentId" = $1 AND "kind" = 'rent'`,
        [installmentId],
      );
    const generateTimes = async (times: number): Promise<void> => {
      for (let i = 0; i < times; i += 1) await generate();
    };

    /** Completa las lineas de un borrador para poder emitirlo. */
    const completeDraft = (installmentId: string, rent = ADJUSTED_RENT) =>
      put("ownerA", `${INSTALLMENTS}/${installmentId}/lines`, {
        lines: [
          { kind: "rent", description: "Alquiler", amount: rent },
          { kind: "expenses", description: "Expensas", amount: 100_000 },
        ],
      }).expect(200);

    it("O-40 · revertir con la cuota de P+1 EMITIDA (la de P en borrador): 409 ADJUSTMENT_PERIOD_ISSUED y nada cambia", async () => {
      const { contract, adjustmentId } = await adjustedContract(septemberOnly);
      await generateTimes(3);
      expect((await installmentsOf(contract.id)).map((i) => [i.period, i.status])).toEqual([
        ["2026-09-01", "draft"],
        ["2026-10-01", "issued"],
        ["2026-11-01", "issued"],
      ]);
      const res = await post("ownerA", `${ADJUSTMENTS}/${adjustmentId}/revert`).expect(409);
      expect(res.body.code).toBe("ADJUSTMENT_PERIOD_ISSUED");
      expect(await adjustmentState(adjustmentId, contract.id)).toEqual({
        status: "applied",
        rent: String(ADJUSTED_RENT),
      });
      expect((await installmentsOf(contract.id)).map((i) => i.status)).toEqual([
        "draft",
        "issued",
        "issued",
      ]);
      expect(
        await rows(
          `SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" LIKE '%adjustment.reverted'`,
          [adjustmentId],
        ),
      ).toEqual([]);
    });

    it("O-40 · revertir con borradores de P y de P+1: OK, los borradores quedan anulados y el job los regenera con el monto previo", async () => {
      const { contract, adjustmentId } = await adjustedContract(everyPeriod);
      await generateTimes(3);
      const drafts = await installmentsOf(contract.id);
      expect(drafts.map((i) => [i.period, i.status])).toEqual([
        ["2026-09-01", "draft"],
        ["2026-10-01", "draft"],
        ["2026-11-01", "draft"],
      ]);
      for (const draft of drafts) {
        expect((await rentLines(draft.id)).map((l) => l.amount)).toEqual([String(ADJUSTED_RENT)]);
      }

      const reverted = await post("ownerA", `${ADJUSTMENTS}/${adjustmentId}/revert`).expect(200);
      // El panel avisa cuantos borradores se anularon.
      expect(RentAdjustmentDetailDtoSchema.parse(reverted.body.data).discardedDrafts).toBe(3);
      expect(await adjustmentState(adjustmentId, contract.id)).toEqual({
        status: "reverted",
        rent: String(BASE_RENT),
      });
      expect((await installmentsOf(contract.id)).map((i) => i.status)).toEqual([
        "void",
        "void",
        "void",
      ]);
      // Sin asiento (eran borradores) y con su constancia en AuditLog, solo ids y el motivo.
      expect(
        await rows(`SELECT 1 FROM "LedgerTransaction" WHERE "sourceType" = 'installment'`),
      ).toEqual([]);
      const voided = await rows<{ entityId: string; after: Record<string, unknown> }>(
        `SELECT "entityId", "after" FROM "AuditLog" WHERE "action" = 'management.installment.voided' AND "entityId" = ANY($1::uuid[])`,
        [drafts.map((d) => d.id)],
      );
      expect(voided).toHaveLength(3);
      for (const row of voided) expect(row.after).toMatchObject({ reason: "adjustment_reverted" });

      await generateTimes(3);
      const regenerated = (await installmentsOf(contract.id)).filter((i) => i.status !== "void");
      expect(regenerated.map((i) => [i.period, i.status])).toEqual([
        ["2026-09-01", "draft"],
        ["2026-10-01", "draft"],
        ["2026-11-01", "draft"],
      ]);
      for (const draft of regenerated) {
        expect((await rentLines(draft.id)).map((l) => l.amount)).toEqual([String(BASE_RENT)]);
      }
    });

    it("H2 · emitir bloquea PRIMERO el contrato: espera a quien lo tiene y, si el ajuste se revirtio mientras, no emite", async () => {
      const { contract, adjustmentId } = await adjustedContract(novemberOnly, true);
      await generate();
      const [draft] = await installmentsOf(contract.id);
      await completeDraft(draft!.id);

      let settled = false;
      let pending: Promise<request.Response> | undefined;
      await h.migrator.query("BEGIN");
      try {
        await h.migrator.query(`SELECT "id" FROM "LeaseContract" WHERE "id" = $1 FOR UPDATE`, [
          contract.id,
        ]);
        pending = post("ownerA", `${INSTALLMENTS}/${draft!.id}/issue`).then((res) => {
          settled = true;
          return res;
        });
        // Espera (por condicion, sin dormir a ciegas) a que algun backend este esperando un bloqueo: la emision.
        for (let attempt = 0; attempt < 250 && !settled; attempt += 1) {
          const waiting = await rows<{ n: string }>(
            `SELECT count(*)::text AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
          );
          if (Number(waiting[0]!.n) > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(settled).toBe(false);
        // Mientras tanto, "alguien" revierte el ajuste y descarta el borrador (como lo hace `revert`).
        await h.migrator.query(
          `UPDATE "RentAdjustment" SET "status" = 'reverted' WHERE "id" = $1`,
          [adjustmentId],
        );
        await h.migrator.query(
          `UPDATE "LeaseContract" SET "currentRentAmount" = $2, "currentRentFrom" = NULL, "adjustmentAnchor" = '2026-08-01' WHERE "id" = $1`,
          [contract.id, BASE_RENT],
        );
        await h.migrator.query(
          `UPDATE "Installment" SET "status" = 'void', "voidedAt" = now() WHERE "id" = $1`,
          [draft!.id],
        );
        await h.migrator.query("COMMIT");
      } catch (error) {
        await h.migrator.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
      const res = await pending!;
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      expect((await installmentsOf(contract.id)).map((i) => i.status)).toEqual(["void"]);
      expect(await ledgerOf(draft!.id)).toEqual([]);
    });

    it("H2 · carrera real emitir vs revertir el mismo periodo: gana uno solo y nunca queda una cuota emitida con el monto de un ajuste revertido", async () => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const { contract, adjustmentId } = await adjustedContract(novemberOnly, true);
        await generate();
        const [draft] = await installmentsOf(contract.id);
        await completeDraft(draft!.id);
        const [issue, revert] = await Promise.all([
          post("ownerA", `${INSTALLMENTS}/${draft!.id}/issue`),
          post("ownerA", `${ADJUSTMENTS}/${adjustmentId}/revert`),
        ]);
        const state = await adjustmentState(adjustmentId, contract.id);
        const issued = (await installmentsOf(contract.id)).filter((i) => i.status === "issued");
        if (issue.status === 200) {
          expect(revert.status).toBe(409);
          expect(revert.body.code).toBe("ADJUSTMENT_PERIOD_ISSUED");
          expect(state).toEqual({ status: "applied", rent: String(ADJUSTED_RENT) });
          expect(issued).toHaveLength(1);
        } else {
          expect(issue.status).toBe(409);
          expect(revert.status).toBe(200);
          expect(issue.body.code).toBe("INVALID_TRANSITION");
          expect(state).toEqual({ status: "reverted", rent: String(BASE_RENT) });
          expect(issued).toEqual([]);
        }
      }
    });
  });
});
