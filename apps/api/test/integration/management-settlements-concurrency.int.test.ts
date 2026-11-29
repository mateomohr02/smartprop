import { randomUUID } from "node:crypto";
import { ledgerIdempotencyKey, settlementPayKey } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { createLedgerService } from "../../src/modules/ledger/ledger.service.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement } from "./installments-fixtures.js";
import {
  contractWithIssuedInstallments,
  seedCashAccount,
  type CollectionsContract,
} from "./management-collections-fixtures.js";

/**
 * Concurrencia de las liquidaciones (GM5-04, D47; orden de bloqueos O-40: contrato -> cuotas -> cobro -> liquidacion -> partes -> caja ->
 * moneda -> secuencia). Postgres real con RLS; los pedidos salen en paralelo con `Promise.all` contra la API real. Cada prueba
 * verifica que (a) no hay 500 ni interbloqueo, (b) el resultado es UNO de los ordenes seriales validos (nunca una mezcla) y (c) la base
 * queda coherente (los disparadores diferidos de INV-12 y el libro la vigilan tambien).
 */

const MGMT = "/api/v1/management";
const SETTLEMENTS = `${MGMT}/settlements`;

describe("gestion · liquidaciones · concurrencia (GM5-04)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];

  beforeAll(async () => {
    // Pool holgado: varios pedidos en vuelo, cada PDF con su fila `pending` en otra transaccion.
    h = await startAuthHarness({ poolMax: 16 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    h.clock.set("2026-11-11T12:00:00Z");
    w = await prepareInventoryWorld(h);
    await enableManagement(h, "a");
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    ({ app } = h.build({}, undefined, {
      documents: { storage: new FakeDocumentStorage(h.clock) },
    }));
  });

  type As = Parameters<InventoryWorld["as"]>[0];
  const key = (): string => `key-${randomUUID()}`;
  const post = (as: As, url: string, body: object = {}) =>
    request(app).post(url).set(w.as(as)).send(body);
  const payS = (as: As, id: string, body: object, idempotencyKey: string = key()) =>
    request(app)
      .post(`${SETTLEMENTS}/${id}/pay`)
      .set(w.as(as))
      .set("Idempotency-Key", idempotencyKey)
      .send(body);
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
  const statuses = (results: request.Response[]) =>
    results.map((r) => r.status).sort((a, b) => a - b);

  async function contract(
    over: { baseRent?: number; email?: boolean } = {},
  ): Promise<CollectionsContract> {
    const c = await contractWithIssuedInstallments(h, {
      startDate: "2026-09-01",
      endDate: "2028-08-31",
      baseRent: over.baseRent ?? 10_000_000,
      first: "2026-09-01",
      generatedAt: "2026-09-02T15:00:00Z",
      terms: { lateFeeDailyBp: 0, lateFeeDestination: "agency", adminFeeBp: 600 },
    });
    if (over.email) {
      await h.migrator.query(
        `UPDATE "Person" SET "emailNorm" = 'prop@example.com' WHERE "id" = $1`,
        [c.contract.ownerIds[0]],
      );
    }
    return c;
  }

  async function collect(
    c: CollectionsContract,
    amount: number,
    receivedOn: string,
  ): Promise<string> {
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

  /** Propietario con la cuota de septiembre cobrada y un borrador listo; el reloj queda a fin de mes. */
  async function drafted(over: { rent?: number; email?: boolean } = {}) {
    const c = await contract({
      baseRent: over.rent ?? 10_000_000,
      ...(over.email ? { email: true } : {}),
    });
    const paymentId = await collect(c, over.rent ?? 10_000_000, "2026-09-08");
    h.clock.set("2026-09-30T15:00:00Z");
    const ownerId = c.contract.ownerIds[0]!;
    const draft = (
      await post("ownerA", SETTLEMENTS, {
        ownerPersonId: ownerId,
        currency: "ARS",
        cutoffDate: "2026-09-30",
      }).expect(201)
    ).body.data as { id: string };
    return { c, ownerId, paymentId, id: draft.id };
  }

  const status = async (id: string) =>
    (
      await rows<{ status: string; number: number | null; payAttempt: number }>(
        `SELECT "status", "number", "payAttempt" FROM "OwnerSettlement" WHERE "id" = $1`,
        [id],
      )
    )[0]!;

  it("dos emisiones simultaneas del mismo borrador: una gana (200) y la otra 409; un numero, un PDF, un email", async () => {
    const { id } = await drafted({ email: true });
    const results = await Promise.all([
      post("ownerA", `${SETTLEMENTS}/${id}/issue`),
      post("adminA", `${SETTLEMENTS}/${id}/issue`),
    ]);
    expect(statuses(results)).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe("INVALID_TRANSITION");
    expect(await status(id)).toMatchObject({ status: "issued", number: 1 });
    expect(await countOf("Document", `"ownerType" = 'owner_settlement'`)).toBe(1);
    expect(await countOf("OutboxJob", `"type" = 'email'`)).toBe(1);
    expect(await countOf("PaymentOwnerShare", `"settlementId" = $1`, [id])).toBe(1);
    expect(await countOf("AuditLog", `"action" = 'management.settlement.issued'`)).toBe(1);
  });

  it("emisiones simultaneas de DOS propietarios: dos numeros distintos y correlativos, sin saltos", async () => {
    const [x, y] = [await drafted(), await drafted()];
    const results = await Promise.all([
      post("ownerA", `${SETTLEMENTS}/${x.id}/issue`),
      post("ownerA", `${SETTLEMENTS}/${y.id}/issue`),
    ]);
    expect(statuses(results)).toEqual([200, 200]);
    const numbers = (
      await rows<{ number: number }>(
        `SELECT "number" FROM "OwnerSettlement" WHERE "number" IS NOT NULL ORDER BY "number"`,
      )
    ).map((r) => r.number);
    // La siembra comun deja una liquidacion numerada por tenant: los dos nuevos son los ultimos y consecutivos.
    expect(numbers.slice(-2)[1]! - numbers.slice(-2)[0]!).toBe(1);
  });

  it("dos altas simultaneas de la liquidacion del mismo propietario y moneda: una crea (201) y la otra abre el mismo borrador (200)", async () => {
    const c = await contract();
    await collect(c, 10_000_000, "2026-09-08");
    h.clock.set("2026-09-30T15:00:00Z");
    const body = {
      ownerPersonId: c.contract.ownerIds[0],
      currency: "ARS",
      cutoffDate: "2026-09-30",
    };
    const results = await Promise.all([
      post("ownerA", SETTLEMENTS, body),
      post("adminA", SETTLEMENTS, body),
    ]);
    expect(statuses(results)).toEqual([200, 201]);
    expect(new Set(results.map((r) => r.body.data.id)).size).toBe(1);
    expect(await countOf("OwnerSettlement", `"ownerPersonId" = $1`, [body.ownerPersonId])).toBe(1);
  });

  it("emitir ∥ revertir un cobro con partes del borrador: gana uno solo (nunca un cobro revertido con su parte en una emitida)", async () => {
    const outcomes = new Set<string>();
    for (let round = 0; round < 6; round += 1) {
      await h.reset();
      h.clock.set("2026-11-11T12:00:00Z");
      w = await prepareInventoryWorld(h);
      await enableManagement(h, "a");
      await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
      ({ app } = h.build({}, undefined, {
        documents: { storage: new FakeDocumentStorage(h.clock) },
      }));
      const c = await contract({ baseRent: 20_000_000 });
      await collect(c, 10_000_000, "2026-09-08");
      const second = await collect(c, 10_000_000, "2026-09-10");
      h.clock.set("2026-09-30T15:00:00Z");
      const ownerId = c.contract.ownerIds[0]!;
      const id = (
        await post("ownerA", SETTLEMENTS, {
          ownerPersonId: ownerId,
          currency: "ARS",
          cutoffDate: "2026-09-30",
        }).expect(201)
      ).body.data.id as string;

      const [issued, reversed] = await Promise.all([
        post("ownerA", `${SETTLEMENTS}/${id}/issue`),
        post("ownerA", `${MGMT}/payments/${second}/reverse`, { reasonCode: "entered_in_error" }),
      ]);
      const pair = `${issued.status}/${reversed.status}`;
      outcomes.add(pair);
      expect(
        ["200/409", "409/200"],
        `ronda ${round}: ${pair} ${issued.text} ${reversed.text}`,
      ).toContain(pair);
      const share = (
        await rows<{ settlementId: string | null; voidedAt: Date | null }>(
          `SELECT "settlementId", "voidedAt" FROM "PaymentOwnerShare" WHERE "paymentId" = $1`,
          [second],
        )
      )[0]!;
      if (issued.status === 200) {
        expect(reversed.body.code).toBe("IN_ISSUED_SETTLEMENT");
        expect(share).toMatchObject({ settlementId: id, voidedAt: null });
      } else {
        expect(issued.body.code).toBe("SETTLEMENT_ITEMS_TAKEN");
        expect(share.settlementId).toBeNull();
        expect(share.voidedAt).not.toBeNull();
        expect((await status(id)).status).toBe("draft");
      }
    }
    expect(outcomes.size).toBeGreaterThan(0);
  }, 240_000);

  it("emitir ∥ cobrar otra cuota del mismo propietario: ni 500 ni mezcla (se emite lo visto o se pide recalcular)", async () => {
    const { c, id } = await drafted();
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'active' WHERE "id" = $1`, [
      c.contract.id,
    ]);
    h.clock.set("2026-10-02T15:00:00Z");
    const { generateInstallments } = await import("../../src/worker/jobs/installments-generate.js");
    await generateInstallments({ sequelize: h.sequelize }, h.clock);
    h.clock.set("2026-09-30T15:00:00Z");
    const [issued, paid] = await Promise.all([
      post("ownerA", `${SETTLEMENTS}/${id}/issue`),
      request(app).post(`${MGMT}/payments`).set(w.as("ownerA")).set("Idempotency-Key", key()).send({
        contractId: c.contract.id,
        cashAccountId: c.cashId,
        amount: 1_000_000,
        receivedOn: "2026-09-30",
        method: "bank_transfer",
      }),
    ]);
    expect([200, 409]).toContain(issued.status);
    expect([201, 409, 422]).toContain(paid.status);
    expect(issued.status).not.toBe(500);
    expect(paid.status).not.toBe(500);
    // Lo emitido coincide con sus lineas (INV-12 lo exige al confirmar); si no se emitio, el borrador sigue intacto.
    const st = await status(id);
    expect(st.status).toBe(issued.status === 200 ? "issued" : "draft");
  });

  it("pagar ∥ pagar con el mismo cuerpo: los dos responden 200, un solo asiento y un solo intento (idempotente)", async () => {
    const { c, id } = await drafted();
    await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
    const body = { cashAccountId: c.cashId, paidOn: "2026-09-30", reference: "TRF 1" };
    const results = await Promise.all([payS("ownerA", id, body), payS("adminA", id, body)]);
    expect(statuses(results)).toEqual([200, 200]);
    expect((await status(id)).payAttempt).toBe(1);
    const tx = await rows(`SELECT 1 FROM "LedgerTransaction" WHERE "idempotencyKey" = $1`, [
      settlementPayKey(id),
    ]);
    expect(tx).toHaveLength(1);
  });

  it("O-67 · pagar ∥ pagar con la MISMA clave: los dos 200, un asiento y un solo intento guardado", async () => {
    const { c, id } = await drafted();
    await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
    const body = { cashAccountId: c.cashId, paidOn: "2026-09-30" };
    const k1 = key();
    const results = await Promise.all([
      payS("ownerA", id, body, k1),
      payS("adminA", id, body, k1),
      payS("ownerA", id, body, k1),
    ]);
    expect(statuses(results)).toEqual([200, 200, 200]);
    expect((await status(id)).payAttempt).toBe(1);
    expect(await countOf("SettlementPayAttempt", `"settlementId" = $1`, [id])).toBe(1);
    expect(
      await rows(`SELECT 1 FROM "LedgerTransaction" WHERE "idempotencyKey" = $1`, [
        settlementPayKey(id),
      ]),
    ).toHaveLength(1);
  });

  it("O-67 · pagar con claves DISTINTAS y el mismo cuerpo, a la vez: un solo asiento y un solo intento, con las tres claves anotadas en ese intento (el otro ve la liquidacion pagada)", async () => {
    const { c, id } = await drafted();
    await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
    const body = { cashAccountId: c.cashId, paidOn: "2026-09-30" };
    const results = await Promise.all([
      payS("ownerA", id, body),
      payS("adminA", id, body),
      payS("ownerA", id, body),
    ]);
    expect(statuses(results)).toEqual([200, 200, 200]);
    expect((await status(id)).payAttempt).toBe(1);
    // Una clave por pedido, todas contra el MISMO intento (O-67): ninguna abre otro pago si luego se revierte el vigente.
    expect(
      await rows(
        `SELECT DISTINCT "attempt" FROM "SettlementPayAttempt" WHERE "settlementId" = $1`,
        [id],
      ),
    ).toEqual([{ attempt: 1 }]);
    expect(await countOf("SettlementPayAttempt", `"settlementId" = $1`, [id])).toBe(3);
    expect(
      await rows(
        `SELECT 1 FROM "LedgerTransaction" WHERE "kind" = 'settlement_payment' AND "sourceId" = $1`,
        [id],
      ),
    ).toHaveLength(1);
  });

  it("O-67 · reintento tardio con la clave vieja ∥ pago nuevo tras la reversa: el reintento 409 ALREADY_REVERSED y hay un solo asiento D vigente", async () => {
    const { c, id } = await drafted();
    await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
    const body = { cashAccountId: c.cashId, paidOn: "2026-09-30" };
    const k1 = key();
    await payS("ownerA", id, body, k1).expect(200);
    await post("ownerA", `${SETTLEMENTS}/${id}/reverse-payment`, {
      reasonCode: "entered_in_error",
    }).expect(200);
    const results = await Promise.all([
      payS("ownerA", id, body, k1),
      payS("adminA", id, body, key()),
      payS("ownerA", id, body, k1),
    ]);
    expect(statuses(results)).toEqual([200, 409, 409]);
    expect((await status(id)).payAttempt).toBe(2);
    expect(await countOf("SettlementPayAttempt", `"settlementId" = $1`, [id])).toBe(2);
    // D1 (revertido, con su reversa) y D2 (vigente): nunca dos asientos D sin revertir.
    const open = await rows(
      `SELECT t."id" FROM "LedgerTransaction" t
        WHERE t."kind" = 'settlement_payment' AND t."sourceId" = $1
          AND NOT EXISTS (SELECT 1 FROM "LedgerTransaction" r WHERE r."reversesTransactionId" = t."id")`,
      [id],
    );
    expect(open).toHaveLength(1);
  });

  it("pagar ∥ pagar con otro cuerpo (otra fecha): gana uno (200), el otro 409", async () => {
    const { c, id } = await drafted();
    await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
    const results = await Promise.all([
      payS("ownerA", id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }),
      payS("adminA", id, { cashAccountId: c.cashId, paidOn: "2026-09-29" }),
    ]);
    expect(statuses(results)).toEqual([200, 409]);
    expect((await status(id)).payAttempt).toBe(1);
  });

  it("pagar ∥ anular la emitida: uno solo (pago y luego la anulacion es 409, o anulada y luego el pago es 409)", async () => {
    const { c, id } = await drafted();
    await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
    const [paid, voided] = await Promise.all([
      payS("ownerA", id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }),
      post("adminA", `${SETTLEMENTS}/${id}/void`),
    ]);
    expect(statuses([paid, voided])).toEqual([200, 409]);
    expect((await status(id)).status).toBe(paid.status === 200 ? "paid" : "void");
    if (voided.status === 200) {
      expect(await countOf("PaymentOwnerShare", `"settlementId" = $1`, [id])).toBe(0);
      expect(
        await countOf("LedgerTransaction", `"idempotencyKey" = $1`, [settlementPayKey(id)]),
      ).toBe(0);
    }
  });

  it("pagar ∥ retirar fondos de la misma caja: la caja alcanza para uno solo; nunca queda en negativo", async () => {
    const { c, id } = await drafted();
    await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
    const ledger = createLedgerService({
      repository: createLedgerRepository(h.sequelize),
      clock: h.clock,
    });
    const own = await seedCashAccount(h, "a", { custody: "own" });
    // Un retiro de 1.000.000 de la caja de terceros (10.000.000) a una propia: con el pago de 9.400.000 no entran los dos.
    const withdraw = (): Promise<"posted" | "insufficient"> =>
      withTenantContext(h.sequelize, h.seed.a.id, async (ctx) => {
        const from = (
          await ledger.ensureAccount(ctx, { code: "1.2", currency: "ARS", cashAccountId: c.cashId })
        ).accountId;
        const to = (
          await ledger.ensureAccount(ctx, { code: "1.3", currency: "ARS", cashAccountId: own })
        ).accountId;
        const funds = await ledger.readThirdPartyFunds(ctx, "ARS", from);
        if (funds < 1_000_000) return "insufficient" as const;
        const transferId = randomUUID();
        await ledger.postTransaction(ctx, {
          kind: "cash_transfer",
          occurredOn: "2026-09-30",
          source: { type: "cash_transfer", id: transferId },
          idempotencyKey: ledgerIdempotencyKey.cashTransfer(transferId),
          entries: [
            { accountId: to, direction: "debit", amount: 1_000_000n, currency: "ARS" },
            { accountId: from, direction: "credit", amount: 1_000_000n, currency: "ARS" },
          ],
          createdBy: h.seed.a.ownerId,
        });
        return "posted" as const;
      });
    const [paid, moved] = await Promise.all([
      payS("ownerA", id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }),
      withdraw(),
    ]);
    const payOk = paid.status === 200;
    expect(payOk !== (moved === "posted")).toBe(true);
    if (!payOk) expect(paid.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
    const balance = BigInt(
      (
        await rows<{ balance: string }>(
          `SELECT COALESCE(sum(b."balance"), 0)::text AS balance FROM "LedgerBalance" b
             JOIN "LedgerAccount" a ON a."id" = b."accountId" WHERE a."cashAccountId" = $1`,
          [c.cashId],
        )
      )[0]!.balance,
    );
    expect(balance).toBe(payOk ? 600_000n : 9_000_000n);
  });

  it("revertir un cobro ∥ pagar la liquidacion que lo contiene: o 409 (sigue emitida) o la reversa queda como parte `reversal`", async () => {
    for (let round = 0; round < 4; round += 1) {
      await h.reset();
      h.clock.set("2026-11-11T12:00:00Z");
      w = await prepareInventoryWorld(h);
      await enableManagement(h, "a");
      await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
      ({ app } = h.build({}, undefined, {
        documents: { storage: new FakeDocumentStorage(h.clock) },
      }));
      const { c, paymentId, id } = await drafted();
      await post("ownerA", `${SETTLEMENTS}/${id}/issue`).expect(200);
      const [paid, reversed] = await Promise.all([
        payS("ownerA", id, { cashAccountId: c.cashId, paidOn: "2026-09-30" }),
        post("ownerA", `${MGMT}/payments/${paymentId}/reverse`, { reasonCode: "entered_in_error" }),
      ]);
      expect(paid.status, `ronda ${round}: ${paid.text}`).toBe(200);
      const reversalShares = await countOf(
        "PaymentOwnerShare",
        `"paymentId" = $1 AND "kind" = 'reversal'`,
        [paymentId],
      );
      if (reversed.status === 200) {
        // La liquidacion estaba pagada cuando se reviertio: la parte negativa va a la proxima.
        expect(reversalShares).toBe(1);
        expect((await status(id)).status).toBe("paid");
      } else {
        expect(reversed.status).toBe(409);
        expect(reversed.body.code).toBe("IN_ISSUED_SETTLEMENT");
        expect(reversalShares).toBe(0);
      }
    }
  }, 240_000);
});
