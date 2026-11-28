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
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { extractPdfText } from "../../test-utils/pdf-text.js";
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
  async function collect(c: CollectionsContract, amount: number, receivedOn: string) {
    h.clock.set(`${receivedOn}T15:00:00Z`);
    const res = await request(app)
      .post(`${MGMT}/payments`)
      .set(w.as("ownerA"))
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
});
