import { randomUUID } from "node:crypto";
import { ContractDebtDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { createPrng, type Prng } from "../../test-utils/prng.js";
import { enableManagement, seedActiveContract } from "../integration/installments-fixtures.js";
import {
  seedCashAccount,
  setContractTerms,
} from "../integration/management-collections-fixtures.js";
import { dumpBook } from "./payments-dump.js";
import { checkBook, type TrackedContract } from "./payments-invariants-kit.js";

/**
 * CONCURRENCIA E IDEMPOTENCIA DE COBROS EN PARALELO (GM4-10, D47, L17-03, L17-04, L17-21, L22-03, L22-09) sobre Postgres real, con la API
 * real y pedidos que llegan AL MISMO TIEMPO (un pool holgado de conexiones: cada pedido es una transaccion). Completa lo que ya cubren las
 * pruebas de integracion (dos cobros simultaneos, cinco con la misma clave) con MUCHOS pedidos por ronda y mezclas de operaciones, y
 * despues de cada ronda comprueba contra la base los invariantes de `payments-invariants-kit.ts` (INV-05, INV-10, INV-11, INV-13,
 * cobertura, recibos sin saltos). Reglas:
 *
 *  - N cobros con la misma clave y el mismo cuerpo: UN cobro (un 201 y N-1 200), un asiento y un recibo;
 *  - la misma clave con N cuerpos distintos: gana uno, los otros son 409 `IDEMPOTENCY_CONFLICT`;
 *  - N cobros distintos sobre la deuda de un contrato: ningun 5xx, lo cobrado nunca supera lo adeudado (sin sobrepago) y los que no
 *    entran son 422 `PAYMENT_EXCEEDS_DEBT` o 409 `NOTHING_TO_ALLOCATE`;
 *  - cobros, reversas y anulaciones de cuota al mismo tiempo: ningun 5xx ni interbloqueo y el libro queda coherente.
 *
 * Reproducir una falla: el nombre de cada prueba lleva su semilla (generador y reloj deterministicos).
 */
const MGMT = "/api/v1/management";
const SEEDS = [11, 2027, 424_242, 90_001];
const PARALLEL = 10;

describe("cobranzas · concurrencia e idempotencia en paralelo (Postgres real)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let bBefore: Awaited<ReturnType<typeof snapshotTenant>>;

  beforeAll(async () => {
    // Pool holgado: cada pedido concurrente usa su propia conexion.
    h = await startAuthHarness({ poolMax: 24 });
    w = await prepareInventoryWorld(h);
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
    await seedActiveContract(h, {
      tenant: "b",
      startDate: "2026-01-01",
      endDate: "2027-12-31",
      baseRent: 31_000_000,
      first: "2026-01-01",
    });
    bBefore = await snapshotTenant(h.migrator, h.seed.b.id);
  }, 300_000);
  afterAll(async () => {
    await h?.close();
  });

  const q = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> =>
    (await h.migrator.query(sql, params)).rows as T[];
  const owner = () => w.as("ownerA");
  const post = (body: object, key: string) =>
    request(h.app).post(`${MGMT}/payments`).set(owner()).set("Idempotency-Key", key).send(body);
  const count = async (table: string, where: string, params: unknown[]): Promise<number> =>
    Number(
      (
        await q<{ n: string }>(`SELECT count(*)::text AS n FROM "${table}" WHERE ${where}`, params)
      )[0]!.n,
    );

  interface Round {
    contract: TrackedContract;
    cashId: string;
    today: string;
    baseline: { fees: bigint; agency: bigint };
    debtTotal: number;
    prng: Prng;
  }

  const balance = async (code: string): Promise<bigint> =>
    BigInt(
      (
        await q<{ b: string }>(
          `SELECT COALESCE(sum(b."balance"),0)::text AS b FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
            WHERE b."tenantId" = $1 AND a."code" = $2 AND b."currency" = 'ARS'`,
          [h.seed.a.id, code],
        )
      )[0]!.b,
    );

  /** Un contrato nuevo (1 a 3 propietarios, descuento, punitorios) con sus cuotas emitidas, una caja propia y la deuda al dia. */
  async function newRound(seed: number, salt: number): Promise<Round> {
    const prng = createPrng(seed * 31 + salt);
    h.clock.set("2026-06-12T15:00:00Z");
    const owners = prng.int(1, 3);
    const cuts = Array.from({ length: owners - 1 }, () => prng.int(500, 9_500)).sort(
      (a, b) => a - b,
    );
    const shares: number[] = [];
    let previous = 0;
    for (const cut of cuts) {
      shares.push(cut - previous);
      previous = cut;
    }
    shares.push(10_000 - previous);
    const baseRent = prng.int(2_000_000, 60_000_000);
    const seeded = await seedActiveContract(h, {
      tenant: "a",
      startDate: "2026-04-01",
      endDate: "2027-03-31",
      baseRent,
      first: "2026-04-01",
      dueDay: prng.int(1, 9),
      shares: shares.every((s) => s > 0) ? shares : [10_000],
      templates: [
        {
          kind: "expenses",
          description: "Expensas",
          amount: prng.int(1_000, 1_000_000),
          fromPeriod: "2026-04-01",
        },
        {
          kind: "discount",
          description: "Bonificacion",
          amount: prng.int(1_000, 900_000),
          fromPeriod: "2026-04-01",
        },
      ],
    });
    const terms = {
      lateFeeDailyBp: prng.pick([0, 10, 25]),
      lateFeeDestination: prng.pick(["agency", "owner"] as const),
      adminFeeBp: prng.pick([300, 600, 999]),
      adminFeeBase: prng.pick(["rent", "owner_collected"] as const),
    };
    await setContractTerms(h, seeded.id, terms);
    const out = await generateInstallments({ sequelize: h.sequelize }, h.clock, {
      tenantIds: [h.seed.a.id],
    });
    expect(out.contractErrors + out.tenantErrors).toBe(0);
    const cashId = await seedCashAccount(h, "a", { name: `Banco ${randomUUID().slice(0, 6)}` });
    const debt = ContractDebtDtoSchema.parse(
      (await request(h.app).get(`${MGMT}/contracts/${seeded.id}/debt?asOf=2026-06-12`).set(owner()))
        .body.data,
    );
    expect(debt.totalDue).toBeGreaterThan(0);
    return {
      contract: {
        id: seeded.id,
        ownerIds: seeded.ownerIds,
        adminFeeBp: terms.adminFeeBp,
        adminFeeBase: terms.adminFeeBase,
        lateFeeDestination: terms.lateFeeDestination,
      },
      cashId,
      today: "2026-06-12",
      baseline: { fees: await balance("2.7"), agency: await balance("4.4") },
      debtTotal: debt.totalDue,
      prng,
    };
  }

  const bodyOf = (r: Round, amount: number): object => ({
    contractId: r.contract.id,
    cashAccountId: r.cashId,
    method: "bank_transfer",
    amount,
    receivedOn: r.today,
  });

  /** Los invariantes de cobranzas tras una ronda (O-43 se verifica en `payments-o43-minimal` y en las propiedades, no aca). */
  async function verify(r: Round, label: string): Promise<void> {
    try {
      await checkBook(h, {
        tenantId: h.seed.a.id,
        contracts: [r.contract],
        cashAccountId: r.cashId,
        baseline: r.baseline,
        looseFees: new Set([r.contract.id]),
        label,
        closing: "collect",
      });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      throw new Error(`${text}\nLibro:\n${await dumpBook(h, [r.contract.id])}`, { cause: error });
    }
  }

  for (const seed of SEEDS) {
    it(`seed ${String(seed)} · ${String(PARALLEL)} cobros con la misma clave y el mismo cuerpo: un solo cobro, un solo asiento y un solo recibo`, async () => {
      const r = await newRound(seed, 1);
      const key = `par-${randomUUID()}`;
      const body = bodyOf(r, Math.max(1, Math.floor(r.debtTotal / 3)));
      const before = {
        tx: await count("LedgerTransaction", `"tenantId" = $1`, [h.seed.a.id]),
        receipts: await count("Receipt", `"tenantId" = $1`, [h.seed.a.id]),
      };
      const results = await Promise.all(Array.from({ length: PARALLEL }, () => post(body, key)));
      expect(results.map((x) => x.status).sort(), results.map((x) => x.text).join("\n")).toEqual([
        ...Array<number>(PARALLEL - 1).fill(200),
        201,
      ]);
      expect(new Set(results.map((x) => x.body.data.id as string)).size).toBe(1);
      expect(await count("LeasePayment", `"contractId" = $1`, [r.contract.id])).toBe(1);
      expect(await count("LedgerTransaction", `"tenantId" = $1`, [h.seed.a.id])).toBe(
        before.tx + 1,
      );
      expect(await count("Receipt", `"tenantId" = $1`, [h.seed.a.id])).toBe(before.receipts + 1);
      expect(
        await count("PaymentAllocation", `"paymentId" = $1`, [results[0]!.body.data.id]),
      ).toBeGreaterThan(0);
      await verify(r, `seed ${String(seed)} misma clave`);
    }, 120_000);

    it(`seed ${String(seed)} · la misma clave con ${String(PARALLEL)} cuerpos distintos: gana uno y los demas son 409 IDEMPOTENCY_CONFLICT`, async () => {
      const r = await newRound(seed, 2);
      const key = `par-${randomUUID()}`;
      const results = await Promise.all(
        Array.from({ length: PARALLEL }, (_, index) => post(bodyOf(r, 1_000 + index), key)),
      );
      expect(results.filter((x) => x.status === 201)).toHaveLength(1);
      for (const loser of results.filter((x) => x.status !== 201)) {
        expect(loser.status, loser.text).toBe(409);
        expect(loser.body.code).toBe("IDEMPOTENCY_CONFLICT");
      }
      expect(await count("LeasePayment", `"idempotencyKey" = $1`, [key])).toBe(1);
      await verify(r, `seed ${String(seed)} misma clave, cuerpos distintos`);
    }, 120_000);

    it(`seed ${String(seed)} · ${String(PARALLEL)} cobros distintos sobre la misma deuda: sin 5xx, sin sobrepago y los que no entran se rechazan limpio`, async () => {
      const r = await newRound(seed, 3);
      // Cada cobro es de entre 1/3 y 1/2 de la deuda: no entran todos.
      const amounts = Array.from({ length: PARALLEL }, () =>
        r.prng.int(
          Math.max(1, Math.floor(r.debtTotal / 3)),
          Math.max(2, Math.floor(r.debtTotal / 2)),
        ),
      );
      const results = await Promise.all(
        amounts.map((amount) => post(bodyOf(r, amount), `par-${randomUUID()}`)),
      );
      for (const res of results) {
        expect(res.status, res.text).toBeLessThan(500);
        expect([201, 409, 422], res.text).toContain(res.status);
        if (res.status !== 201)
          expect(["PAYMENT_EXCEEDS_DEBT", "NOTHING_TO_ALLOCATE"]).toContain(res.body.code);
      }
      const accepted = results.filter((x) => x.status === 201);
      expect(accepted.length, "al menos uno entra").toBeGreaterThan(0);
      expect(accepted.length, "no entran todos: la deuda no alcanza").toBeLessThan(PARALLEL);
      const paid = amounts.reduce(
        (sum, amount, index) => (results[index]!.status === 201 ? sum + amount : sum),
        0,
      );
      // Sin sobrepago: lo cobrado (capital + punitorios, con la mora al dia del cobro) nunca supera lo que se debia a esa fecha.
      expect(paid, "lo cobrado no supera la deuda del dia").toBeLessThanOrEqual(r.debtTotal);
      const [sums] = await q<{ capital: string; total: string }>(
        `SELECT COALESCE(sum("principalAmount"),0)::text AS capital, COALESCE(sum("amount"),0)::text AS total
           FROM "LeasePayment" WHERE "contractId" = $1 AND "status" = 'posted'`,
        [r.contract.id],
      );
      expect(Number(sums!.total)).toBe(paid);
      expect(await count("LeasePayment", `"contractId" = $1`, [r.contract.id])).toBe(
        accepted.length,
      );
      await verify(r, `seed ${String(seed)} cobros distintos`);
    }, 120_000);

    it(`seed ${String(seed)} · cobros, reversas y anulaciones de cuota a la vez: sin 5xx ni interbloqueo y el libro queda coherente`, async () => {
      const r = await newRound(seed, 4);
      // Tres cobros previos para tener a quien revertir.
      const first: string[] = [];
      for (const part of [4, 5, 6]) {
        const res = await post(
          bodyOf(r, Math.max(1, Math.floor(r.debtTotal / (part * 3)))),
          `par-${randomUUID()}`,
        );
        expect(res.status, res.text).toBe(201);
        first.push(res.body.data.id as string);
      }
      const voidable = await q<{ id: string }>(
        `SELECT i."id" FROM "Installment" i WHERE i."contractId" = $1 AND i."status" = 'issued' AND i."issuedAt" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "PaymentAllocation" a WHERE a."installmentId" = i."id")
          ORDER BY i."periodMonth" DESC LIMIT 2`,
        [r.contract.id],
      );
      const calls: Promise<request.Response>[] = [
        ...first
          .slice(0, 2)
          .map((id) =>
            request(h.app)
              .post(`${MGMT}/payments/${id}/reverse`)
              .set(owner())
              .send({ reasonCode: "wrong_amount" }),
          ),
        // Una reversa repetida (mismo motivo) al mismo tiempo que la primera: idempotente.
        request(h.app)
          .post(`${MGMT}/payments/${first[0]}/reverse`)
          .set(owner())
          .send({ reasonCode: "wrong_amount" }),
        ...voidable.map((row) =>
          request(h.app)
            .post(`${MGMT}/installments/${row.id}/void`)
            .set(owner())
            .send({ reasonCode: "entered_in_error" }),
        ),
        ...Array.from({ length: 4 }, () =>
          post(bodyOf(r, Math.max(1, Math.floor(r.debtTotal / 8))), `par-${randomUUID()}`),
        ),
      ];
      const results = await Promise.all(calls);
      for (const res of results) {
        expect(res.status, res.text).toBeLessThan(500);
        expect([200, 201, 409, 422], res.text).toContain(res.status);
      }
      // Las dos reversas del mismo cobro con el mismo motivo: ninguna falla, y hay UN solo asiento de reversa.
      expect(results[0]!.status, results[0]!.text).toBe(200);
      expect(results[2]!.status, results[2]!.text).toBe(200);
      expect(
        await count("LedgerTransaction", `"tenantId" = $1 AND "idempotencyKey" = $2`, [
          h.seed.a.id,
          `lease_payment:${first[0]}:reversal`,
        ]),
      ).toBe(1);
      await verify(r, `seed ${String(seed)} mezcla`);
    }, 120_000);
  }

  it("el tenant B no cambio en ninguna ronda", async () => {
    expect(diffSnapshots(bBefore, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
  });
});
