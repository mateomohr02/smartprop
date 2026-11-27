import { randomUUID } from "node:crypto";
import { BASIS_POINTS_TOTAL, splitByShares, type ShareInput } from "@smartprop/shared";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { initModels } from "../../src/db/models/index.js";
import { createLedgerRepository } from "../../src/db/repositories/management/ledger.repository.js";
import { createLedgerService, type LedgerService } from "../../src/modules/ledger/index.js";
import { FakeClock } from "../../src/shared/clock/index.js";
import { withTenantContext } from "../../src/shared/tenancy/index.js";
import { connectSequelize } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";
import { seedDraftContract, seedPerson } from "../../test-utils/management-fixtures.js";
import { createPrng, prngUuid, type Prng } from "../../test-utils/prng.js";

/**
 * INV-08 (la suma de `shareBp` por inmueble y por contrato es 10000) y su uso en el libro (GM1-05).
 *
 * Alcance honesto del hito GM1: `PropertyOwner` y `LeaseContractOwner` (con su trigger diferido de suma 10000) nacen en la
 * migracion 064 (GM2); hoy no existe una tabla donde verificar INV-08 en la base. Lo que SI existe y se prueba aca:
 *  1. el contrato puro del reparto (`splitByShares`, `packages/shared`): para cualquier reparto valido (suma 10000 bp), las partes
 *     suman EXACTO el monto, sin centavos sueltos y sin depender del orden de entrada; y toda suma distinta de 10000 se rechaza;
 *  2. el reparto de un cargo entre propietarios acreditado al libro (debito `1.4`, creditos `2.2` por propietario): el asiento
 *     balancea y el saldo de `2.2` suma el monto de la cuota (INV-01, INV-04 y la base de INV-06).
 * La prueba en la base de INV-08 queda para GM2 (ver el reporte).
 */

const SEEDS = Array.from({ length: 30 }, (_, index) => 90_000 + index * 15_485_863);
const PURE_ITERATIONS = 2_000;

/** `parts` porcentajes enteros >= 1 que suman exactamente 10.000. */
function randomShares(prng: Prng, parts: number): number[] {
  const cuts = new Set<number>();
  while (cuts.size < parts - 1) cuts.add(prng.int(1, BASIS_POINTS_TOTAL - 1));
  const sorted = [...cuts].sort((a, b) => a - b);
  const out: number[] = [];
  let prev = 0;
  for (const cut of sorted) {
    out.push(cut - prev);
    prev = cut;
  }
  out.push(BASIS_POINTS_TOTAL - prev);
  return out;
}

function randomAmount(prng: Prng): bigint {
  const roll = prng.next();
  if (roll < 0.5) return BigInt(prng.int(0, 100_000));
  if (roll < 0.9) return BigInt(prng.int(0, 2_000_000_000));
  return BigInt(prng.int(0, 2_000_000_000)) * 4_000_000n;
}

describe("INV-08 · reparto por shareBp (contrato puro, packages/shared)", () => {
  it(`${String(PURE_ITERATIONS)} repartos aleatorios: las partes suman EXACTO el monto, sin importar el orden`, () => {
    const prng = createPrng(8);
    for (let i = 0; i < PURE_ITERATIONS; i += 1) {
      const parts = prng.int(1, 8);
      const bps = randomShares(prng, parts);
      expect(bps.reduce((s, v) => s + v, 0)).toBe(BASIS_POINTS_TOTAL);
      const owners: ShareInput[] = bps.map((shareBp) => ({ id: prngUuid(prng), shareBp }));
      const amount = randomAmount(prng);
      const split = splitByShares(amount, owners);
      const message = `iteracion ${String(i)}, monto ${amount.toString()}, bp ${bps.join(",")}`;
      expect(
        split.reduce((s, p) => s + p.amount, 0n),
        message,
      ).toBe(amount);
      expect(
        split.every((p) => p.amount >= 0n),
        message,
      ).toBe(true);
      // Determinista: otro orden de entrada, mismo resultado.
      expect(splitByShares(amount, prng.shuffle(owners)), message).toEqual(split);
      // Cada propietario recibe el piso o el piso+1 de su parte exacta (el resto se reparte sin acumular error): |parte - exacto| < 1.
      for (const share of owners) {
        const part = split.find((p) => p.id === share.id)!.amount;
        const exact = (amount * BigInt(share.shareBp)) / BigInt(BASIS_POINTS_TOTAL);
        expect(part >= exact - 1n && part <= exact + 1n, `${message}: parte de ${share.id}`).toBe(
          true,
        );
      }
    }
  });

  it("toda suma distinta de 10000, un porcentaje fuera de 1..10000 o un id repetido se rechaza", () => {
    const prng = createPrng(9);
    for (let i = 0; i < 500; i += 1) {
      const parts = prng.int(1, 6);
      const bps = randomShares(prng, parts);
      const owners = bps.map((shareBp) => ({ id: prngUuid(prng), shareBp }));
      // Suma 10000 +- delta (delta != 0): rechazada.
      const delta = prng.pick([-3, -1, 1, 2, 500]);
      const tampered = owners.map((o, index) =>
        index === 0 ? { ...o, shareBp: o.shareBp + delta } : o,
      );
      if (tampered[0]!.shareBp >= 1 && tampered[0]!.shareBp <= BASIS_POINTS_TOTAL) {
        expect(
          () => splitByShares(1_000n, tampered),
          `bp ${bps.join(",")} delta ${String(delta)}`,
        ).toThrow(RangeError);
      }
      // Un porcentaje en cero o fuera de rango.
      expect(() =>
        splitByShares(1_000n, [
          { id: "a", shareBp: 0 },
          { id: "b", shareBp: BASIS_POINTS_TOTAL },
        ]),
      ).toThrow(RangeError);
      expect(() => splitByShares(1_000n, [{ id: "a", shareBp: 10_001 }])).toThrow(RangeError);
      expect(() =>
        splitByShares(1_000n, [
          { id: "a", shareBp: 1.5 },
          { id: "b", shareBp: 9_998.5 },
        ]),
      ).toThrow(RangeError);
      // Id repetido.
      expect(() =>
        splitByShares(1_000n, [
          { id: "a", shareBp: 5_000 },
          { id: "a", shareBp: 5_000 },
        ]),
      ).toThrow(RangeError);
    }
    expect(() => splitByShares(1_000n, [])).toThrow(RangeError);
    expect(() => splitByShares(-1n, [{ id: "a", shareBp: BASIS_POINTS_TOTAL }])).toThrow(
      RangeError,
    );
  });
});

