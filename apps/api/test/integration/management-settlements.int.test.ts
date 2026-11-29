import { randomUUID } from "node:crypto";
import {
  OwnerPendingDtoSchema,
  SETTLEMENT_PDF_LEGEND,
  SettlementDetailDtoSchema,
  SettlementListDtoSchema,
  SettlementPdfLinkDtoSchema,
  settlementPayKey,
  type SettlementDetailDto,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SETTLEMENT_RESENDS_PER_USER_PER_HOUR } from "../../src/modules/settlements/settlements.routes.js";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { extractPdfText } from "../../test-utils/pdf-text.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { enableManagement, type SeedContractOptions } from "./installments-fixtures.js";
import {
  balancesByCode,
  contractWithIssuedInstallments,
  ledgerRows,
  seedCashAccount,
  type CollectionsContract,
  type ContractTerms,
  type SeedCashOptions,
} from "./management-collections-fixtures.js";
import { seedOwnerExpense } from "./management-settlements-fixtures.js";

/**
 * Liquidaciones a propietarios (GM5-04, D47): `/api/v1/management/settlements`, `/owners/:personId/pending`. Postgres real con RLS y dos
 * tenants (A y B), el almacen FALSO de documentos y el PDF leido de vuelta con `pdfjs-dist`. Cubre las ramas L18-01 a L18-21, L18-25 a
 * L18-27 y L22-07, el caso de oro CO-04 de punta a punta por la API (asientos exactos, PDF, outbox con solo IDs), el arrastre del neto
 * negativo y los roles. La concurrencia esta en `management-settlements-concurrency.int.test.ts`.
 */

const MGMT = "/api/v1/management";
const SETTLEMENTS = `${MGMT}/settlements`;

