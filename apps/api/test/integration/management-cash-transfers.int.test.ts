import { randomUUID } from "node:crypto";
import {
  ApiErrorResponseSchema,
  CashAccountListDtoSchema,
  CashTransferListDtoSchema,
  CoverageDtoSchema,
  apiSuccessSchema,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { enableManagement } from "./installments-fixtures.js";
import { balancesByCode, ledgerRows, seedCashAccount } from "./management-collections-fixtures.js";
import {
  MGMT,
  TRANSFERS,
  co03Contract,
  countOf,
  coverageOf,
  getAs,
  newKey,
  parseTransfer,
  pay,
  payCo03,
  paymentBody,
  reverseTransfer,
  rows,
  shapeOf,
  transfer,
  transferBody,
  transferFootprint,
  type As,
  type Kit,
} from "./management-cash-transfers-fixtures.js";

/**
 * Modulo `cash`, parte 2 (GM5-05, D47, D48 O-61): `POST /cash/transfers` (L18-22..24), `GET /cash/transfers`,
 * `POST /cash/transfers/:id/reverse` (L22-13) y `GET /cash/coverage` (INV-07, SEC-40, FUN-24). Postgres real con RLS y dos tenants. Los
 * asientos se comparan con los de `docs/gestion-casos-de-oro.md` (CO-03, asiento E) y las carreras estan en
 * `management-cash-transfers-concurrency.int.test.ts`. La siembra comun deja una caja de terceros con 11.100 de saldo en cada tenant: las
 * cifras de CO-03 se miden contra esa base (`cov0`).
 */

const asRows = (r: { code: string; direction: string; amount: string }[]) =>
  r.map((x) => [x.code, x.direction, x.amount]);

describe("gestion · traspasos y cobertura (GM5-05)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let k: Kit;

  beforeAll(async () => {
    h = await startAuthHarness();
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    w = await prepareInventoryWorld(h);
    k = { h, w, app: h.build().app };
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    // La siembra comun deja contratos activos con cobros propios: se cierran para partir solo con lo que cada prueba siembra.
    await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended'`);
    h.clock.set("2026-09-01T15:00:00Z");
  });

  const ownBank = () => seedCashAccount(h, "a", { kind: "bank", custody: "own" });

  /** Saldo de una caja segun la API (`GET /cash-accounts`). */
  async function balanceOf(id: string): Promise<number> {
    const res = await getAs(k, "ownerA", `${MGMT}/cash-accounts`).expect(200);
    const list = apiSuccessSchema(CashAccountListDtoSchema).parse(res.body).data;
    const box = list.find((b) => b.id === id);
    if (!box) throw new Error("la caja no figura en la lista");
    return box.balance;
  }

  const feesOf = (c: { liabilities: { code: string; amount: number }[] }, code: string) =>
    c.liabilities.find((l) => l.code === code)!.amount;

  // =====================================================================================================================
  describe("CO-03 · retiro de fondos propios (asiento E, L18-22, L18-24)", () => {
    it("retira honorarios 3.000.000 y punitorios 805.000: el asiento E y los saldos finales salen al centavo", async () => {
      const cov0 = await coverageOf(k);
      const baseline = await balancesByCode(h, "a");
      const c = await co03Contract(h);
      await payCo03(k, c);
      const own = await ownBank();

      // Cobertura antes del retiro: excedente 805.000, honorarios por retirar 3.000.000, retirable 3.805.000.
      const before = await coverageOf(k);
      expect(before.covered).toBe(true);
      expect(before.thirdPartyCash - cov0.thirdPartyCash).toBe(50_805_000);
      expect(feesOf(before, "2.1") - feesOf(cov0, "2.1")).toBe(47_000_000);
      expect(before.feesToWithdraw - cov0.feesToWithdraw).toBe(3_000_000);
      expect(before.surplus - cov0.surplus).toBe(805_000);
      expect(before.ownFundsInCash - cov0.ownFundsInCash).toBe(805_000);
      expect(before.withdrawable - cov0.withdrawable).toBe(3_805_000);

      const res = await transfer(
        k,
        "ownerA",
        transferBody(c.cashId, own, {
          kind: "own_funds_withdrawal",
          amount: 3_805_000,
          feesRecognizedAmount: 3_000_000,
          reference: "Retiro septiembre",
        }),
      ).expect(201);
      const dto = parseTransfer(res);
      expect(dto).toMatchObject({
        kind: "own_funds_withdrawal",
        currency: "ARS",
        amount: 3_805_000,
        feesRecognizedAmount: 3_000_000,
        ownFundsAmount: 805_000,
        occurredOn: "2026-09-01",
        reference: "Retiro septiembre",
        status: "posted",
        reversedAt: null,
      });
      expect(dto.from).toMatchObject({ id: c.cashId, kind: "bank", custody: "third_party" });
      expect(dto.to).toMatchObject({ id: own, kind: "bank", custody: "own" });

      // Asiento E (clave `cash_transfer:<traspaso>`): 1.3 / 1.2 y 2.7 / 4.1, exactos.
      expect(asRows(await ledgerRows(h, `cash_transfer:${dto.id}`))).toEqual([
        ["1.3", "debit", "3805000"],
        ["1.2", "credit", "3805000"],
        ["2.7", "debit", "3000000"],
        ["4.1", "credit", "3000000"],
      ]);
      const after = await balancesByCode(h, "a");
      const delta = (code: string): bigint => (after[code] ?? 0n) - (baseline[code] ?? 0n);
      expect(delta("1.2")).toBe(47_000_000n);
      expect(delta("1.3")).toBe(3_805_000n);
      expect(delta("2.1")).toBe(47_000_000n);
      expect(delta("2.7")).toBe(0n);
      expect(delta("4.1")).toBe(3_000_000n);
      expect(delta("4.4")).toBe(805_000n);

      // Cobertura despues: exacta (el banco de terceros iguala a 2.1), sin honorarios por retirar y con la misma base.
      const done = await coverageOf(k);
      expect(done.covered).toBe(true);
      expect(done.feesToWithdraw).toBe(0);
      expect(done.surplus).toBe(cov0.surplus);
      expect(done.withdrawable).toBe(cov0.withdrawable);
      expect(await balanceOf(c.cashId)).toBe(47_000_000);
      expect(await balanceOf(own)).toBe(3_805_000);

      // AuditLog en la misma transaccion, sin la referencia ni nombres.
      const audit = await rows<{ action: string; userId: string; after: Record<string, unknown> }>(
        h,
        `SELECT "action","userId","after" FROM "AuditLog" WHERE "entity" = 'CashTransfer' AND "entityId" = $1`,
        [dto.id],
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]!.action).toBe("management.cash_transfer.own_funds_withdrawn");
      expect(audit[0]!.userId).toBe(w.userId.ownerA);
      expect(JSON.stringify(audit[0]!.after)).not.toContain("Retiro septiembre");
      expect(audit[0]!.after).toMatchObject({ amount: 3_805_000, feesRecognizedAmount: 3_000_000 });
      // Efecto secundario: no hay ninguno (sin outbox ni datos personales).
      expect(await countOf(h, "OutboxJob", `"payload"::text LIKE $1`, [`%${dto.id}%`])).toBe(0);
    });

    it("L18-24: retirar solo los punitorios (sin honorarios) mueve plata y no toca 2.7 ni 4.1", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const own = await ownBank();
      const before = await coverageOf(k);

      const dto = parseTransfer(
        await transfer(
          k,
          "ownerA",
          transferBody(c.cashId, own, { kind: "own_funds_withdrawal", amount: 805_000 }),
        ).expect(201),
      );
      expect(dto).toMatchObject({ feesRecognizedAmount: 0, ownFundsAmount: 805_000 });
      expect(asRows(await ledgerRows(h, `cash_transfer:${dto.id}`))).toEqual([
        ["1.3", "debit", "805000"],
        ["1.2", "credit", "805000"],
      ]);
      const after = await coverageOf(k);
      expect(after.feesToWithdraw).toBe(3_000_000);
      expect(after.ownFundsInCash).toBe(before.ownFundsInCash - 805_000);
      expect(after.withdrawable).toBe(before.withdrawable - 805_000);
    });

    it("L18-23: retirar un centavo de mas da 409 INSUFFICIENT_THIRD_PARTY_FUNDS y no cambia nada; el maximo exacto pasa y deja el excedente en cero", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const own = await ownBank();
      const max = (await coverageOf(k)).withdrawable;
      const body = (amount: number, fees = 3_000_000) =>
        transferBody(c.cashId, own, {
          kind: "own_funds_withdrawal",
          amount,
          feesRecognizedAmount: fees,
        });

      const footprint = await transferFootprint(h);
      const over = await transfer(k, "ownerA", body(max + 1)).expect(409);
      expect(over.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      ApiErrorResponseSchema.parse(over.body);
      expect(await transferFootprint(h)).toEqual(footprint);

      // Honorarios por encima de lo que hay en 2.7: 409 aunque la caja tenga plata.
      const fees = await transfer(k, "ownerA", body(3_000_001, 3_000_001)).expect(409);
      expect(fees.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await transferFootprint(h)).toEqual(footprint);

      await transfer(k, "ownerA", body(max)).expect(201);
      const after = await coverageOf(k);
      expect(after.surplus).toBe(0);
      expect(after.covered).toBe(true);
      expect(after.withdrawable).toBe(0);
      // Sin excedente, ni un centavo mas.
      const one = await transfer(k, "ownerA", body(1, 0)).expect(409);
      expect(one.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
    });

    it("O-61: con un deficit previo no se retira nada, ni siquiera honorarios; un traspaso entre cajas de terceros si", async () => {
      const c = await co03Contract(h);
      h.clock.set("2026-08-05T15:00:00Z");
      const payment = await pay(
        k,
        "ownerA",
        paymentBody(c, { amount: 50_000_000, receivedOn: "2026-08-05" }),
      ).expect(201);
      const own = await ownBank();
      // Se retiran los honorarios (3.000.000) y despues el owner revierte el cobro (O-49): quedan los terceros sin cobertura.
      await transfer(
        k,
        "ownerA",
        transferBody(c.cashId, own, {
          kind: "own_funds_withdrawal",
          amount: 3_000_000,
          feesRecognizedAmount: 3_000_000,
          occurredOn: "2026-08-05",
        }),
      ).expect(201);
      await request(k.app)
        .post(`${MGMT}/payments/${payment.body.data.id as string}/reverse`)
        .set(w.as("ownerA"))
        .send({ reasonCode: "wrong_amount" })
        .expect(200);
      const deficit = await coverageOf(k);
      expect(deficit.covered).toBe(false);
      expect(deficit.deficit).toBeGreaterThan(0);
      expect(deficit.withdrawable).toBe(0);

      const footprint = await transferFootprint(h);
      for (const [amount, fees] of [
        [1, 0],
        [100, 100],
      ] as const) {
        const res = await transfer(
          k,
          "ownerA",
          transferBody(c.cashId, own, {
            kind: "own_funds_withdrawal",
            amount,
            feesRecognizedAmount: fees,
            occurredOn: "2026-08-05",
          }),
        ).expect(409);
        expect(res.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      }
      expect(await transferFootprint(h)).toEqual(footprint);

      // Entre cajas de la misma custodia la cobertura no cambia: se permite aunque haya deficit (la caja de origen tiene saldo).
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const stub = (await getAs(k, "ownerA", `${MGMT}/cash-accounts`).expect(200)).body.data as {
        id: string;
        balance: number;
        custody: string;
      }[];
      const funded = stub.find((b) => b.custody === "third_party" && b.balance > 0)!;
      await transfer(
        k,
        "ownerA",
        transferBody(funded.id, other, { amount: 1, occurredOn: "2026-08-05" }),
      ).expect(201);
    });
  });

  // =====================================================================================================================
  describe("traspasos entre cajas (L18-22 base, depositos y entre cuentas)", () => {
    it("entre cajas de terceros: asiento 1.2 / 1.2, saldos de las dos cajas, lista y filtros", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const before = await coverageOf(k);

      const dto = parseTransfer(
        await transfer(k, "adminA", transferBody(c.cashId, other, { amount: 7_000_000 })).expect(
          201,
        ),
      );
      expect(dto).toMatchObject({
        kind: "between_accounts",
        amount: 7_000_000,
        feesRecognizedAmount: 0,
        ownFundsAmount: 7_000_000,
        reference: null,
        status: "posted",
      });
      expect(asRows(await ledgerRows(h, `cash_transfer:${dto.id}`))).toEqual([
        ["1.2", "debit", "7000000"],
        ["1.2", "credit", "7000000"],
      ]);
      expect(await balanceOf(c.cashId)).toBe(50_805_000 - 7_000_000);
      expect(await balanceOf(other)).toBe(7_000_000);
      // La cobertura no cambia.
      const after = await coverageOf(k);
      expect({ ...after, cashAccounts: [] }).toEqual({ ...before, cashAccounts: [] });
      expect(after.cashAccounts.map((a) => [a.id, a.balance])).toEqual(
        expect.arrayContaining([
          [c.cashId, 50_805_000 - 7_000_000],
          [other, 7_000_000],
        ]),
      );

      // Lista paginada y con rango de dias: solo los del tenant (incluye el sembrado), el nuevo primero.
      const list = apiSuccessSchema(CashTransferListDtoSchema).parse(
        (await getAs(k, "ownerA", TRANSFERS).expect(200)).body,
      ).data;
      expect(list.items.map((t) => t.id)).toContain(dto.id);
      expect(list.items.map((t) => t.id)).toContain(h.seed.a.cashTransferId);
      expect(list.items.map((t) => t.id)).not.toContain(h.seed.b.cashTransferId);
      expect(list.total).toBe(list.items.length);
      const inRange = apiSuccessSchema(CashTransferListDtoSchema).parse(
        (await getAs(k, "adminA", `${TRANSFERS}?from=2026-09-01&to=2026-09-01`).expect(200)).body,
      ).data;
      expect(inRange.items.map((t) => t.id)).toEqual([dto.id]);
      const empty = apiSuccessSchema(CashTransferListDtoSchema).parse(
        (await getAs(k, "ownerA", `${TRANSFERS}?from=2026-09-02`).expect(200)).body,
      ).data;
      expect(empty.items.map((t) => t.id)).not.toContain(dto.id);
      await getAs(k, "ownerA", `${TRANSFERS}?from=2026-09-02&to=2026-09-01`).expect(422);
    });

    it("deposito de efectivo a banco de terceros: 1.2 / 1.1; de banco a efectivo es 422", async () => {
      const c = await co03Contract(h, { cash: { kind: "cash" } });
      h.clock.set("2026-08-20T15:00:00Z");
      await pay(
        k,
        "ownerA",
        paymentBody(c, { amount: 10_000_000, receivedOn: "2026-08-20", method: "cash" }),
      ).expect(201);
      h.clock.set("2026-09-01T15:00:00Z");
      const bank = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });

      const dto = parseTransfer(
        await transfer(
          k,
          "ownerA",
          transferBody(c.cashId, bank, { kind: "deposit", amount: 4_000_000 }),
        ).expect(201),
      );
      expect(asRows(await ledgerRows(h, `cash_transfer:${dto.id}`))).toEqual([
        ["1.2", "debit", "4000000"],
        ["1.1", "credit", "4000000"],
      ]);
      expect(await balanceOf(c.cashId)).toBe(6_000_000);
      expect(await balanceOf(bank)).toBe(4_000_000);

      const footprint = await transferFootprint(h);
      const wrong = await transfer(
        k,
        "ownerA",
        transferBody(bank, c.cashId, { kind: "deposit", amount: 1_000 }),
      ).expect(422);
      expect(wrong.body.code).toBe("VALIDATION_ERROR");
      expect(await transferFootprint(h)).toEqual(footprint);
    });

    it("entre cajas propias: un retiro anterior financia el traspaso y el origen sin saldo da 409", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const own = await ownBank();
      const own2 = await ownBank();
      await transfer(
        k,
        "ownerA",
        transferBody(c.cashId, own, { kind: "own_funds_withdrawal", amount: 805_000 }),
      ).expect(201);
      const dto = parseTransfer(
        await transfer(k, "adminA", transferBody(own, own2, { amount: 800_000 })).expect(201),
      );
      expect(asRows(await ledgerRows(h, `cash_transfer:${dto.id}`))).toEqual([
        ["1.3", "debit", "800000"],
        ["1.3", "credit", "800000"],
      ]);
      const res = await transfer(k, "adminA", transferBody(own, own2, { amount: 5_001 })).expect(
        409,
      );
      expect(res.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
    });
  });

  // =====================================================================================================================
  describe("validacion, cajas y fechas", () => {
    it("cada regla de las cajas responde su error y no cambia nada", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const thirdPartyBank = await seedCashAccount(h, "a", {
        kind: "bank",
        custody: "third_party",
      });
      const own = await ownBank();
      const usd = await seedCashAccount(h, "a", { currency: "USD", custody: "third_party" });
      const inactive = await seedCashAccount(h, "a", { isActive: false, custody: "third_party" });
      const footprint = await transferFootprint(h);

      const cases: [string, Record<string, unknown>, number, string][] = [
        ["moneda distinta", transferBody(c.cashId, usd), 422, "CURRENCY_MISMATCH"],
        [
          "custodia distinta en un traspaso entre cuentas",
          transferBody(c.cashId, own),
          422,
          "CASH_ACCOUNT_CUSTODY_INVALID",
        ],
        [
          "retiro hacia una caja de terceros",
          transferBody(c.cashId, thirdPartyBank, { kind: "own_funds_withdrawal" }),
          422,
          "CASH_ACCOUNT_CUSTODY_INVALID",
        ],
        [
          "retiro desde una caja propia",
          transferBody(own, thirdPartyBank, { kind: "own_funds_withdrawal" }),
          422,
          "CASH_ACCOUNT_CUSTODY_INVALID",
        ],
        ["caja inactiva", transferBody(c.cashId, inactive), 422, "ACCOUNT_INACTIVE"],
        ["misma caja", transferBody(c.cashId, c.cashId), 422, "VALIDATION_ERROR"],
        [
          "honorarios fuera de un retiro",
          transferBody(c.cashId, thirdPartyBank, { feesRecognizedAmount: 1 }),
          422,
          "VALIDATION_ERROR",
        ],
        [
          "monto cero",
          transferBody(c.cashId, thirdPartyBank, { amount: 0 }),
          422,
          "VALIDATION_ERROR",
        ],
        [
          "monto decimal",
          transferBody(c.cashId, thirdPartyBank, { amount: 10.5 }),
          422,
          "VALIDATION_ERROR",
        ],
        [
          "clase desconocida",
          transferBody(c.cashId, thirdPartyBank, { kind: "gift" }),
          422,
          "VALIDATION_ERROR",
        ],
        [
          "origen sin saldo suficiente",
          transferBody(thirdPartyBank, c.cashId, { amount: 1 }),
          409,
          "INSUFFICIENT_THIRD_PARTY_FUNDS",
        ],
      ];
      for (const [what, body, status, code] of cases) {
        const res = await transfer(k, "ownerA", body);
        expect(res.status, what).toBe(status);
        expect(res.body.code, what).toBe(code);
      }
      expect(await transferFootprint(h)).toEqual(footprint);
    });

    it("fechas: futura 422; el admin no fecha a mas de 62 dias; el owner si y queda en AuditLog", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const future = await transfer(
        k,
        "ownerA",
        transferBody(c.cashId, other, { occurredOn: "2026-09-02" }),
      ).expect(422);
      expect(future.body.code).toBe("BACKDATE_NOT_ALLOWED");
      const old = await transfer(
        k,
        "adminA",
        transferBody(c.cashId, other, { occurredOn: "2026-06-01" }),
      ).expect(422);
      expect(old.body.code).toBe("BACKDATE_NOT_ALLOWED");

      const dto = parseTransfer(
        await transfer(
          k,
          "ownerA",
          transferBody(c.cashId, other, { occurredOn: "2026-06-01" }),
        ).expect(201),
      );
      expect(dto.occurredOn).toBe("2026-06-01");
      expect(await countOf(h, "AuditLog", `"action" = 'management.ledger.backdated'`)).toBe(1);
    });

    it("la clave Idempotency-Key es obligatoria (8 a 100 caracteres)", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const body = transferBody(c.cashId, other);
      const footprint = await transferFootprint(h);
      const missing = await request(k.app).post(TRANSFERS).set(w.as("ownerA")).send(body);
      expect(missing.status).toBe(422);
      expect(missing.body.code).toBe("VALIDATION_ERROR");
      await transfer(k, "ownerA", body, "corta").expect(422);
      await transfer(k, "ownerA", body, "x".repeat(101)).expect(422);
      expect(await transferFootprint(h)).toEqual(footprint);
    });
  });

  // =====================================================================================================================
  describe("idempotencia (L18, Idempotency-Key)", () => {
    it("reintento identico: 200 con el mismo traspaso y un solo asiento; con otro cuerpo, 409 IDEMPOTENCY_CONFLICT", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const key = newKey();
      const body = transferBody(c.cashId, other, { amount: 2_000_000 });
      const first = await transfer(k, "ownerA", body, key).expect(201);
      const txs = await countOf(h, "LedgerTransaction");
      const again = await transfer(k, "ownerA", body, key).expect(200);
      expect(parseTransfer(again).id).toBe(parseTransfer(first).id);
      expect(await countOf(h, "LedgerTransaction")).toBe(txs);
      expect(await countOf(h, "CashTransfer", `"idempotencyKey" = $1`, [key])).toBe(1);

      const different = await transfer(
        k,
        "ownerA",
        transferBody(c.cashId, other, { amount: 2_000_001 }),
        key,
      ).expect(409);
      expect(different.body.code).toBe("IDEMPOTENCY_CONFLICT");
      expect(await countOf(h, "LedgerTransaction")).toBe(txs);
      expect(await balanceOf(other)).toBe(2_000_000);
    });
  });

  // =====================================================================================================================
  describe("roles (FUN-24, SEC-40, L18-25)", () => {
    it("el admin traspasa entre cajas pero no retira fondos propios (403) y el agente no entra a ninguna ruta", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const own = await ownBank();
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const withdrawal = transferBody(c.cashId, own, {
        kind: "own_funds_withdrawal",
        amount: 805_000,
      });
      const footprint = await transferFootprint(h);

      expect((await transfer(k, "adminA", withdrawal)).status).toBe(403);
      expect((await transfer(k, "agentA", withdrawal)).status).toBe(403);
      expect((await transfer(k, "agentA", transferBody(c.cashId, other))).status).toBe(403);
      expect((await getAs(k, "agentA", TRANSFERS)).status).toBe(403);
      expect((await getAs(k, "agentA", `${MGMT}/cash/coverage`)).status).toBe(403);
      expect(await transferFootprint(h)).toEqual(footprint);

      await transfer(k, "adminA", transferBody(c.cashId, other)).expect(201);
      expect((await getAs(k, "adminA", `${MGMT}/cash/coverage`)).status).toBe(200);
      await transfer(k, "ownerA", withdrawal).expect(201);
    });

    it("revertir un traspaso es solo del owner: el admin y el agente reciben 403 y no cambia nada", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const dto = parseTransfer(
        await transfer(k, "adminA", transferBody(c.cashId, other)).expect(201),
      );
      const footprint = await transferFootprint(h);
      expect((await reverseTransfer(k, "adminA", dto.id)).status).toBe(403);
      expect((await reverseTransfer(k, "agentA", dto.id)).status).toBe(403);
      expect(await transferFootprint(h)).toEqual(footprint);
    });
  });

  // =====================================================================================================================
  describe("reversa (L22-13)", () => {
    it("revertir un retiro devuelve el dinero a terceros y reinstala 2.7; repetirla con el mismo motivo es 200 sin otro asiento y con otro motivo, 409", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const own = await ownBank();
      const before = await coverageOf(k);
      const dto = parseTransfer(
        await transfer(
          k,
          "ownerA",
          transferBody(c.cashId, own, {
            kind: "own_funds_withdrawal",
            amount: 3_805_000,
            feesRecognizedAmount: 3_000_000,
          }),
        ).expect(201),
      );

      const done = parseTransfer(
        await reverseTransfer(k, "ownerA", dto.id, { reasonCode: "entered_in_error" }).expect(200),
      );
      expect(done).toMatchObject({ id: dto.id, status: "reversed" });
      expect(done.reversedAt).not.toBeNull();
      expect(asRows(await ledgerRows(h, `cash_transfer:${dto.id}:reversal`))).toEqual([
        ["1.3", "credit", "3805000"],
        ["1.2", "debit", "3805000"],
        ["2.7", "credit", "3000000"],
        ["4.1", "debit", "3000000"],
      ]);
      const restored = await coverageOf(k);
      expect({ ...restored, cashAccounts: [] }).toEqual({ ...before, cashAccounts: [] });
      expect(await balanceOf(own)).toBe(0);
      const reversalRow = await rows<{ reversalReasonCode: string; reversalTransactionId: string }>(
        h,
        `SELECT "reversalReasonCode","reversalTransactionId" FROM "CashTransfer" WHERE "id" = $1`,
        [dto.id],
      );
      expect(reversalRow[0]!.reversalReasonCode).toBe("entered_in_error");
      expect(
        await countOf(
          h,
          "AuditLog",
          `"entityId" = $1 AND "action" = 'management.cash_transfer.reversed'`,
          [dto.id],
        ),
      ).toBe(1);

      const txs = await countOf(h, "LedgerTransaction");
      const same = await reverseTransfer(k, "ownerA", dto.id, { reasonCode: "entered_in_error" });
      expect(same.status).toBe(200);
      expect(await countOf(h, "LedgerTransaction")).toBe(txs);
      const other = await reverseTransfer(k, "ownerA", dto.id, { reasonCode: "duplicate" }).expect(
        409,
      );
      expect(other.body.code).toBe("ALREADY_REVERSED");
      expect(await countOf(h, "LedgerTransaction")).toBe(txs);

      // Un traspaso revertido sigue en la lista, marcado.
      const list = apiSuccessSchema(CashTransferListDtoSchema).parse(
        (await getAs(k, "ownerA", TRANSFERS).expect(200)).body,
      ).data;
      expect(list.items.find((t) => t.id === dto.id)?.status).toBe("reversed");
    });

    it("revertir un traspaso entre cajas devuelve los saldos; si la caja de destino ya gasto el monto, 409 INSUFFICIENT_THIRD_PARTY_FUNDS", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const other = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const third = await seedCashAccount(h, "a", { kind: "bank", custody: "third_party" });
      const first = parseTransfer(
        await transfer(k, "ownerA", transferBody(c.cashId, other, { amount: 6_000_000 })).expect(
          201,
        ),
      );
      await reverseTransfer(k, "ownerA", first.id).expect(200);
      expect(await balanceOf(c.cashId)).toBe(50_805_000);
      expect(await balanceOf(other)).toBe(0);

      const second = parseTransfer(
        await transfer(k, "ownerA", transferBody(c.cashId, other, { amount: 6_000_000 })).expect(
          201,
        ),
      );
      await transfer(k, "ownerA", transferBody(other, third, { amount: 1 })).expect(201);
      const footprint = await transferFootprint(h);
      const blocked = await reverseTransfer(k, "ownerA", second.id).expect(409);
      expect(blocked.body.code).toBe("INSUFFICIENT_THIRD_PARTY_FUNDS");
      expect(await transferFootprint(h)).toEqual(footprint);
      expect(
        (
          await rows<{ status: string }>(h, `SELECT "status" FROM "CashTransfer" WHERE "id" = $1`, [
            second.id,
          ])
        )[0]!.status,
      ).toBe("posted");
    });

    it("un id que no es UUID o un traspaso inexistente es 404", async () => {
      await reverseTransfer(k, "ownerA", "no-es-un-uuid").expect(404);
      await reverseTransfer(k, "ownerA", randomUUID()).expect(404);
    });
  });

  // =====================================================================================================================
  describe("cobertura (GET /cash/coverage, INV-07)", () => {
    it("el contrato valida cuentas, pasivos en orden y monedas en orden ARS, USD", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      await seedCashAccount(h, "a", { currency: "USD", custody: "third_party", name: "Banco USD" });
      await seedCashAccount(h, "a", { kind: "bank", custody: "own" });
      const res = await getAs(k, "ownerA", `${MGMT}/cash/coverage`).expect(200);
      const dto = apiSuccessSchema(CoverageDtoSchema).parse(res.body).data;
      expect(dto.currencies.map((x) => x.currency)).toEqual(["ARS", "USD"]);
      const ars = dto.currencies[0]!;
      expect(ars.liabilities.map((l) => l.code)).toEqual(["2.1", "2.3", "2.4", "2.7"]);
      // Solo cajas de terceros (la propia no figura) y la caja de la siembra comun mas la del contrato.
      expect(ars.cashAccounts.every((a) => a.custody === "third_party")).toBe(true);
      expect(ars.cashAccounts.map((a) => a.id)).toContain(c.cashId);
      expect(dto.currencies[1]).toMatchObject({
        currency: "USD",
        thirdPartyCash: 0,
        liabilitiesTotal: 0,
        covered: true,
        withdrawable: 0,
      });
      expect(dto.currencies[1]!.cashAccounts.map((a) => a.name)).toEqual(["Banco USD"]);
      // Sin pasivos ni cajas de terceros en una moneda, esa moneda no aparece.
      await h.migrator.query(
        `DELETE FROM "CashAccount" WHERE "currency" = 'USD' AND "tenantId" = $1`,
        [h.seed.a.id],
      );
      const without = apiSuccessSchema(CoverageDtoSchema).parse(
        (await getAs(k, "ownerA", `${MGMT}/cash/coverage`).expect(200)).body,
      ).data;
      expect(without.currencies.map((x) => x.currency)).toEqual(["ARS"]);
    });
  });

  // =====================================================================================================================
  describe("aislamiento entre tenants (SEC-01, SEC-29)", () => {
    it("las cajas y los traspasos de B responden el mismo 404 que uno inexistente, aun dentro del cuerpo, y B no cambia", async () => {
      const c = await co03Contract(h);
      await payCo03(k, c);
      const boxB = await seedCashAccount(h, "b", { kind: "bank", custody: "third_party" });
      const boxB2 = await seedCashAccount(h, "b", { kind: "bank", custody: "own" });
      const ownA = await ownBank();
      const beforeB = await snapshotTenant(h.migrator, h.seed.b.id);
      const footprint = await transferFootprint(h);

      for (const role of ["ownerA", "adminA"] as As[]) {
        const refs: [string, Record<string, unknown>, Record<string, unknown>][] = [
          ["destino de B", transferBody(c.cashId, boxB), transferBody(c.cashId, randomUUID())],
          ["origen de B", transferBody(boxB, c.cashId), transferBody(randomUUID(), c.cashId)],
          [
            "retiro hacia una caja propia de B",
            transferBody(c.cashId, boxB2, { kind: "own_funds_withdrawal", amount: 1 }),
            transferBody(c.cashId, randomUUID(), { kind: "own_funds_withdrawal", amount: 1 }),
          ],
        ];
        for (const [what, foreign, missing] of refs) {
          if (role === "adminA" && foreign.kind === "own_funds_withdrawal") continue;
          const a = await transfer(k, role, foreign);
          const b = await transfer(k, role, missing);
          expect(a.status, `${role} ${what}`).toBe(404);
          expect(shapeOf(a), `${role} ${what}`).toBe(shapeOf(b));
          expect(a.text).not.toContain(boxB);
        }
      }
      const foreignReverse = await reverseTransfer(k, "ownerA", h.seed.b.cashTransferId);
      const missingReverse = await reverseTransfer(k, "ownerA", randomUUID());
      expect(foreignReverse.status).toBe(404);
      expect(shapeOf(foreignReverse)).toBe(shapeOf(missingReverse));
      expect(await transferFootprint(h)).toEqual(footprint);

      // `tenantId` de B inyectado en el cuerpo: se ignora; el traspaso nace en A.
      const dto = parseTransfer(
        await transfer(k, "ownerA", {
          ...transferBody(c.cashId, ownA, {
            kind: "own_funds_withdrawal",
            amount: 805_000,
          }),
          tenantId: h.seed.b.id,
        }).expect(201),
      );
      const owner = await rows<{ tenantId: string }>(
        h,
        `SELECT "tenantId" FROM "CashTransfer" WHERE "id" = $1`,
        [dto.id],
      );
      expect(owner[0]!.tenantId).toBe(h.seed.a.id);

      // La clave de idempotencia de B no devuelve su traspaso: las claves son por tenant.
      const stolen = await transfer(
        k,
        "ownerA",
        transferBody(c.cashId, ownA, { kind: "own_funds_withdrawal", amount: 1_000 }),
        `seed-transfer-b-${h.seed.b.id}`,
      ).expect(201);
      expect(parseTransfer(stolen).id).not.toBe(h.seed.b.cashTransferId);

      // B ve su propia lista y su cobertura, sin nada de A.
      const listB = apiSuccessSchema(CashTransferListDtoSchema).parse(
        (await getAs(k, "ownerB", TRANSFERS).expect(200)).body,
      ).data;
      expect(listB.items.map((t) => t.id)).toEqual([h.seed.b.cashTransferId]);
      const covB = await coverageOf(k, "ARS", "ownerB");
      expect(covB.cashAccounts.map((a) => a.id)).not.toContain(c.cashId);
      const changedB = diffSnapshots(beforeB, await snapshotTenant(h.migrator, h.seed.b.id));
      expect(changedB).toEqual([]);
    });
  });
});