describe("INV-08 en el libro · el cargo repartido entre propietarios balancea y acredita lo que debe (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let sequelize: Sequelize;
  let ledger: LedgerService;

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    sequelize = connectSequelize(pg.appUri, { poolMax: 6 });
    initModels(sequelize);
    ledger = createLedgerService({
      repository: createLedgerRepository(sequelize),
      clock: new FakeClock("2026-11-27T12:00:00Z"),
    });
  }, 240_000);

  afterAll(async () => {
    await sequelize?.close();
    await migrator?.end();
    await pg?.stop();
  });

  for (const seed of SEEDS) {
    it(`seed ${String(seed)} · cuota repartida entre 1 y 6 propietarios, en una o dos monedas`, async () => {
      const prng = createPrng(seed);
      const tenantId = (
        await migrator.query<{ id: string }>(
          `INSERT INTO "Tenant" ("slug","timezone") VALUES ($1,'America/Argentina/Cordoba') RETURNING "id"`,
          [`shares-${randomUUID().slice(0, 12)}`],
        )
      ).rows[0]!.id;
      const currencies = prng.chance(0.4)
        ? (["ARS", "USD"] as const)
        : ([prng.pick(["ARS", "USD"] as const)] as const);
      // Desde la 064 las cuentas de contrato y de persona llevan FK compuesta: se siembran con los ids de la semilla (reproducible).
      const contractId = await seedDraftContract(migrator, tenantId, prngUuid(prng));
      const owners = await Promise.all(
        Array.from({ length: prng.int(1, 6) }, () => prngUuid(prng)).map((id) =>
          seedPerson(migrator, tenantId, ["owner"], id),
        ),
      );
      const bps = randomShares(prng, owners.length);
      const shares: ShareInput[] = owners.map((id, index) => ({ id, shareBp: bps[index]! }));
      const expectedByOwner = new Map<string, bigint>();
      let totalPosted = 0n;

      // Varias cuotas sucesivas con los mismos propietarios: los saldos acumulan, sin centavos sueltos.
      const installments = prng.int(1, 5);
      for (let n = 0; n < installments; n += 1) {
        for (const currency of currencies) {
          const amount = BigInt(prng.int(1, 5_000_000));
          const parts = splitByShares(amount, shares).filter((p) => p.amount > 0n);
          await withTenantContext(sequelize, tenantId, async (ctx) => {
            const receivable = (
              await ledger.ensureAccount(ctx, { code: "1.4", currency, contractId })
            ).accountId;
            const entries = [
              { accountId: receivable, direction: "debit" as const, amount, currency },
              ...(await Promise.all(
                parts.map(async (part) => ({
                  accountId: (
                    await ledger.ensureAccount(ctx, { code: "2.2", currency, personId: part.id })
                  ).accountId,
                  direction: "credit" as const,
                  amount: part.amount,
                  currency,
                })),
              )),
            ];
            await ledger.postTransaction(ctx, {
              kind: "installment_issue",
              occurredOn: "2026-11-27",
              source: { type: "installment", id: randomUUID() },
              idempotencyKey: `shares:${String(seed)}:${String(n)}:${currency}`,
              entries: prng.shuffle(entries),
              createdBy: null,
            });
          });
          for (const part of parts) {
            const key = `${currency}|${part.id}`;
            expectedByOwner.set(key, (expectedByOwner.get(key) ?? 0n) + part.amount);
          }
          totalPosted += amount;
        }
      }

      const rows = (
        await migrator.query<{
          code: string;
          currency: string;
          personId: string | null;
          balance: string;
        }>(
          `SELECT a."code", a."currency", a."personId", b."balance"::text AS balance
             FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId" AND a."tenantId" = b."tenantId"
            WHERE b."tenantId" = $1`,
          [tenantId],
        )
      ).rows;
      // 2.2 de cada propietario = Σ de sus partes; 1.4 del contrato = Σ de las cuotas; los totales coinciden por moneda.
      for (const row of rows.filter((r) => r.code === "2.2")) {
        expect(BigInt(row.balance), `seed ${String(seed)}: 2.2 de ${row.personId ?? "?"}`).toBe(
          expectedByOwner.get(`${row.currency}|${row.personId}`),
        );
      }
      for (const currency of currencies) {
        const owed = rows
          .filter((r) => r.code === "1.4" && r.currency === currency)
          .reduce((s, r) => s + BigInt(r.balance), 0n);
        const credited = rows
          .filter((r) => r.code === "2.2" && r.currency === currency)
          .reduce((s, r) => s + BigInt(r.balance), 0n);
        expect(credited, `seed ${String(seed)}: Σ 2.2 = 1.4 en ${currency}`).toBe(owed);
      }
      expect(rows.filter((r) => r.code === "1.4").reduce((s, r) => s + BigInt(r.balance), 0n)).toBe(
        totalPosted,
      );
    }, 120_000);
  }
});