describe("gestion · liquidaciones (GM5-04)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let storage: FakeDocumentStorage;
  let app: ReturnType<AuthHarness["build"]>["app"];

  beforeAll(async () => {
    // Pool holgado: cada PDF usa una conexion para el request y otra para la fila `pending` (transaccion independiente).
    h = await startAuthHarness({ poolMax: 12 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    h.clock.set("2026-11-11T12:00:00Z");
    w = await prepareInventoryWorld(h);
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    // La siembra comun deja un contrato activo por tenant: se cierra para que cada prueba parta solo con lo que siembra.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    await h.migrator.query(
      `UPDATE "Tenant" SET "legalName" = 'Inmobiliaria Prueba A S. R. L.', "cuit" = '30-71234567-8' WHERE "id" = $1`,
      [h.seed.a.id],
    );
    storage = new FakeDocumentStorage(h.clock);
    ({ app } = h.build({}, undefined, { documents: { storage } }));
  });

  // --- ayudas ---------------------------------------------------------------------------------------------------------

  type As = Parameters<InventoryWorld["as"]>[0];
  const key = (): string => `key-${randomUUID()}`;
  const get = (as: As, url: string) => request(app).get(url).set(w.as(as));
  const post = (as: As, url: string, body: object = {}) =>
    request(app).post(url).set(w.as(as)).send(body);
  const put = (as: As, url: string, body: object) => request(app).put(url).set(w.as(as)).send(body);
  const create = (as: As, body: object) => post(as, SETTLEMENTS, body);
  const issue = (as: As, id: string) => post(as, `${SETTLEMENTS}/${id}/issue`);
  const payS = (as: As, id: string, body: object, idempotencyKey: string = key()) =>
    request(app)
      .post(`${SETTLEMENTS}/${id}/pay`)
      .set(w.as(as))
      .set("Idempotency-Key", idempotencyKey)
      .send(body);
  const voidS = (as: As, id: string) => post(as, `${SETTLEMENTS}/${id}/void`);
  const reversePay = (as: As, id: string, body: object = { reasonCode: "entered_in_error" }) =>
    post(as, `${SETTLEMENTS}/${id}/reverse-payment`, body);
  const pending = (as: As, personId: string, query: string) =>
    get(as, `${MGMT}/owners/${personId}/pending?${query}`);
  const parse = (res: { body: { data: unknown } }): SettlementDetailDto =>
    SettlementDetailDtoSchema.parse(res.body.data);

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
  const asRows = (r: { code: string; direction: string; amount: string }[]) =>
    r.map((x) => [x.code, x.direction, x.amount]);
  const pdfText = async (id: string): Promise<string> => {
    const doc = (
      await rows<{ storageKey: string }>(
        `SELECT "storageKey" FROM "Document" WHERE "ownerType" = 'owner_settlement' AND "ownerId" = $1 AND "status" = 'available'
          ORDER BY "createdAt", "id" LIMIT 1`,
        [id],
      )
    )[0]!;
    return (await extractPdfText(storage.files.get(doc.storageKey)!.body)).pages.join(" ");
  };

  /** Contrato con sus cuotas emitidas por el job y una caja de terceros. */
  async function contract(
    over: Partial<Omit<SeedContractOptions, "tenant">> & {
      generatedAt?: string;
      terms?: ContractTerms;
      cash?: SeedCashOptions;
      tenant?: "a" | "b";
    } = {},
  ): Promise<CollectionsContract> {
    const { generatedAt, terms, cash, ...seed } = over;
    return contractWithIssuedInstallments(h, {
      startDate: "2026-09-01",
      endDate: "2028-08-31",
      baseRent: 50_000_000,
      first: "2026-09-01",
      generatedAt: generatedAt ?? "2026-09-02T15:00:00Z",
      terms: { lateFeeDailyBp: 0, lateFeeDestination: "agency", adminFeeBp: 600, ...terms },
      ...(cash ? { cash } : {}),
      ...seed,
    });
  }

  /** Cobra `amount` de la cuota mas vieja el dia `receivedOn` (el reloj queda ese dia). */
  async function collect(
    c: CollectionsContract,
    amount: number,
    receivedOn: string,
    as: As = "ownerA",
  ) {
    h.clock.set(`${receivedOn}T15:00:00Z`);
    const res = await request(app)
      .post(`${MGMT}/payments`)
      .set(w.as(as))
      .set("Idempotency-Key", key())
      .send({
        contractId: c.contract.id,
        cashAccountId: c.cashId,
        amount,
        receivedOn,
        method: "bank_transfer",
      })
      .expect(201);
    return (res.body as { data: { id: string } }).data.id;
  }

  /** Saldo de la cuenta del libro de UNA caja (la siembra comun deja otras cajas y asientos en el tenant). */
  const cashBalanceOf = async (cashId: string): Promise<bigint> =>
    BigInt(
      (
        await rows<{ balance: string }>(
          `SELECT COALESCE(sum(b."balance"), 0)::text AS balance FROM "LedgerBalance" b
             JOIN "LedgerAccount" a ON a."id" = b."accountId" WHERE a."cashAccountId" = $1`,
          [cashId],
        )
      )[0]!.balance,
    );

  const setEmail = (personId: string, email = `prop-${personId.slice(0, 8)}@example.com`) =>
    h.migrator.query(`UPDATE "Person" SET "emailNorm" = $2 WHERE "id" = $1`, [personId, email]);

  // =====================================================================================================================
  describe("CO-04 · liquidacion con gasto del propietario y honorarios del 6 % (L18-03, 06, 09, 14)", () => {
    it("reproduce, por la API, las liquidaciones, los asientos D, el PDF y el outbox del caso de oro al centavo", async () => {
      const c = await contract({ shares: [6_000, 4_000] });
      // Garcia es el titular de 60 % (el primero sembrado); Lopez, el de 40 %.
      const [garcia, lopez] = c.contract.ownerIds;
      await setEmail(garcia!);
      await collect(c, 50_000_000, "2026-09-08");
      h.clock.set("2026-09-12T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: c.contract,
        amount: 4_000_000,
        incurredOn: "2026-09-12",
        pay: { cashAccountId: c.cashId, paidOn: "2026-09-12" },
      });
      h.clock.set("2026-09-30T15:00:00Z");

      // Lo pendiente de Garcia antes de liquidar: cobro 30.000.000 con honorarios 1.800.000 y el gasto 2.400.000.
      const pend = OwnerPendingDtoSchema.parse(
        (await pending("ownerA", garcia!, "currency=ARS&cutoffDate=2026-09-30").expect(200)).body
          .data,
      );
      expect(pend).toMatchObject({
        payableBalance: 25_800_000,
        estimatedNet: 25_800_000,
        feesToWithdraw: 3_000_000,
        draftSettlementId: null,
      });
      expect(pend.payments).toHaveLength(1);
      expect(pend.payments[0]).toMatchObject({
        grossAmount: 30_000_000,
        feeAmount: 1_800_000,
        netAmount: 28_200_000,
        withinCutoff: true,
      });
      expect(pend.expenses[0]).toMatchObject({ amount: 2_400_000, withinCutoff: true });

      // Borrador de cada propietario (201), con la vista previa: cobro, honorarios en negativo y gasto en negativo.
      const draftG = parse(
        await create("ownerA", {
          ownerPersonId: garcia,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }).expect(201),
      );
      expect(draftG).toMatchObject({
        status: "draft",
        number: null,
        netAmount: 25_800_000,
        hasPdf: false,
      });
      expect(draftG.totals).toEqual({
        grossAmount: 30_000_000,
        lateFeeAmount: 0,
        feeAmount: 1_800_000,
        expenseAmount: 2_400_000,
        carryoverAmount: 0,
        netAmount: 25_800_000,
      });
      expect(draftG.lines.map((l) => [l.kind, l.amount])).toEqual([
        ["collection", 30_000_000],
        ["fee", -1_800_000],
        ["expense", -2_400_000],
      ]);
      expect(draftG.lines[0]!.label).toContain("Cobro 09/2026");
      expect(draftG.warnings).toEqual(["owner_without_cbu"]);
      const draftL = parse(
        await create("ownerA", {
          ownerPersonId: lopez,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }).expect(201),
      );
      expect(draftL.netAmount).toBe(17_200_000);
      expect(draftL.warnings).toEqual(["owner_without_email", "owner_without_cbu"]);

      // Emitir: numero correlativo, partes marcadas, PDF y el email de Garcia (Lopez no tiene email: sin job).
      const issuedG = parse(await issue("ownerA", draftG.id).expect(200));
      expect(issuedG).toMatchObject({ status: "issued", number: 1, hasPdf: true });
      expect(issuedG.issuedOn).toBe("2026-09-30");
      const issuedL = parse(await issue("adminA", draftL.id).expect(200));
      expect(issuedL).toMatchObject({ status: "issued", number: 2 });
      expect(await countOf("PaymentOwnerShare", `"settlementId" IS NOT NULL`)).toBe(2);
      expect(await countOf("ExpenseOwnerShare", `"settlementId" IS NOT NULL`)).toBe(2);

      // El PDF coincide al centavo con la liquidacion y lleva el pie.
      const text = await pdfText(issuedG.id);
      for (const expected of [
        "Liquidación 1",
        "Inmobiliaria Prueba A S. R. L.",
        "$ 300.000,00",
        "-$ 18.000,00",
        "-$ 24.000,00",
        "Gasto: Plomero · pérdida",
        "Neto a transferir: $ 258.000,00",
        SETTLEMENT_PDF_LEGEND,
      ]) {
        expect(text).toContain(expected);
      }
      expect(await pdfText(issuedL.id)).toContain("Neto a transferir: $ 172.000,00");

      // Outbox: un solo job de email, solo con el id de la liquidacion (nada personal).
      const jobs = await rows<{ type: string; payload: unknown; idempotencyKey: string }>(
        `SELECT "type", "payload", "idempotencyKey" FROM "OutboxJob" WHERE "type" = 'email'`,
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.payload).toEqual({ template: "settlement_issued", settlementId: issuedG.id });
      expect(JSON.stringify(jobs[0])).not.toContain("example.com");

      // Pagar: asiento D de cada una (Debe 2.1, Haber 1.2) y los saldos finales del caso de oro.
      const paidG = parse(
        await payS("ownerA", issuedG.id, {
          cashAccountId: c.cashId,
          paidOn: "2026-09-30",
          reference: "TRF 0001",
        }).expect(200),
      );
      expect(paidG).toMatchObject({
        status: "paid",
        paidOn: "2026-09-30",
        paymentReference: "TRF 0001",
      });
      expect(paidG.paidCashAccount?.id).toBe(c.cashId);
      await payS("adminA", issuedL.id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }).expect(
        200,
      );
      expect(asRows(await ledgerRows(h, settlementPayKey(issuedG.id)))).toEqual([
        ["2.1", "debit", "25800000"],
        ["1.2", "credit", "25800000"],
      ]);
      expect(asRows(await ledgerRows(h, settlementPayKey(issuedL.id)))).toEqual([
        ["2.1", "debit", "17200000"],
        ["1.2", "credit", "17200000"],
      ]);
      const balances = await balancesByCode(h, "a");
      expect(balances["1.2"]).toBe(3_000_000n);
      expect(balances["2.1"] ?? 0n).toBe(0n);
      expect(balances["2.7"]).toBe(3_000_000n);

      // La lista y el detalle.
      const list = SettlementListDtoSchema.parse(
        (await get("ownerA", `${SETTLEMENTS}?status=paid`).expect(200)).body.data,
      );
      expect(list.items.map((s) => s.number).sort()).toEqual([1, 2]);
      expect(list.total).toBe(2);
      // El enlace al PDF: URL firmada de 5 minutos.
      const link = SettlementPdfLinkDtoSchema.parse(
        (await get("ownerA", `${SETTLEMENTS}/${issuedG.id}/pdf`).expect(200)).body.data,
      );
      expect(new Date(link.expiresAt).getTime() - h.clock.now().getTime()).toBe(300_000);
    });
  });
  /** Un propietario con un cobro hecho: contrato de un titular, la cuota de septiembre cobrada completa el 2026-09-08. */
  async function owed(
    over: {
      tenant?: "a" | "b";
      rent?: number;
      /** Lo cobrado el 2026-09-08 (por defecto, la cuota completa). */
      paid?: number;
      email?: boolean;
      terms?: ContractTerms;
      shares?: number[];
    } = {},
  ) {
    const tenant = over.tenant ?? "a";
    const as: As = tenant === "a" ? "ownerA" : "ownerB";
    const rent = over.rent ?? 10_000_000;
    const c = await contract({
      tenant,
      baseRent: rent,
      ...(over.terms ? { terms: over.terms } : {}),
      ...(over.shares ? { shares: over.shares } : {}),
    });
    const ownerId = c.contract.ownerIds[0]!;
    if (over.email) await setEmail(ownerId);
    const paymentId = await collect(c, over.paid ?? rent, "2026-09-08", as);
    // Fin de mes: las liquidaciones y los pagos del mes se fechan sin ser futuros.
    h.clock.set("2026-09-30T15:00:00Z");
    return { c, ownerId, paymentId, as };
  }

  const draftOf = async (as: As, ownerId: string, cutoffDate = "2026-09-30") =>
    parse(await create(as, { ownerPersonId: ownerId, currency: "ARS", cutoffDate }).expect(201));

  /** Cuenta de lo que un rechazo NO debe tocar. */
  const footprint = async () => ({
    settlements: await countOf("OwnerSettlement"),
    lines: await countOf("SettlementLine"),
    marks:
      (await countOf("PaymentOwnerShare", `"settlementId" IS NOT NULL`)) +
      (await countOf("ExpenseOwnerShare", `"settlementId" IS NOT NULL`)),
    transactions: await countOf("LedgerTransaction"),
    jobs: await countOf("OutboxJob"),
    documents: await countOf("Document"),
    sequence: await rows(
      `SELECT "tenantId", "lastValue" FROM "ManagementSequence" WHERE "name" = 'settlement' ORDER BY "tenantId"`,
    ),
  });

  const statusOf = async (id: string) =>
    (
      await rows<{
        status: string;
        number: number | null;
        payAttempt: number;
        carriedInto: string | null;
      }>(
        `SELECT "status", "number", "payAttempt", "carriedIntoSettlementId" AS "carriedInto" FROM "OwnerSettlement" WHERE "id" = $1`,
        [id],
      )
    )[0]!;

  // =====================================================================================================================
  describe("feature, sesion y permisos (L18-25, L18-26)", () => {
    type Call = readonly [method: "get" | "post" | "put", url: string, body?: object];
    const calls = (id: string, personId: string): Call[] => [
      ["get", `${MGMT}/owners/${personId}/pending?currency=ARS`],
      ["get", SETTLEMENTS],
      ["post", SETTLEMENTS, { ownerPersonId: personId, currency: "ARS", cutoffDate: "2026-09-30" }],
      ["get", `${SETTLEMENTS}/${id}`],
      ["put", `${SETTLEMENTS}/${id}/exclusions`, { excluded: [] }],
      ["post", `${SETTLEMENTS}/${id}/issue`, {}],
      ["post", `${SETTLEMENTS}/${id}/pay`, { paidOn: "2026-09-30" }],
      ["post", `${SETTLEMENTS}/${id}/void`, {}],
      ["post", `${SETTLEMENTS}/${id}/reverse-payment`, { reasonCode: "entered_in_error" }],
      ["post", `${SETTLEMENTS}/${id}/resend-email`, {}],
      ["get", `${SETTLEMENTS}/${id}/pdf`],
    ];
    const send = (as: As | null, [method, url, body]: Call) => {
      let req = request(app)[method](url);
      if (as) req = req.set(w.as(as));
      return method === "get" ? req : req.set("Idempotency-Key", key()).send(body ?? {});
    };

    it("sin la feature `management`: 403 FEATURE_NOT_AVAILABLE en todas las rutas y no cambia nada", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "featureKey" = 'management'`);
      const before = await footprint();
      for (const call of calls(draft.id, ownerId)) {
        const res = await send("ownerA", call).expect(403);
        expect(res.body.code, `${call[0]} ${call[1]}`).toBe("FEATURE_NOT_AVAILABLE");
      }
      expect(await footprint()).toEqual(before);
    });

    it("sin sesion: 401 en todas las rutas", async () => {
      for (const call of calls(randomUUID(), randomUUID())) {
        await send(null, call).expect(401);
      }
    });

    it("L18-25: el agente recibe 403 FORBIDDEN en todas las rutas (con una liquidacion propia o ajena) y no cambia nada", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      const before = await footprint();
      for (const id of [draft.id, randomUUID()]) {
        for (const call of calls(id, ownerId)) {
          const res = await send("agentA", call).expect(403);
          expect(res.body.code, `${call[0]} ${call[1]}`).toBe("FORBIDDEN");
        }
      }
      expect(await footprint()).toEqual(before);
    });

    it("L18-21: revertir el pago es solo del owner: el admin recibe 403 aun con una liquidacion pagada", async () => {
      const { c, ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }).expect(200);
      const denied = await reversePay("adminA", draft.id).expect(403);
      expect(denied.body.code).toBe("FORBIDDEN");
      expect((await statusOf(draft.id)).status).toBe("paid");
      expect(parse(await reversePay("ownerA", draft.id).expect(200)).status).toBe("issued");
    });

    it("L18-26: una liquidacion, un propietario o una caja de otro tenant dan 404, igual que uno inexistente, y B no cambia", async () => {
      const a = await owed();
      const b = await owed({ tenant: "b" });
      const draftB = await draftOf("ownerB", b.ownerId);
      const issuedB = await draftOf("ownerB", (await owed({ tenant: "b" })).ownerId);
      await issue("ownerB", issuedB.id).expect(200);
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      const shape = (res: request.Response) => ({
        status: res.status,
        code: (res.body as { code?: string }).code,
        message: (res.body as { message?: string }).message,
      });
      for (const [call, missing] of [
        [calls(draftB.id, b.ownerId), calls(randomUUID(), randomUUID())],
      ] as const) {
        for (const [index, foreignCall] of call.entries()) {
          // Las rutas de listado y el alta con un propietario propio no apuntan a un recurso ajeno.
          if (index === 1) continue;
          const foreign = await send("ownerA", foreignCall);
          const none = await send("ownerA", missing[index]!);
          expect(foreign.status, `${foreignCall[0]} ${foreignCall[1]}`).toBe(404);
          expect(shape(foreign)).toEqual(shape(none));
          expect(foreign.text).not.toContain(h.seed.b.id);
        }
      }
      // La caja de B usada por A para pagar una liquidacion propia: 404 (no se distingue de una inexistente).
      const draftA = await draftOf("ownerA", a.ownerId);
      await issue("ownerA", draftA.id).expect(200);
      const foreignCash = await payS("ownerA", draftA.id, {
        cashAccountId: b.c.cashId,
        paidOn: "2026-09-30",
      });
      const missingCash = await payS("ownerA", draftA.id, {
        cashAccountId: randomUUID(),
        paidOn: "2026-09-30",
      });
      expect(foreignCash.status).toBe(404);
      expect(shape(foreignCash)).toEqual(shape(missingCash));
      // El listado de A no trae nada de B y viceversa.
      const listA = SettlementListDtoSchema.parse(
        (await get("ownerA", SETTLEMENTS).expect(200)).body.data,
      );
      const listedIds = listA.items.map((i) => i.id);
      expect(listedIds).toContain(draftA.id);
      expect(listedIds).not.toContain(draftB.id);
      expect(listedIds).not.toContain(issuedB.id);
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    });

    it("el tenantId del cuerpo o de la cabecera se ignora", async () => {
      const { ownerId } = await owed();
      const res = await request(app)
        .post(SETTLEMENTS)
        .set(w.as("ownerA"))
        .set("x-tenant-id", h.seed.b.id)
        .send({
          ownerPersonId: ownerId,
          currency: "ARS",
          cutoffDate: "2026-09-30",
          tenantId: h.seed.b.id,
        })
        .expect(201);
      expect(res.text).not.toContain(h.seed.b.id);
      const row = (
        await rows<{ tenantId: string }>(`SELECT "tenantId" FROM "OwnerSettlement"`)
      )[0]!;
      expect(row.tenantId).toBe(h.seed.a.id);
    });

    it("valida el cuerpo: moneda, fecha y propietario (422); un `:id` que no es uuid da 404", async () => {
      const { ownerId } = await owed();
      const good = { ownerPersonId: ownerId, currency: "ARS", cutoffDate: "2026-09-30" };
      const before = await footprint();
      for (const bad of [
        { ...good, currency: "EUR" },
        { ...good, cutoffDate: "30/09/2026" },
        { ...good, cutoffDate: "2026-02-31" },
        { ...good, ownerPersonId: "no-es-uuid" },
        { currency: "ARS", cutoffDate: "2026-09-30" },
      ]) {
        await create("ownerA", bad).expect(422);
      }
      await get("ownerA", `${SETTLEMENTS}/no-es-uuid`).expect(404);
      expect(await footprint()).toEqual(before);
    });
  });

  // =====================================================================================================================
  describe("crear el borrador (L18-01 a L18-07)", () => {
    it("L18-02: sin cobros ni gastos pendientes, 422 NOTHING_TO_LIQUIDATE y no se crea nada", async () => {
      const c = await contract();
      const before = await footprint();
      const res = await create("ownerA", {
        ownerPersonId: c.contract.ownerIds[0],
        currency: "ARS",
        cutoffDate: "2026-09-30",
      }).expect(422);
      expect(res.body.code).toBe("NOTHING_TO_LIQUIDATE");
      expect(await footprint()).toEqual(before);
    });

    it("solo una persona con el rol `owner` del tenant se liquida: un inquilino da 404", async () => {
      const { c } = await owed();
      const res = await create("ownerA", {
        ownerPersonId: c.contract.lesseeId,
        currency: "ARS",
        cutoffDate: "2026-09-30",
      }).expect(404);
      expect(res.body.code).toBe("NOT_FOUND");
    });

    it("L18-01: crear con un borrador existente lo abre (200, el mismo) y lo recalcula con lo nuevo; nunca hay dos borradores", async () => {
      const { c, ownerId } = await owed({ rent: 20_000_000 });
      // Un cobro parcial; el borrador se arma con el.
      const first = await draftOf("ownerA", ownerId);
      expect(first.netAmount).toBe(18_800_000);
      const again = await create("adminA", {
        ownerPersonId: ownerId,
        currency: "ARS",
        cutoffDate: "2026-12-31",
      }).expect(200);
      expect(parse(again).id).toBe(first.id);
      // Conserva la fecha de corte del borrador existente (se abre el que ya estaba).
      expect(parse(again).cutoffDate).toBe("2026-09-30");
      expect(await countOf("OwnerSettlement", `"status" = 'draft'`)).toBe(1);
      expect(c.installmentIds.length).toBeGreaterThan(0);
    });

    it("L18-03 / L18-07: cobro, punitorios del propietario (sin honorarios sobre ellos) y honorarios en negativo", async () => {
      const c = await contract({
        terms: { lateFeeDailyBp: 10, lateFeeDestination: "owner" },
      });
      await collect(c, 20_000_000, "2026-09-20");
      const draft = await draftOf("ownerA", c.contract.ownerIds[0]!);
      expect(draft.lines.map((l) => [l.kind, l.amount])).toEqual([
        ["collection", 19_500_000],
        ["late_fee", 500_000],
        ["fee", -1_170_000],
      ]);
      expect(draft.totals).toMatchObject({
        grossAmount: 19_500_000,
        lateFeeAmount: 500_000,
        feeAmount: 1_170_000,
        netAmount: 18_830_000,
      });
    });

    it("L18-05: un propietario con dos contratos recibe todo en UNA liquidacion, agrupado por inmueble en el PDF", async () => {
      const first = await contract({ baseRent: 10_000_000 });
      const second = await contract({ baseRent: 20_000_000 });
      const owner = first.contract.ownerIds[0]!;
      await h.migrator.query(
        `UPDATE "LeaseContractOwner" SET "personId" = $1 WHERE "contractId" = $2`,
        [owner, second.contract.id],
      );
      await collect(first, 10_000_000, "2026-09-08");
      await collect(second, 20_000_000, "2026-09-09");
      const draft = await draftOf("ownerA", owner);
      expect(draft.totals).toMatchObject({
        grossAmount: 30_000_000,
        feeAmount: 1_800_000,
        netAmount: 28_200_000,
      });
      expect(new Set(draft.lines.map((l) => l.property?.id)).size).toBe(2);
      expect(new Set(draft.lines.map((l) => l.contract?.number)).size).toBe(2);
      const issued = parse(await issue("ownerA", draft.id).expect(200));
      const text = await pdfText(issued.id);
      const addresses = await rows<{ address: string }>(
        `SELECT "address" FROM "Property" WHERE "id" = ANY($1::uuid[]) ORDER BY "address"`,
        [[first.contract.propertyId, second.contract.propertyId]],
      );
      for (const { address } of addresses) expect(text).toContain(address);
      expect(text).toContain("Subtotal: $ 94.000,00");
      expect(text).toContain("Subtotal: $ 188.000,00");
      expect(text).toContain("Neto a transferir: $ 282.000,00");
    });

    it("una liquidacion por propietario y moneda: los items de otra moneda no entran", async () => {
      const ars = await owed();
      const usd = await contract({
        currency: "USD",
        baseRent: 80_000,
        startDate: "2026-06-01",
        endDate: "2028-05-31",
        first: "2026-06-01",
        dueDay: 5,
        generatedAt: "2026-06-02T15:00:00Z",
        terms: { lateFeeDailyBp: 0, adminFeeBp: 700 },
      });
      await h.migrator.query(
        `UPDATE "LeaseContractOwner" SET "personId" = $1 WHERE "contractId" = $2`,
        [ars.ownerId, usd.contract.id],
      );
      h.clock.set("2026-06-04T15:00:00Z");
      await request(app)
        .post(`${MGMT}/payments`)
        .set(w.as("ownerA"))
        .set("Idempotency-Key", key())
        .send({
          contractId: usd.contract.id,
          cashAccountId: usd.cashId,
          amount: 80_000,
          receivedOn: "2026-06-04",
          method: "bank_transfer",
        })
        .expect(201);
      h.clock.set("2026-09-30T15:00:00Z");
      const draftArs = await draftOf("ownerA", ars.ownerId);
      const draftUsd = parse(
        await create("ownerA", {
          ownerPersonId: ars.ownerId,
          currency: "USD",
          cutoffDate: "2026-09-30",
        }).expect(201),
      );
      expect(draftArs.currency).toBe("ARS");
      expect(draftArs.totals.grossAmount).toBe(10_000_000);
      expect(draftUsd.currency).toBe("USD");
      expect(draftUsd.totals).toMatchObject({
        grossAmount: 80_000,
        feeAmount: 5_600,
        netAmount: 74_400,
      });
    });

    it("lo cobrado despues de la fecha de corte no entra al borrador pero se ve como pendiente", async () => {
      const { c, ownerId } = await owed({ rent: 20_000_000, paid: 10_000_000 });
      await collect(c, 10_000_000, "2026-10-05");
      h.clock.set("2026-10-06T15:00:00Z");
      const pend = OwnerPendingDtoSchema.parse(
        (await pending("ownerA", ownerId, "currency=ARS&cutoffDate=2026-09-30").expect(200)).body
          .data,
      );
      expect(pend.payments.map((p) => p.withinCutoff).sort()).toEqual([false, true]);
      // Sin `cutoffDate`, hoy en el tenant.
      expect(
        (await pending("ownerA", ownerId, "currency=ARS").expect(200)).body.data.cutoffDate,
      ).toBe("2026-10-06");
      const draft = await draftOf("ownerA", ownerId);
      expect(draft.totals.grossAmount).toBe(10_000_000);
      const issued = parse(await issue("ownerA", draft.id).expect(200));
      expect(issued.lines.map((l) => l.kind)).toEqual(["collection", "fee"]);
      // Lo posterior sigue libre para la proxima.
      expect(
        await countOf("PaymentOwnerShare", `"settlementId" IS NULL AND "ownerPersonId" = $1`, [
          ownerId,
        ]),
      ).toBe(1);
    });

    it("`GET /owners/:personId/pending` de un propietario sin nada: vacio, con saldos en cero", async () => {
      const c = await contract();
      const pend = OwnerPendingDtoSchema.parse(
        (await pending("adminA", c.contract.ownerIds[0]!, "currency=ARS").expect(200)).body.data,
      );
      expect(pend).toMatchObject({
        payments: [],
        expenses: [],
        carryovers: [],
        estimatedNet: 0,
        payableBalance: 0,
        draftSettlementId: null,
      });
      await pending("ownerA", c.contract.ownerIds[0]!, "currency=EUR").expect(422);
    });
  });

  // =====================================================================================================================
  describe("excluir items del borrador (L18-04)", () => {
    it("un item excluido queda libre para la proxima liquidacion y baja el neto de esta", async () => {
      const { c, ownerId } = await owed({ rent: 10_000_000 });
      h.clock.set("2026-09-12T15:00:00Z");
      const expense = await seedOwnerExpense(h, {
        contract: c.contract,
        amount: 4_000_000,
        incurredOn: "2026-09-12",
      });
      h.clock.set("2026-09-30T15:00:00Z");
      const draft = await draftOf("ownerA", ownerId);
      expect(draft.netAmount).toBe(5_400_000);
      const shareId = expense.shareIds.get(ownerId)!;
      const excluded = parse(
        await put("adminA", `${SETTLEMENTS}/${draft.id}/exclusions`, {
          excluded: [{ referenceType: "expense_owner_share", referenceId: shareId }],
        }).expect(200),
      );
      expect(excluded.netAmount).toBe(9_400_000);
      expect(excluded.lines.map((l) => l.kind)).toEqual(["collection", "fee"]);
      expect(excluded.excludedItems).toEqual([
        expect.objectContaining({
          referenceType: "expense_owner_share",
          referenceId: shareId,
          amount: -4_000_000,
          occurredOn: "2026-09-12",
        }),
      ]);
      // Es el conjunto completo: una lista vacia los vuelve a incluir.
      const back = parse(
        await put("ownerA", `${SETTLEMENTS}/${draft.id}/exclusions`, { excluded: [] }).expect(200),
      );
      expect(back.netAmount).toBe(5_400_000);
      expect(back.excludedItems).toEqual([]);
      // Excluida de nuevo, se emite sin ella y el gasto sigue pendiente.
      await put("ownerA", `${SETTLEMENTS}/${draft.id}/exclusions`, {
        excluded: [{ referenceType: "expense_owner_share", referenceId: shareId }],
      }).expect(200);
      await issue("ownerA", draft.id).expect(200);
      expect(await countOf("ExpenseOwnerShare", `"settlementId" IS NOT NULL`)).toBe(0);
      const pend = OwnerPendingDtoSchema.parse(
        (await pending("ownerA", ownerId, "currency=ARS").expect(200)).body.data,
      );
      expect(pend.expenses.map((e) => e.id)).toEqual([shareId]);
      // La proxima liquidacion lo toma (neto negativo: solo el gasto).
      const next = await draftOf("ownerA", ownerId, "2026-10-31");
      expect(next.lines.map((l) => [l.kind, l.amount])).toEqual([["expense", -4_000_000]]);
    });

    it("422 si se excluye algo que no esta pendiente de este propietario (otro tenant, inexistente o repetido)", async () => {
      const a = await owed();
      const b = await owed({ tenant: "b" });
      const draft = await draftOf("ownerA", a.ownerId);
      const foreignShare = (
        await rows<{ id: string }>(
          `SELECT "id" FROM "PaymentOwnerShare" WHERE "tenantId" = $1 LIMIT 1`,
          [h.seed.b.id],
        )
      )[0]!.id;
      expect(b.paymentId).toBeTruthy();
      const before = await footprint();
      for (const referenceId of [foreignShare, randomUUID()]) {
        const res = await put("ownerA", `${SETTLEMENTS}/${draft.id}/exclusions`, {
          excluded: [{ referenceType: "payment_owner_share", referenceId }],
        }).expect(422);
        expect(res.body.code).toBe("VALIDATION_ERROR");
      }
      const dup = { referenceType: "payment_owner_share", referenceId: randomUUID() };
      await put("ownerA", `${SETTLEMENTS}/${draft.id}/exclusions`, { excluded: [dup, dup] }).expect(
        422,
      );
      await put("ownerA", `${SETTLEMENTS}/${draft.id}/exclusions`, {
        excluded: [{ referenceType: "owner_settlement", referenceId: randomUUID() }],
      }).expect(422);
      expect(await footprint()).toEqual(before);
    });

    it("solo un borrador admite exclusiones: una emitida da 409 INVALID_TRANSITION", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      const res = await put("ownerA", `${SETTLEMENTS}/${draft.id}/exclusions`, {
        excluded: [],
      }).expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
    });
  });

  // =====================================================================================================================
  describe("emitir (L18-08 a L18-13)", () => {
    it("L18-09: numero correlativo sin saltos, partes marcadas, lineas inmutables, PDF guardado y AuditLog", async () => {
      const first = await owed();
      const second = await owed();
      const d1 = await draftOf("ownerA", first.ownerId);
      const d2 = await draftOf("ownerA", second.ownerId);
      const i1 = parse(await issue("ownerA", d1.id).expect(200));
      const i2 = parse(await issue("adminA", d2.id).expect(200));
      expect([i1.number, i2.number]).toEqual([1, 2]);
      expect(i1.hasPdf).toBe(true);
      // Las lineas son las mismas del borrador (una foto): ni una cambio de id ni de importe.
      expect(i1.lines.map((l) => [l.kind, l.amount])).toEqual(
        d1.lines.map((l) => [l.kind, l.amount]),
      );
      expect(await countOf("PaymentOwnerShare", `"settlementId" = $1`, [i1.id])).toBe(1);
      // Una emitida ya no se emite: 409 INVALID_TRANSITION y no consume otro numero.
      const again = await issue("ownerA", d1.id).expect(409);
      expect(again.body.code).toBe("INVALID_TRANSITION");
      expect((await footprint()).sequence).toEqual([expect.objectContaining({ lastValue: 2 })]);
      // El PDF se guardo como Document de la liquidacion, del tamano y el hash del objeto.
      const doc = (
        await rows<{
          id: string;
          kind: string;
          fileName: string;
          sizeBytes: string;
          storageKey: string;
        }>(`SELECT * FROM "Document" WHERE "ownerType" = 'owner_settlement' AND "ownerId" = $1`, [
          i1.id,
        ])
      )[0]!;
      expect(doc).toMatchObject({ kind: "settlement", fileName: "liquidacion-1.pdf" });
      expect(Number(doc.sizeBytes)).toBe(storage.files.get(doc.storageKey)!.body.length);
      expect(doc.storageKey).toBe(`tenants/${h.seed.a.id}/documents/${doc.id}`);
      // AuditLog de la emision: solo ids, numero e importes.
      const audit = (
        await rows<{ after: Record<string, unknown> }>(
          `SELECT "after" FROM "AuditLog" WHERE "action" = 'management.settlement.issued' AND "entityId" = $1`,
          [i1.id],
        )
      )[0]!;
      expect(audit.after).toMatchObject({ number: 1, currency: "ARS", netAmount: 9_400_000 });
    });

    it("L18-08: si desde la vista previa entro un cobro nuevo, 409 SETTLEMENT_ITEMS_TAKEN sin consumir numero; abrir el borrador lo recalcula y se emite", async () => {
      const { c, ownerId } = await owed({ rent: 20_000_000, paid: 10_000_000 });
      const draft = await draftOf("ownerA", ownerId);
      // Despues de la vista previa entra otro cobro anterior a la fecha de corte.
      await collect(c, 5_000_000, "2026-09-10");
      h.clock.set("2026-09-30T15:00:00Z");
      const before = await footprint();
      const res = await issue("ownerA", draft.id).expect(409);
      expect(res.body.code).toBe("SETTLEMENT_ITEMS_TAKEN");
      expect(await footprint()).toEqual(before);
      expect((await statusOf(draft.id)).status).toBe("draft");
      const refreshed = parse(
        await create("ownerA", {
          ownerPersonId: ownerId,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }).expect(200),
      );
      expect(refreshed.id).toBe(draft.id);
      expect(refreshed.totals.grossAmount).toBe(15_000_000);
      const issued = parse(await issue("ownerA", draft.id).expect(200));
      expect(issued.number).toBe(1);
      expect(await countOf("PaymentOwnerShare", `"settlementId" = $1`, [draft.id])).toBe(2);
    });

    it("L18-08: si una parte del borrador se anulo (se revirtio el cobro) no se emite lo que el usuario no vio; recalculado, si", async () => {
      const { c, ownerId } = await owed({ rent: 20_000_000, paid: 10_000_000 });
      const second = await collect(c, 10_000_000, "2026-09-10");
      h.clock.set("2026-09-30T15:00:00Z");
      const draft = await draftOf("ownerA", ownerId);
      expect(draft.totals.grossAmount).toBe(20_000_000);
      await post("ownerA", `${MGMT}/payments/${second}/reverse`, {
        reasonCode: "entered_in_error",
      }).expect(200);
      expect((await issue("ownerA", draft.id).expect(409)).body.code).toBe(
        "SETTLEMENT_ITEMS_TAKEN",
      );
      const refreshed = parse(
        await create("ownerA", {
          ownerPersonId: ownerId,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }).expect(200),
      );
      expect(refreshed.totals.grossAmount).toBe(10_000_000);
      expect(parse(await issue("ownerA", draft.id).expect(200)).number).toBe(1);
    });

    it("L18-02: si ya no queda nada para liquidar (se revirtieron los cobros), emitir da 422 NOTHING_TO_LIQUIDATE", async () => {
      const { ownerId, paymentId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await post("ownerA", `${MGMT}/payments/${paymentId}/reverse`, {
        reasonCode: "entered_in_error",
      }).expect(200);
      const emptied = parse(
        await create("ownerA", {
          ownerPersonId: ownerId,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }).expect(200),
      );
      expect(emptied.lines).toEqual([]);
      expect((await issue("ownerA", draft.id).expect(422)).body.code).toBe("NOTHING_TO_LIQUIDATE");
      expect((await statusOf(draft.id)).status).toBe("draft");
    });

    it("L18-10 / L18-11: con email se encola UN job con solo el id; sin email no hay job y la pantalla avisa", async () => {
      const withEmail = await owed({ email: true });
      const withoutEmail = await owed();
      const dWith = await draftOf("ownerA", withEmail.ownerId);
      const dWithout = await draftOf("ownerA", withoutEmail.ownerId);
      expect(dWith.warnings).not.toContain("owner_without_email");
      expect(dWithout.warnings).toContain("owner_without_email");
      await issue("ownerA", dWith.id).expect(200);
      await issue("ownerA", dWithout.id).expect(200);
      const jobs = await rows<{
        type: string;
        payload: Record<string, unknown>;
        idempotencyKey: string;
        tenantId: string;
      }>(
        `SELECT "type", "payload", "idempotencyKey", "tenantId" FROM "OutboxJob" WHERE "type" = 'email'`,
      );
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        type: "email",
        payload: { template: "settlement_issued", settlementId: dWith.id },
        tenantId: h.seed.a.id,
      });
      expect(jobs[0]!.idempotencyKey).toContain(`settlement:${dWith.id}:email`);
      // Un segundo pedido de emitir no encola otro job.
      await issue("ownerA", dWith.id).expect(409);
      expect(await countOf("OutboxJob", `"type" = 'email'`)).toBe(1);
    });

    it("L18-13: reenviar crea OTRO job (clave distinta) con solo el id; sin email 422; borrador o anulada 409", async () => {
      const { ownerId } = await owed({ email: true });
      const draft = await draftOf("ownerA", ownerId);
      // Un borrador no se reenvia.
      expect(
        (await post("ownerA", `${SETTLEMENTS}/${draft.id}/resend-email`).expect(409)).body.code,
      ).toBe("INVALID_TRANSITION");
      await issue("ownerA", draft.id).expect(200);
      const first = await post("adminA", `${SETTLEMENTS}/${draft.id}/resend-email`).expect(202);
      expect(first.body.data).toEqual({ queued: true });
      await post("ownerA", `${SETTLEMENTS}/${draft.id}/resend-email`).expect(202);
      const jobs = await rows<{ payload: unknown; idempotencyKey: string }>(
        `SELECT "payload", "idempotencyKey" FROM "OutboxJob" WHERE "type" = 'email' ORDER BY "createdAt", "idempotencyKey"`,
      );
      expect(jobs).toHaveLength(3);
      expect(new Set(jobs.map((j) => j.idempotencyKey)).size).toBe(3);
      for (const job of jobs) {
        expect(job.payload).toEqual({ template: "settlement_issued", settlementId: draft.id });
      }
      await voidS("ownerA", draft.id).expect(200);
      expect(
        (await post("ownerA", `${SETTLEMENTS}/${draft.id}/resend-email`).expect(409)).body.code,
      ).toBe("INVALID_TRANSITION");
      // Sin email: 422 sin encolar nada.
      const noEmail = await owed();
      const dNoEmail = await draftOf("ownerA", noEmail.ownerId);
      await issue("ownerA", dNoEmail.id).expect(200);
      const before = await countOf("OutboxJob", `"type" = 'email'`);
      expect(
        (await post("ownerA", `${SETTLEMENTS}/${dNoEmail.id}/resend-email`).expect(422)).body.code,
      ).toBe("VALIDATION_ERROR");
      expect(await countOf("OutboxJob", `"type" = 'email'`)).toBe(before);
    });

    it("O-68: reenviar tiene un tope de 5 por hora por usuario y liquidacion: el sexto da 429 sin encolar nada; otro usuario u otra liquidacion no se afectan", async () => {
      const first = await owed({ email: true });
      const second = await owed({ email: true });
      const dFirst = await draftOf("ownerA", first.ownerId);
      const dSecond = await draftOf("ownerA", second.ownerId);
      await issue("ownerA", dFirst.id).expect(200);
      await issue("ownerA", dSecond.id).expect(200);
      const resend = (as: As, id: string) => post(as, `${SETTLEMENTS}/${id}/resend-email`);
      for (let i = 0; i < SETTLEMENT_RESENDS_PER_USER_PER_HOUR; i += 1) {
        await resend("ownerA", dFirst.id).expect(202);
      }
      const jobs = await countOf("OutboxJob", `"type" = 'email'`);
      const limited = await resend("ownerA", dFirst.id).expect(429);
      expect(limited.body.code).toBe("RATE_LIMITED");
      expect(limited.headers["retry-after"]).toBeDefined();
      expect(await countOf("OutboxJob", `"type" = 'email'`)).toBe(jobs);
      expect(await countOf("AuditLog", `"action" = 'management.settlement.email_resent'`)).toBe(
        SETTLEMENT_RESENDS_PER_USER_PER_HOUR,
      );
      // Otro usuario sobre la misma liquidacion y el mismo usuario sobre otra liquidacion siguen pudiendo.
      await resend("adminA", dFirst.id).expect(202);
      await resend("ownerA", dSecond.id).expect(202);
      // Pasada la hora, el tope se libera.
      h.clock.advance(2 * 3_600_000);
      await resend("ownerA", dFirst.id).expect(202);
    });

    it("sin credenciales del almacen de PDF no se emite: 503 STORAGE_NOT_CONFIGURED, sigue en borrador y no se consume el numero", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      const { app: bare } = h.build();
      const before = await footprint();
      const res = await request(bare)
        .post(`${SETTLEMENTS}/${draft.id}/issue`)
        .set(w.as("ownerA"))
        .expect(503);
      expect(res.body.code).toBe("STORAGE_NOT_CONFIGURED");
      expect((await statusOf(draft.id)).status).toBe("draft");
      const after = await footprint();
      expect({ ...after, documents: 0 }).toEqual({ ...before, documents: 0 });
      // Con el almacen, ahora si: numero 1.
      expect(parse(await issue("ownerA", draft.id).expect(200)).number).toBe(1);
    });
  });

  // =====================================================================================================================
  describe("anular (L18-19, L18-20)", () => {
    it("un borrador se anula sin tocar nada; el numero de una emitida anulada no se reutiliza y sus items quedan libres", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      const voided = parse(await voidS("adminA", draft.id).expect(200));
      expect(voided).toMatchObject({ status: "void", number: null });
      expect(voided.voidedAt).not.toBeNull();
      expect(await countOf("PaymentOwnerShare", `"settlementId" IS NOT NULL`)).toBe(0);
      // Una anulada es inmutable: todo lo demas da 409.
      expect((await voidS("ownerA", draft.id).expect(409)).body.code).toBe("INVALID_TRANSITION");
      expect((await issue("ownerA", draft.id).expect(409)).body.code).toBe("INVALID_TRANSITION");
      expect(
        (await put("ownerA", `${SETTLEMENTS}/${draft.id}/exclusions`, { excluded: [] }).expect(409))
          .body.code,
      ).toBe("INVALID_TRANSITION");
      // Un borrador nuevo del mismo propietario, ahora que no hay otro abierto.
      const next = await draftOf("ownerA", ownerId);
      expect(next.id).not.toBe(draft.id);
      const issued = parse(await issue("ownerA", next.id).expect(200));
      expect(issued.number).toBe(1);
      // Anular la emitida libera sus partes en la misma transaccion y conserva su numero.
      expect(await countOf("PaymentOwnerShare", `"settlementId" = $1`, [issued.id])).toBe(1);
      const voidedIssued = parse(await voidS("ownerA", issued.id).expect(200));
      expect(voidedIssued).toMatchObject({ status: "void", number: 1, hasPdf: true });
      expect(await countOf("PaymentOwnerShare", `"settlementId" IS NOT NULL`)).toBe(0);
      const third = await draftOf("ownerA", ownerId);
      expect(parse(await issue("ownerA", third.id).expect(200)).number).toBe(2);
    });

    it("L18-20: una pagada no se anula (409 INVALID_TRANSITION): se revierte primero el pago", async () => {
      const { c, ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }).expect(200);
      const before = await footprint();
      expect((await voidS("ownerA", draft.id).expect(409)).body.code).toBe("INVALID_TRANSITION");
      expect(await footprint()).toEqual(before);
      await reversePay("ownerA", draft.id).expect(200);
      expect(parse(await voidS("ownerA", draft.id).expect(200)).status).toBe("void");
    });

    it("anular una emitida que absorbio un arrastre lo libera para la proxima", async () => {
      const first = await owed({ rent: 10_000_000 });
      h.clock.set("2026-09-12T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: first.c.contract,
        amount: 12_000_000,
        incurredOn: "2026-09-12",
      });
      h.clock.set("2026-09-30T15:00:00Z");
      const closed = await draftOf("ownerA", first.ownerId);
      expect(closed.netAmount).toBe(-2_600_000);
      await issue("ownerA", closed.id).expect(200);
      await payS("ownerA", closed.id, { paidOn: "2026-09-30" }).expect(200);
      // Octubre: otro cobro; la liquidacion nueva absorbe el arrastre.
      h.clock.set("2026-10-02T15:00:00Z");
      await generateInstallments({ sequelize: h.sequelize }, h.clock);
      await collect(first.c, 10_000_000, "2026-10-08");
      h.clock.set("2026-10-31T15:00:00Z");
      const next = await draftOf("ownerA", first.ownerId, "2026-10-31");
      expect(next.lines.map((l) => l.kind)).toEqual(["collection", "fee", "carryover"]);
      await issue("ownerA", next.id).expect(200);
      expect((await statusOf(closed.id)).carriedInto).toBe(next.id);
      await voidS("ownerA", next.id).expect(200);
      expect((await statusOf(closed.id)).carriedInto).toBeNull();
      // Y vuelve a estar pendiente como arrastre.
      const pend = OwnerPendingDtoSchema.parse(
        (await pending("ownerA", first.ownerId, "currency=ARS").expect(200)).body.data,
      );
      expect(pend.carryovers).toEqual([{ settlementId: closed.id, number: 1, amount: -2_600_000 }]);
    });
  });

  // =====================================================================================================================
  describe("pagar (L18-14 a L18-17, O-57, O-58)", () => {
    async function issued(opts: Parameters<typeof owed>[0] = {}) {
      const base = await owed(opts);
      const draft = await draftOf(base.as, base.ownerId);
      await issue(base.as, draft.id).expect(200);
      return { ...base, id: draft.id, net: draft.netAmount };
    }

    it("L18-14: neto positivo con caja, fecha y referencia: asiento D, estado paid, saldos al dia y AuditLog sin la referencia", async () => {
      const s = await issued();
      const res = parse(
        await payS("ownerA", s.id, {
          cashAccountId: s.c.cashId,
          paidOn: "2026-09-30",
          reference: "TRF 0099",
        }).expect(200),
      );
      expect(res).toMatchObject({
        status: "paid",
        paidOn: "2026-09-30",
        paymentReference: "TRF 0099",
        netAmount: 9_400_000,
      });
      expect(asRows(await ledgerRows(h, settlementPayKey(s.id)))).toEqual([
        ["2.1", "debit", "9400000"],
        ["1.2", "credit", "9400000"],
      ]);
      const b = await balancesByCode(h, "a");
      expect(b["1.2"]).toBe(600_000n);
      expect(b["2.1"] ?? 0n).toBe(0n);
      const audit = JSON.stringify(
        await rows(`SELECT "after" FROM "AuditLog" WHERE "action" = 'management.settlement.paid'`),
      );
      expect(audit).not.toContain("TRF 0099");
    });

    it("un pago repetido con el mismo cuerpo (cliente que no vio la respuesta) da 200 sin otro asiento; con otro cuerpo, 409", async () => {
      const s = await issued();
      const body = { cashAccountId: s.c.cashId, paidOn: "2026-09-30", reference: "TRF 1" };
      await payS("ownerA", s.id, body).expect(200);
      const transactions = await countOf("LedgerTransaction");
      const retry = parse(await payS("adminA", s.id, body, key()).expect(200));
      expect(retry.status).toBe("paid");
      expect(await countOf("LedgerTransaction")).toBe(transactions);
      expect((await statusOf(s.id)).payAttempt).toBe(1);
      const other = await payS("ownerA", s.id, { ...body, paidOn: "2026-09-29" }).expect(409);
      expect(other.body.code).toBe("INVALID_TRANSITION");
      // Un borrador no se paga.
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      expect(
        (
          await payS("ownerA", draft.id, {
            cashAccountId: s.c.cashId,
            paidOn: "2026-09-30",
          }).expect(409)
        ).body.code,
      ).toBe("INVALID_TRANSITION");
    });

    describe("idempotencia real del pago (O-67)", () => {
      const attemptsOf = (id: string) =>
        rows<{ attempt: number; idempotencyKey: string; requestHash: string }>(
          `SELECT "attempt", "idempotencyKey", "requestHash" FROM "SettlementPayAttempt"
            WHERE "settlementId" = $1 ORDER BY "attempt"`,
          [id],
        );

      it("la clave del intento vigente con el mismo cuerpo da 200 con el mismo resultado, sin otro asiento ni otro intento", async () => {
        const s = await issued();
        const body = { cashAccountId: s.c.cashId, paidOn: "2026-09-30", reference: "TRF 1" };
        const k1 = key();
        const first = parse(await payS("ownerA", s.id, body, k1).expect(200));
        const transactions = await countOf("LedgerTransaction");
        const audits = await countOf("AuditLog", `"action" = 'management.settlement.paid'`);
        const retry = parse(await payS("ownerA", s.id, body, k1).expect(200));
        expect(retry).toEqual(first);
        expect(await countOf("LedgerTransaction")).toBe(transactions);
        expect(await countOf("AuditLog", `"action" = 'management.settlement.paid'`)).toBe(audits);
        const attempts = await attemptsOf(s.id);
        expect(attempts.map((a) => [a.attempt, a.idempotencyKey])).toEqual([[1, k1]]);
        expect(attempts[0]!.requestHash).toMatch(/^[0-9a-f]{64}$/);
      });

      it("la misma clave con otro cuerpo da 409 IDEMPOTENCY_CONFLICT y no cambia nada", async () => {
        const s = await issued();
        const body = { cashAccountId: s.c.cashId, paidOn: "2026-09-30" };
        const k1 = key();
        await payS("ownerA", s.id, body, k1).expect(200);
        const transactions = await countOf("LedgerTransaction");
        for (const other of [
          { ...body, paidOn: "2026-09-29" },
          { ...body, reference: "OTRA" },
        ]) {
          const res = await payS("ownerA", s.id, other, k1).expect(409);
          expect(res.body.code).toBe("IDEMPOTENCY_CONFLICT");
        }
        expect(await countOf("LedgerTransaction")).toBe(transactions);
        expect(await attemptsOf(s.id)).toHaveLength(1);
      });

      it("la misma clave sobre OTRA liquidacion del tenant da 409 IDEMPOTENCY_CONFLICT (el hash incluye la liquidacion)", async () => {
        const first = await issued();
        const second = await issued();
        const k1 = key();
        await payS(
          "ownerA",
          first.id,
          { cashAccountId: first.c.cashId, paidOn: "2026-09-30" },
          k1,
        ).expect(200);
        const res = await payS(
          "ownerA",
          second.id,
          { cashAccountId: first.c.cashId, paidOn: "2026-09-30" },
          k1,
        ).expect(409);
        expect(res.body.code).toBe("IDEMPOTENCY_CONFLICT");
        expect((await statusOf(second.id)).payAttempt).toBe(0);
      });

      it("pagar con K1, revertir y reintentar con K1: 409 ALREADY_REVERSED y el libro no cambia; con K2 se abre el intento 2", async () => {
        const s = await issued();
        const body = { cashAccountId: s.c.cashId, paidOn: "2026-09-30" };
        const k1 = key();
        const k2 = key();
        await payS("ownerA", s.id, body, k1).expect(200);
        await reversePay("ownerA", s.id).expect(200);

        const ledgerBefore = await rows(
          `SELECT "id", "idempotencyKey", "kind" FROM "LedgerTransaction" ORDER BY "id"`,
        );
        const entriesBefore = await countOf("LedgerEntry");
        const auditBefore = await countOf("AuditLog");
        const outboxBefore = await countOf("OutboxJob");
        const stateBefore = await statusOf(s.id);

        const late = await payS("ownerA", s.id, body, k1).expect(409);
        expect(late.body.code).toBe("ALREADY_REVERSED");
        // Tampoco con otro rol ni sin cambiar el cuerpo: ninguna escritura.
        expect((await payS("adminA", s.id, body, k1).expect(409)).body.code).toBe(
          "ALREADY_REVERSED",
        );
        expect(
          await rows(
            `SELECT "id", "idempotencyKey", "kind" FROM "LedgerTransaction" ORDER BY "id"`,
          ),
        ).toEqual(ledgerBefore);
        expect(await countOf("LedgerEntry")).toBe(entriesBefore);
        expect(await countOf("AuditLog")).toBe(auditBefore);
        expect(await countOf("OutboxJob")).toBe(outboxBefore);
        expect(await statusOf(s.id)).toEqual(stateBefore);
        expect((await attemptsOf(s.id)).map((a) => a.attempt)).toEqual([1]);

        // Una clave nueva con la liquidacion `issued` es el intento 2 (O-57).
        await payS("ownerA", s.id, body, k2).expect(200);
        expect((await statusOf(s.id)).payAttempt).toBe(2);
        expect(asRows(await ledgerRows(h, settlementPayKey(s.id, 2)))).toEqual([
          ["2.1", "debit", "9400000"],
          ["1.2", "credit", "9400000"],
        ]);
        expect((await attemptsOf(s.id)).map((a) => [a.attempt, a.idempotencyKey])).toEqual([
          [1, k1],
          [2, k2],
        ]);
        // Y con la liquidacion otra vez pagada, K1 sigue siendo el intento revertido, no el vigente.
        expect((await payS("ownerA", s.id, body, k1).expect(409)).body.code).toBe(
          "ALREADY_REVERSED",
        );
        expect(await cashBalanceOf(s.c.cashId)).toBe(600_000n);
        // Y K2 (el vigente) da 200 sin otro asiento.
        const entries = await countOf("LedgerEntry");
        await payS("ownerA", s.id, body, k2).expect(200);
        expect(await countOf("LedgerEntry")).toBe(entries);
      });

      it("pagar con K1, reintentar con K2 (mismo cuerpo): 200 y K2 queda registrada; al revertir, K2 da 409 ALREADY_REVERSED sin asiento", async () => {
        const s = await issued();
        const body = { cashAccountId: s.c.cashId, paidOn: "2026-09-30", reference: "TRF 1" };
        const k1 = key();
        const k2 = key();
        const first = parse(await payS("ownerA", s.id, body, k1).expect(200));
        const transactions = await countOf("LedgerTransaction");
        const entries = await countOf("LedgerEntry");

        // K2 con el mismo cuerpo sobre el pago vigente: 200, el mismo resultado, sin otro asiento, y queda anotada en el intento 1.
        const replay = parse(await payS("adminA", s.id, body, k2).expect(200));
        expect(replay).toEqual(first);
        expect(await countOf("LedgerTransaction")).toBe(transactions);
        expect(await countOf("LedgerEntry")).toBe(entries);
        expect((await attemptsOf(s.id)).map((a) => [a.attempt, a.idempotencyKey])).toEqual(
          expect.arrayContaining([
            [1, k1],
            [1, k2],
          ]),
        );
        expect(await attemptsOf(s.id)).toHaveLength(2);
        // K2 repetida con el pago vigente: sigue siendo 200 (y no duplica la fila).
        await payS("ownerA", s.id, body, k2).expect(200);
        expect(await attemptsOf(s.id)).toHaveLength(2);
        // K2 con otro cuerpo: 409 IDEMPOTENCY_CONFLICT.
        expect(
          (await payS("ownerA", s.id, { ...body, reference: "OTRA" }, k2).expect(409)).body.code,
        ).toBe("IDEMPOTENCY_CONFLICT");

        await reversePay("ownerA", s.id).expect(200);
        const ledgerBefore = await rows(
          `SELECT "id", "idempotencyKey", "kind" FROM "LedgerTransaction" ORDER BY "id"`,
        );
        const entriesBefore = await countOf("LedgerEntry");
        const auditBefore = await countOf("AuditLog");
        const stateBefore = await statusOf(s.id);

        // Reintento tardio con K2: la liquidacion volvio a `issued`, y K2 era del intento revertido: 409, sin asiento ni intento nuevo.
        for (const as of ["ownerA", "adminA"] as const) {
          expect((await payS(as, s.id, body, k2).expect(409)).body.code).toBe("ALREADY_REVERSED");
        }
        expect(
          await rows(
            `SELECT "id", "idempotencyKey", "kind" FROM "LedgerTransaction" ORDER BY "id"`,
          ),
        ).toEqual(ledgerBefore);
        expect(await countOf("LedgerEntry")).toBe(entriesBefore);
        expect(await countOf("AuditLog")).toBe(auditBefore);
        expect(await statusOf(s.id)).toEqual(stateBefore);
        expect(await attemptsOf(s.id)).toHaveLength(2);
        expect((await statusOf(s.id)).status).toBe("issued");
      });

      it("el intento guardado no se puede modificar ni borrar, ni siquiera con el dueño de las tablas (append-only)", async () => {
        const s = await issued();
        await payS("ownerA", s.id, { cashAccountId: s.c.cashId, paidOn: "2026-09-30" }).expect(200);
        await expect(
          h.migrator.query(`UPDATE "SettlementPayAttempt" SET "attempt" = 2`),
        ).rejects.toMatchObject({ code: "23001" });
        await expect(h.migrator.query(`DELETE FROM "SettlementPayAttempt"`)).rejects.toMatchObject({
          code: "23001",
        });
        await expect(h.migrator.query(`TRUNCATE "SettlementPayAttempt"`)).rejects.toMatchObject({
          code: "23001",
        });
      });

      it("un pago rechazado (caja sin saldo, fecha futura) no guarda el intento: la clave se puede reusar con un cuerpo corregido", async () => {
        const s = await issued();
        const k1 = key();
        await payS("ownerA", s.id, { cashAccountId: s.c.cashId, paidOn: "2027-01-01" }, k1).expect(
          422,
        );
        expect(await attemptsOf(s.id)).toHaveLength(0);
        await payS("ownerA", s.id, { cashAccountId: s.c.cashId, paidOn: "2026-09-30" }, k1).expect(
          200,
        );
        expect(await attemptsOf(s.id)).toHaveLength(1);
      });
    });

    it("L18-15: la caja sin saldo suficiente da 409 INSUFFICIENT_THIRD_PARTY_FUNDS y no cambia nada", async () => {
      const s = await issued();
      const empty = await seedCashAccount(h, "a", { name: "Caja vacia", custody: "third_party" });
      const before = await footprint();
      const res = await payS("ownerA", s.id, { cashAccountId: empty, paidOn: "2026-09-30" }).expect(
        409,
      );
      expect(res.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await footprint()).toEqual(before);
      expect((await statusOf(s.id)).status).toBe("issued");
    });

    it("L18-16: el saldo 2.1 del propietario menor que el neto da 409 SETTLEMENT_NOT_PAYABLE", async () => {
      const s = await issued();
      // Despues de emitir, otro gasto del propietario baja su saldo (la caja sigue con plata de sobra).
      h.clock.set("2026-09-30T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: s.c.contract,
        amount: 1_000_000,
        incurredOn: "2026-09-30",
      });
      const before = await footprint();
      const res = await payS("ownerA", s.id, {
        cashAccountId: s.c.cashId,
        paidOn: "2026-09-30",
      }).expect(409);
      expect(res.body.code).toBe("SETTLEMENT_NOT_PAYABLE");
      expect(await footprint()).toEqual(before);
    });

    it("la caja debe ser de terceros, de la moneda, activa y del tenant; con neto positivo es obligatoria", async () => {
      const s = await issued();
      const own = await seedCashAccount(h, "a", { custody: "own" });
      const usd = await seedCashAccount(h, "a", { currency: "USD" });
      const inactive = await seedCashAccount(h, "a", { isActive: false });
      const before = await footprint();
      const cases: [string, object, number, string][] = [
        [
          "caja propia",
          { cashAccountId: own, paidOn: "2026-09-30" },
          422,
          "CASH_ACCOUNT_CUSTODY_INVALID",
        ],
        [
          "caja de otra moneda",
          { cashAccountId: usd, paidOn: "2026-09-30" },
          422,
          "CURRENCY_MISMATCH",
        ],
        [
          "caja inactiva",
          { cashAccountId: inactive, paidOn: "2026-09-30" },
          422,
          "ACCOUNT_INACTIVE",
        ],
        [
          "caja inexistente",
          { cashAccountId: randomUUID(), paidOn: "2026-09-30" },
          404,
          "NOT_FOUND",
        ],
        ["sin caja con neto positivo", { paidOn: "2026-09-30" }, 422, "VALIDATION_ERROR"],
        [
          "fecha futura",
          { cashAccountId: s.c.cashId, paidOn: "2026-10-30" },
          422,
          "BACKDATE_NOT_ALLOWED",
        ],
        [
          "fecha de mas de 62 dias (admin)",
          { cashAccountId: s.c.cashId, paidOn: "2026-07-01" },
          422,
          "BACKDATE_NOT_ALLOWED",
        ],
        [
          "fecha invalida",
          { cashAccountId: s.c.cashId, paidOn: "30/09/2026" },
          422,
          "VALIDATION_ERROR",
        ],
      ];
      for (const [what, body, status, code] of cases) {
        const res = await payS("adminA", s.id, body);
        expect([what, res.status, res.body.code]).toEqual([what, status, code]);
      }
      expect(await footprint()).toEqual(before);
      // Sin `Idempotency-Key` (o demasiado corta): 422 sobre la cabecera.
      const noKey = await request(app)
        .post(`${SETTLEMENTS}/${s.id}/pay`)
        .set(w.as("ownerA"))
        .send({ cashAccountId: s.c.cashId, paidOn: "2026-09-30" })
        .expect(422);
      expect(noKey.body.code).toBe("VALIDATION_ERROR");
      await payS(
        "ownerA",
        s.id,
        { cashAccountId: s.c.cashId, paidOn: "2026-09-30" },
        "corta",
      ).expect(422);
      expect(await footprint()).toEqual(before);
    });

    it("el owner puede fechar el pago mas de 62 dias atras (queda en AuditLog); el admin no", async () => {
      const s = await issued();
      h.clock.set("2026-12-15T15:00:00Z");
      const denied = await payS("adminA", s.id, {
        cashAccountId: s.c.cashId,
        paidOn: "2026-09-30",
      }).expect(422);
      expect(denied.body.code).toBe("BACKDATE_NOT_ALLOWED");
      await payS("ownerA", s.id, { cashAccountId: s.c.cashId, paidOn: "2026-09-30" }).expect(200);
      expect(await countOf("AuditLog", `"action" = 'management.ledger.backdated'`)).toBe(1);
    });

    it("L18-17: con neto negativo se cierra sin caja ni asiento; con caja o referencia, 422", async () => {
      const first = await owed({ rent: 10_000_000 });
      h.clock.set("2026-09-12T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: first.c.contract,
        amount: 12_000_000,
        incurredOn: "2026-09-12",
      });
      h.clock.set("2026-09-30T15:00:00Z");
      const draft = await draftOf("ownerA", first.ownerId);
      expect(draft.netAmount).toBe(-2_600_000);
      await issue("ownerA", draft.id).expect(200);
      const before = await footprint();
      expect(
        (
          await payS("ownerA", draft.id, {
            cashAccountId: first.c.cashId,
            paidOn: "2026-09-30",
          }).expect(422)
        ).body.code,
      ).toBe("VALIDATION_ERROR");
      expect(
        (await payS("ownerA", draft.id, { paidOn: "2026-09-30", reference: "TRF 1" }).expect(422))
          .body.code,
      ).toBe("VALIDATION_ERROR");
      expect(await footprint()).toEqual(before);
      const closed = parse(await payS("ownerA", draft.id, { paidOn: "2026-09-30" }).expect(200));
      expect(closed).toMatchObject({
        status: "paid",
        paidCashAccount: null,
        paymentReference: null,
      });
      expect(await countOf("LedgerTransaction")).toBe(before.transactions);
      expect(await countOf("OwnerSettlement", `"payTransactionId" IS NOT NULL`)).toBe(0);
      // Repetir el cierre es idempotente.
      await payS("ownerA", draft.id, { paidOn: "2026-09-30" }).expect(200);
      expect((await statusOf(draft.id)).payAttempt).toBe(1);
    });

    it("neto cero: se cierra sin transferencia y se arrastra SIN linea a la proxima", async () => {
      const first = await owed({ rent: 10_000_000 });
      h.clock.set("2026-09-12T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: first.c.contract,
        amount: 9_400_000,
        incurredOn: "2026-09-12",
      });
      h.clock.set("2026-09-30T15:00:00Z");
      const draft = await draftOf("ownerA", first.ownerId);
      expect(draft.netAmount).toBe(0);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { paidOn: "2026-09-30" }).expect(200);
      h.clock.set("2026-10-02T15:00:00Z");
      await generateInstallments({ sequelize: h.sequelize }, h.clock);
      await collect(first.c, 10_000_000, "2026-10-08");
      h.clock.set("2026-10-31T15:00:00Z");
      const next = await draftOf("ownerA", first.ownerId, "2026-10-31");
      expect(next.lines.map((l) => l.kind)).toEqual(["collection", "fee"]);
      const issuedNext = parse(await issue("ownerA", next.id).expect(200));
      expect((await statusOf(draft.id)).carriedInto).toBe(issuedNext.id);
    });
  });

  // =====================================================================================================================
  describe("arrastre del neto negativo (L18-17, L18-18, O-59)", () => {
    /** Un propietario cuya liquidacion de septiembre cerro con -2.600.000 (cobro 9.400.000 netos, gasto de 12.000.000). */
    async function closedNegative() {
      const base = await owed({ rent: 10_000_000 });
      h.clock.set("2026-09-12T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: base.c.contract,
        amount: 12_000_000,
        incurredOn: "2026-09-12",
      });
      h.clock.set("2026-09-30T15:00:00Z");
      const draft = await draftOf("ownerA", base.ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { paidOn: "2026-09-30" }).expect(200);
      h.clock.set("2026-10-02T15:00:00Z");
      await generateInstallments({ sequelize: h.sequelize }, h.clock);
      await collect(base.c, 10_000_000, "2026-10-08");
      h.clock.set("2026-10-31T15:00:00Z");
      return { ...base, closedId: draft.id };
    }

    it("L18-18: la proxima liquidacion lleva la linea `carryover` que resta lo que debe; se paga con lo que hay y se cierra el ciclo", async () => {
      const s = await closedNegative();
      const pend = OwnerPendingDtoSchema.parse(
        (await pending("ownerA", s.ownerId, "currency=ARS").expect(200)).body.data,
      );
      expect(pend.carryovers).toEqual([
        { settlementId: s.closedId, number: 1, amount: -2_600_000 },
      ]);
      expect(pend.estimatedNet).toBe(6_800_000);
      const draft = await draftOf("ownerA", s.ownerId, "2026-10-31");
      expect(draft.lines.map((l) => [l.kind, l.amount])).toEqual([
        ["collection", 10_000_000],
        ["fee", -600_000],
        ["carryover", -2_600_000],
      ]);
      expect(draft.lines[2]).toMatchObject({
        referenceType: "owner_settlement",
        referenceId: s.closedId,
        contract: null,
        property: null,
      });
      expect(draft.lines[2]!.label).toBe("Arrastre de la liquidación 1");
      expect(draft.totals).toMatchObject({ carryoverAmount: -2_600_000, netAmount: 6_800_000 });
      // El arrastre se fija al emitir (no en el borrador), y la anterior lo muestra.
      expect((await statusOf(s.closedId)).carriedInto).toBeNull();
      const issued = parse(await issue("ownerA", draft.id).expect(200));
      expect(issued.number).toBe(2);
      expect((await statusOf(s.closedId)).carriedInto).toBe(issued.id);
      const closed = parse(await get("ownerA", `${SETTLEMENTS}/${s.closedId}`).expect(200));
      expect(closed.carriedInto).toEqual({ id: issued.id, number: 2 });
      expect(await pdfText(issued.id)).toContain("Arrastre de la liquidación 1");
      // Ya no es pendiente. Se paga el neto (el saldo 2.1 es justo 6.800.000).
      const pend2 = OwnerPendingDtoSchema.parse(
        (await pending("ownerA", s.ownerId, "currency=ARS").expect(200)).body.data,
      );
      expect(pend2.carryovers).toEqual([]);
      expect(pend2.payableBalance).toBe(6_800_000);
      await payS("ownerA", issued.id, { cashAccountId: s.c.cashId, paidOn: "2026-10-31" }).expect(
        200,
      );
      expect(asRows(await ledgerRows(h, settlementPayKey(issued.id)))).toEqual([
        ["2.1", "debit", "6800000"],
        ["1.2", "credit", "6800000"],
      ]);
    });

    it("O-59: no se revierte el pago de una cerrada cuyo resultado ya se arrastro (409 INVALID_TRANSITION); si se anula la que lo absorbio, si", async () => {
      const s = await closedNegative();
      const draft = await draftOf("ownerA", s.ownerId, "2026-10-31");
      await issue("ownerA", draft.id).expect(200);
      const before = await footprint();
      const res = await reversePay("ownerA", s.closedId).expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      expect(await footprint()).toEqual(before);
      await voidS("ownerA", draft.id).expect(200);
      expect(parse(await reversePay("ownerA", s.closedId).expect(200)).status).toBe("issued");
      // Vuelta a emitida: ya no es un arrastre pendiente.
      const pend = OwnerPendingDtoSchema.parse(
        (await pending("ownerA", s.ownerId, "currency=ARS").expect(200)).body.data,
      );
      expect(pend.carryovers).toEqual([]);
    });

    it("un arrastre solo no alcanza para crear una liquidacion: 422 NOTHING_TO_LIQUIDATE", async () => {
      const base = await owed({ rent: 10_000_000 });
      h.clock.set("2026-09-12T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: base.c.contract,
        amount: 12_000_000,
        incurredOn: "2026-09-12",
      });
      h.clock.set("2026-09-30T15:00:00Z");
      const draft = await draftOf("ownerA", base.ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { paidOn: "2026-09-30" }).expect(200);
      const res = await create("ownerA", {
        ownerPersonId: base.ownerId,
        currency: "ARS",
        cutoffDate: "2026-10-31",
      }).expect(422);
      expect(res.body.code).toBe("NOTHING_TO_LIQUIDATE");
    });
  });

  // =====================================================================================================================
  describe("revertir el pago (L18-21, L22-12, O-57)", () => {
    it("reversa del asiento D, vuelve a emitida; un segundo pago usa la clave del intento 2 y deja los saldos al dia", async () => {
      const { c, ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      const body = { cashAccountId: c.cashId, paidOn: "2026-09-30" };
      await payS("ownerA", draft.id, body).expect(200);
      const reverted = parse(await reversePay("ownerA", draft.id).expect(200));
      expect(reverted).toMatchObject({
        status: "issued",
        paidOn: null,
        paidCashAccount: null,
        number: 1,
      });
      expect(reverted.paymentReference).toBeNull();
      // La reversa es un asiento aparte (`kind = reversal`) con los lados invertidos; el original no se toco.
      expect(asRows(await ledgerRows(h, `${settlementPayKey(draft.id)}:reversal`))).toEqual([
        ["2.1", "credit", "9400000"],
        ["1.2", "debit", "9400000"],
      ]);
      expect(await cashBalanceOf(c.cashId)).toBe(10_000_000n);
      // Repetir la reversa: 409 ALREADY_REVERSED; sin pago previo (o en borrador): INVALID_TRANSITION.
      expect((await reversePay("ownerA", draft.id).expect(409)).body.code).toBe("ALREADY_REVERSED");
      const fresh = await owed();
      const freshDraft = await draftOf("ownerA", fresh.ownerId);
      expect((await reversePay("ownerA", freshDraft.id).expect(409)).body.code).toBe(
        "INVALID_TRANSITION",
      );
      await issue("ownerA", freshDraft.id).expect(200);
      expect((await reversePay("ownerA", freshDraft.id).expect(409)).body.code).toBe(
        "INVALID_TRANSITION",
      );
      // Segundo pago: clave del intento 2 y asiento nuevo (con la misma clave devolveria el asiento ya revertido).
      await payS("ownerA", draft.id, body).expect(200);
      expect((await statusOf(draft.id)).payAttempt).toBe(2);
      expect(asRows(await ledgerRows(h, settlementPayKey(draft.id, 2)))).toEqual([
        ["2.1", "debit", "9400000"],
        ["1.2", "credit", "9400000"],
      ]);
      expect(await cashBalanceOf(c.cashId)).toBe(600_000n);
      // Y se puede volver a revertir (reversa del intento 2).
      await reversePay("ownerA", draft.id, { reasonCode: "wrong_amount" }).expect(200);
      expect(await ledgerRows(h, `${settlementPayKey(draft.id, 2)}:reversal`)).toHaveLength(2);
    });

    it("una cerrada sin transferencia (neto <= 0) vuelve a emitida sin tocar el libro", async () => {
      const base = await owed({ rent: 10_000_000 });
      h.clock.set("2026-09-12T15:00:00Z");
      await seedOwnerExpense(h, {
        contract: base.c.contract,
        amount: 12_000_000,
        incurredOn: "2026-09-12",
      });
      h.clock.set("2026-09-30T15:00:00Z");
      const draft = await draftOf("ownerA", base.ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { paidOn: "2026-09-30" }).expect(200);
      const transactions = await countOf("LedgerTransaction");
      expect(parse(await reversePay("ownerA", draft.id).expect(200)).status).toBe("issued");
      expect(await countOf("LedgerTransaction")).toBe(transactions);
      // Cerrarla otra vez es el intento 2.
      await payS("ownerA", draft.id, { paidOn: "2026-09-30" }).expect(200);
      expect((await statusOf(draft.id)).payAttempt).toBe(2);
    });

    it("el motivo es obligatorio y codificado (422)", async () => {
      const { c, ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }).expect(200);
      await reversePay("ownerA", draft.id, {}).expect(422);
      await reversePay("ownerA", draft.id, { reasonCode: "porque si" }).expect(422);
      expect((await statusOf(draft.id)).status).toBe("paid");
    });
  });

  // =====================================================================================================================
  describe("cobros y liquidaciones (L22-06, L22-07)", () => {
    it("L22-06: un cobro con partes en una liquidacion emitida no se revierte (409 IN_ISSUED_SETTLEMENT); anulada la liquidacion, si", async () => {
      const { ownerId, paymentId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      const before = await footprint();
      const res = await post("ownerA", `${MGMT}/payments/${paymentId}/reverse`, {
        reasonCode: "entered_in_error",
      }).expect(409);
      expect(res.body.code).toBe("IN_ISSUED_SETTLEMENT");
      expect(await footprint()).toEqual(before);
      await voidS("ownerA", draft.id).expect(200);
      await post("ownerA", `${MGMT}/payments/${paymentId}/reverse`, {
        reasonCode: "entered_in_error",
      }).expect(200);
      // Las partes ya no estan en ninguna liquidacion y quedaron anuladas (nada que liquidar).
      expect(
        await countOf("PaymentOwnerShare", `"voidedAt" IS NOT NULL AND "settlementId" IS NULL`),
      ).toBeGreaterThan(0);
    });

    it("L22-07: con la liquidacion PAGADA la reversa crea una parte `reversal` negativa que entra a la proxima liquidacion", async () => {
      const { c, ownerId, paymentId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }).expect(200);
      h.clock.set("2026-10-06T15:00:00Z");
      // El admin no puede (deja el saldo del propietario en negativo, O-49); el owner si.
      const denied = await post("adminA", `${MGMT}/payments/${paymentId}/reverse`, {
        reasonCode: "wrong_amount",
      }).expect(409);
      expect(denied.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      await post("ownerA", `${MGMT}/payments/${paymentId}/reverse`, {
        reasonCode: "wrong_amount",
      }).expect(200);
      const shares = await rows<{
        kind: string;
        gross: string;
        fee: string;
        settlementId: string | null;
        voidedAt: Date | null;
      }>(
        `SELECT "kind", "grossAmount"::text AS gross, "feeAmount"::text AS fee, "settlementId", "voidedAt"
           FROM "PaymentOwnerShare" WHERE "paymentId" = $1 ORDER BY "kind"`,
        [paymentId],
      );
      expect(shares).toEqual([
        {
          kind: "collection",
          gross: "10000000",
          fee: "600000",
          settlementId: draft.id,
          voidedAt: null,
        },
        {
          kind: "reversal",
          gross: "-10000000",
          fee: "-600000",
          settlementId: null,
          voidedAt: null,
        },
      ]);
      // La proxima liquidacion lleva la reversa (negativa) y devuelve los honorarios (positivos): neto -9.400.000.
      const next = await draftOf("ownerA", ownerId, "2026-10-31");
      expect(next.lines.map((l) => [l.kind, l.amount])).toEqual([
        ["reversal", -10_000_000],
        ["fee", 600_000],
      ]);
      expect(next.lines[0]!.label).toContain("Reversa de cobro");
      expect(next.totals).toMatchObject({
        grossAmount: -10_000_000,
        feeAmount: -600_000,
        netAmount: -9_400_000,
      });
      // El PDF dice «Reversa de cobro» y se cierra sin transferencia.
      const issuedNext = parse(await issue("ownerA", next.id).expect(200));
      expect(await pdfText(issuedNext.id)).toContain("Reversa de cobro");
      await payS("ownerA", issuedNext.id, { paidOn: "2026-10-06" }).expect(200);
    });
  });

  // =====================================================================================================================
  describe("PDF (L18-27), listado y datos personales", () => {
    it("L18-27: un borrador no tiene PDF (409); una emitida da una URL firmada de 5 minutos, siempre el mismo Document", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      const none = await get("ownerA", `${SETTLEMENTS}/${draft.id}/pdf`).expect(409);
      expect(none.body.code).toBe("DOCUMENT_NOT_AVAILABLE");
      await issue("ownerA", draft.id).expect(200);
      const first = SettlementPdfLinkDtoSchema.parse(
        (await get("adminA", `${SETTLEMENTS}/${draft.id}/pdf`).expect(200)).body.data,
      );
      const second = SettlementPdfLinkDtoSchema.parse(
        (await get("ownerA", `${SETTLEMENTS}/${draft.id}/pdf`).expect(200)).body.data,
      );
      expect(new Date(first.expiresAt).getTime() - h.clock.now().getTime()).toBe(300_000);
      expect(first.url).toContain("liquidacion-1.pdf");
      expect(second.url).toContain("liquidacion-1.pdf");
      expect(await countOf("Document", `"ownerType" = 'owner_settlement'`)).toBe(1);
      // Sin la clave del objeto en ninguna respuesta.
      const detail = await get("ownerA", `${SETTLEMENTS}/${draft.id}`).expect(200);
      expect(detail.text).not.toContain("storageKey");
      expect(detail.text).not.toContain("tenants/");
    });

    it("O-68: si el PDF vigente figura borrado, el pedido genera uno nuevo y la liquidacion pasa a apuntar a ese", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      const pointer = async () =>
        (
          await rows<{ documentId: string | null; status: string }>(
            `SELECT s."documentId", d."status" FROM "OwnerSettlement" s
               LEFT JOIN "Document" d ON d."id" = s."documentId" AND d."tenantId" = s."tenantId" WHERE s."id" = $1`,
            [draft.id],
          )
        )[0]!;
      const original = await pointer();
      expect(original.status).toBe("available");
      // Un borrado que la API ya no permite (O-68), forzado como `migrator` para probar la defensa.
      await h.migrator.query(
        `UPDATE "Document" SET "status" = 'deleted', "deletedAt" = now() WHERE "id" = $1`,
        [original.documentId],
      );
      const link = SettlementPdfLinkDtoSchema.parse(
        (await get("ownerA", `${SETTLEMENTS}/${draft.id}/pdf`).expect(200)).body.data,
      );
      expect(link.url).toContain("liquidacion-1.pdf");
      const after = await pointer();
      expect(after.documentId).not.toBe(original.documentId);
      expect(after.status).toBe("available");
      expect(
        await countOf("Document", `"ownerType" = 'owner_settlement' AND "status" = 'available'`),
      ).toBe(1);
      // Una segunda vez entrega el mismo documento nuevo, sin generar otro.
      await get("ownerA", `${SETTLEMENTS}/${draft.id}/pdf`).expect(200);
      expect(await countOf("Document", `"ownerType" = 'owner_settlement'`)).toBe(2);
    });

    it("una anulada con numero entrega OTRO PDF, con la marca ANULADA; el vigente sigue guardado", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      await voidS("ownerA", draft.id).expect(200);
      const link = SettlementPdfLinkDtoSchema.parse(
        (await get("ownerA", `${SETTLEMENTS}/${draft.id}/pdf`).expect(200)).body.data,
      );
      expect(link.url).toContain("liquidacion-1-anulada.pdf");
      const docs = await rows<{ fileName: string; storageKey: string }>(
        `SELECT "fileName", "storageKey" FROM "Document" WHERE "ownerType" = 'owner_settlement' ORDER BY "fileName"`,
      );
      expect(docs.map((d) => d.fileName)).toEqual([
        "liquidacion-1-anulada.pdf",
        "liquidacion-1.pdf",
      ]);
      const voidedText = (
        await extractPdfText(storage.files.get(docs[0]!.storageKey)!.body)
      ).pages.join(" ");
      expect(voidedText).toContain("ANULADA");
      expect(voidedText).toContain("Liquidación 1");
      const liveText = (
        await extractPdfText(storage.files.get(docs[1]!.storageKey)!.body)
      ).pages.join(" ");
      expect(liveText).not.toContain("ANULADA");
      // Un borrador anulado no tiene PDF.
      const other = await draftOf("ownerA", ownerId);
      await voidS("ownerA", other.id).expect(200);
      expect((await get("ownerA", `${SETTLEMENTS}/${other.id}/pdf`).expect(409)).body.code).toBe(
        "DOCUMENT_NOT_AVAILABLE",
      );
    });

    it("sin credenciales de R2 el enlace responde 503 con su codigo", async () => {
      const { ownerId } = await owed();
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      const { app: bare } = h.build();
      const res = await request(bare)
        .get(`${SETTLEMENTS}/${draft.id}/pdf`)
        .set(w.as("ownerA"))
        .expect(503);
      expect(res.body.code).toBe("STORAGE_NOT_CONFIGURED");
    });

    it("la lista filtra por propietario y estado, pagina y trae solo lo del tenant", async () => {
      // La siembra comun deja liquidaciones propias de cada tenant: el total se mide contra esa base.
      const baseline = await countOf("OwnerSettlement", `"tenantId" = $1`, [h.seed.a.id]);
      const a = await owed();
      const b = await owed();
      const da = await draftOf("ownerA", a.ownerId);
      const db = await draftOf("ownerA", b.ownerId);
      await issue("ownerA", db.id).expect(200);
      const draftB = await draftOf("ownerB", (await owed({ tenant: "b" })).ownerId);
      const all = SettlementListDtoSchema.parse(
        (await get("ownerA", SETTLEMENTS).expect(200)).body.data,
      );
      expect(all.total).toBe(baseline + 2);
      expect(all.items.map((i) => i.id)).not.toContain(draftB.id);
      const drafts = SettlementListDtoSchema.parse(
        (await get("ownerA", `${SETTLEMENTS}?status=draft`).expect(200)).body.data,
      );
      expect(drafts.items.map((i) => i.id)).toContain(da.id);
      expect(drafts.items.map((i) => i.id)).not.toContain(db.id);
      const byOwner = SettlementListDtoSchema.parse(
        (await get("adminA", `${SETTLEMENTS}?ownerPersonId=${b.ownerId}`).expect(200)).body.data,
      );
      expect(byOwner.items.map((i) => i.id)).toEqual([db.id]);
      const paged = SettlementListDtoSchema.parse(
        (await get("ownerA", `${SETTLEMENTS}?page=2&pageSize=1`).expect(200)).body.data,
      );
      expect(paged.items).toHaveLength(1);
      expect(paged.totalPages).toBe(baseline + 2);
      await get("ownerA", `${SETTLEMENTS}?status=otro`).expect(422);
    });

    it("el AuditLog, el outbox y los logs de las liquidaciones no llevan datos personales", async () => {
      const { c, ownerId } = await owed({ email: true });
      await h.migrator.query(`UPDATE "Person" SET "name" = 'Zoe Ñandú Personal' WHERE "id" = $1`, [
        ownerId,
      ]);
      const draft = await draftOf("ownerA", ownerId);
      await issue("ownerA", draft.id).expect(200);
      await payS("ownerA", draft.id, {
        cashAccountId: c.cashId,
        paidOn: "2026-09-30",
        reference: "REF-PRIVADA-77",
      }).expect(200);
      await get("ownerA", `${SETTLEMENTS}/${draft.id}/pdf`).expect(200);
      await post("ownerA", `${SETTLEMENTS}/${draft.id}/resend-email`).expect(202);
      await reversePay("ownerA", draft.id).expect(200);
      const audits = await rows(
        `SELECT "action", "entity", "entityId", "before", "after" FROM "AuditLog" WHERE "entity" = 'OwnerSettlement'`,
      );
      expect(audits.map((a) => a.action)).toEqual(
        expect.arrayContaining([
          "management.settlement.created",
          "management.settlement.issued",
          "management.settlement.paid",
          "management.settlement.pdf_link_issued",
          "management.settlement.email_resent",
          "management.settlement.payment_reversed",
        ]),
      );
      const outbox = await rows(`SELECT * FROM "OutboxJob" WHERE "type" = 'email'`);
      for (const text of [JSON.stringify(audits), JSON.stringify(outbox)]) {
        for (const forbidden of ["Zoe", "Ñandú", "example.com", "REF-PRIVADA-77", "Calle ", "@"]) {
          expect(text, forbidden).not.toContain(forbidden);
        }
      }
    });
  });
});
