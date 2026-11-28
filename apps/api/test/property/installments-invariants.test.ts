import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { runAdjustmentsPrepare } from "../../src/worker/jobs/adjustments-prepare.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { createPrng, type Prng } from "../../test-utils/prng.js";
import { enableManagement, seedActiveContract } from "../integration/installments-fixtures.js";

/**
 * PROPIEDADES DE CUOTAS Y AJUSTES (GM3-11, D47, D48) sobre Postgres real (rol `app`, RLS y disparadores reales), la API y los jobs reales,
 * con un reloj de prueba y semillas fijas. Por cada semilla se arma un tenant con varios contratos (1 a 3 propietarios con porcentajes
 * al azar, con y sin indice, con cargos fijos, descuentos y expensas variables) y se recorre una secuencia aleatoria de operaciones: pasan
 * los dias y corren `installments-generate` y `adjustments-prepare`, se completan, emiten y descartan borradores, se cargan indices que
 * faltaban y se aplican, omiten y revierten ajustes. Cada pocas operaciones y al final se verifica contra la base (como `migrator`):
 *
 *  - INV-06  con todas las cuotas emitidas y sin cobros, `1.4` del contrato = Σ de las cuotas emitidas = Σ de `2.2` de sus propietarios, y la
 *            parte de cada propietario es la del reparto acumulado por prefijos (propietarios ordenados por `personId`), al centavo;
 *  - INV-09  `LeaseContract.currentRentAmount` = `newAmount` del ULTIMO ajuste `applied` (o `baseRentAmount` si no hay ninguno);
 *  - y, de paso, que cada cuota emitida suma sus lineas, que cada asiento cuadra y que el tenant B no cambia.
 *
 * Reproducir una falla: el nombre de cada prueba lleva su semilla; el generador es deterministico y el reloj es falso.
 */
const MGMT = "/api/v1/management";
const SEEDS = [11, 2027, 31_337, 424_242, 7_777_777, 90_001];
const OPS_PER_SEED = 26;
const CHECK_EVERY = 4;
const START = "2026-01-02T15:00:00Z";
const DAY_MS = 86_400_000;

const stats: Record<string, number> = {};
const hit = (name: string): void => {
  stats[name] = (stats[name] ?? 0) + 1;
};

interface ContractInfo {
  id: string;
  ownerIds: string[];
  baseRent: number;
  indexed: boolean;
}

/** Niveles del IPC de una semilla: nivel(mes) crece entre 0,3 % y 4 % por mes (enteros, `valueE6`). */
function ipcSeries(prng: Prng): Map<string, number> {
  const levels = new Map<string, number>();
  let level = 100_000_000;
  let year = 2025;
  let month = 8;
  for (let i = 0; i < 40; i += 1) {
    levels.set(`${String(year)}-${String(month).padStart(2, "0")}-01`, level);
    level = Math.round(level * (1 + prng.int(30, 400) / 10_000));
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return levels;
}

/** Porcentajes de propietarios (en bp) que suman 10.000 exactos. */
function shares(prng: Prng): number[] {
  const owners = prng.int(1, 3);
  if (owners === 1) return [10_000];
  const cuts = Array.from({ length: owners - 1 }, () => prng.int(500, 9_500)).sort((a, b) => a - b);
  const result = [cuts[0]!];
  for (let i = 1; i < cuts.length; i += 1) result.push(cuts[i]! - cuts[i - 1]!);
  result.push(10_000 - cuts.at(-1)!);
  return result.every((share) => share > 0) ? result : [5_000, 5_000];
}

/**
 * Reparto de UNA cuota entre sus propietarios, como dice el diseno (modelo-datos §8.3.6): LINEA por linea, con el reparto acumulado
 * por prefijos (propietarios ordenados por `personId`: el i-esimo recibe floor(x*C_i/10000) - floor(x*C_(i-1)/10000)); un descuento se reparte en
 * valor absoluto y se resta. Es el oraculo de la prueba: se escribio a partir del documento, no del codigo.
 */
function splitInstallment(
  lines: readonly bigint[],
  owners: { personId: string; shareBp: number }[],
): Map<string, bigint> {
  const sorted = [...owners].sort((a, b) => (a.personId < b.personId ? -1 : 1));
  const result = new Map<string, bigint>(sorted.map((owner) => [owner.personId, 0n]));
  for (const line of lines) {
    const sign = line < 0n ? -1n : 1n;
    const amount = line < 0n ? -line : line;
    let prefix = 0n;
    let previous = 0n;
    for (const owner of sorted) {
      prefix += BigInt(owner.shareBp);
      const upTo = (amount * prefix) / 10_000n;
      result.set(owner.personId, result.get(owner.personId)! + sign * (upTo - previous));
      previous = upTo;
    }
  }
  return result;
}

describe("cuotas y ajustes · INV-06 e INV-09 sobre secuencias aleatorias (Postgres real, API y jobs reales)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let bBefore: Awaited<ReturnType<typeof snapshotTenant>>;

  beforeAll(async () => {
    h = await startAuthHarness();
    w = await prepareInventoryWorld(h);
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`DELETE FROM "IndexValue"`);
    await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
    // El contrato de B existe y NO debe cambiar: los jobs se corren acotados a A.
    await seedActiveContract(h, {
      tenant: "b",
      startDate: "2026-01-01",
      endDate: "2027-12-31",
      baseRent: 31_000_000,
      first: "2026-01-01",
      indexType: "ipc",
      adjustEveryMonths: 3,
    });
    bBefore = await snapshotTenant(h.migrator, h.seed.b.id);
  }, 300_000);

  afterAll(async () => {
    await h?.close();
  });

  const q = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> =>
    (await h.migrator.query(sql, params)).rows as T[];

  async function verify(contracts: ContractInfo[], label: string): Promise<void> {
    for (const contract of contracts) {
      const where = `${label} · contrato ${contract.id}`;
      const issued = await q<{ id: string; total: string; tx: string }>(
        `SELECT "id", "totalAmount"::text AS total, "issueTransactionId" AS tx FROM "Installment"
          WHERE "contractId" = $1 AND "issuedAt" IS NOT NULL ORDER BY "periodMonth"`,
        [contract.id],
      );
      const owners = (
        await q<{ personId: string; shareBp: number }>(
          `SELECT "personId", "shareBp" FROM "LeaseContractOwner" WHERE "contractId" = $1`,
          [contract.id],
        )
      ).map((row) => ({ personId: row.personId, shareBp: Number(row.shareBp) }));

      // INV-06: 1.4 del contrato = Σ cuotas emitidas = Σ 2.2 de los propietarios, y cada propietario recibe su parte exacta.
      const issuedTotal = issued.reduce((sum, row) => sum + BigInt(row.total), 0n);
      const receivable = await q<{ net: string }>(
        `SELECT COALESCE(sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END), 0)::text AS net
           FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" WHERE a."code" = '1.4' AND a."contractId" = $1`,
        [contract.id],
      );
      expect(BigInt(receivable[0]!.net), `${where}: 1.4 = Σ cuotas emitidas`).toBe(issuedTotal);
      const expectedShare = new Map<string, bigint>();
      for (const row of issued) {
        const amounts = (
          await q<{ amount: string }>(
            `SELECT "amount"::text AS amount FROM "InstallmentLine" WHERE "installmentId" = $1 ORDER BY "position"`,
            [row.id],
          )
        ).map((line) => BigInt(line.amount));
        for (const [personId, amount] of splitInstallment(amounts, owners)) {
          expectedShare.set(personId, (expectedShare.get(personId) ?? 0n) + amount);
        }
      }
      let sharesTotal = 0n;
      for (const owner of owners) {
        const rows = await q<{ net: string }>(
          `SELECT COALESCE(sum(CASE WHEN e."direction" = 'credit' THEN e."amount" ELSE -e."amount" END), 0)::text AS net
             FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" WHERE a."code" = '2.2' AND a."personId" = $1`,
          [owner.personId],
        );
        const net = BigInt(rows[0]!.net);
        sharesTotal += net;
        expect(net, `${where}: 2.2 del propietario ${owner.personId}`).toBe(
          expectedShare.get(owner.personId) ?? 0n,
        );
      }
      expect(sharesTotal, `${where}: 1.4 = Σ 2.2`).toBe(issuedTotal);
      // Cada cuota emitida suma sus lineas y su asiento tiene dos lados iguales.
      for (const row of issued) {
        const lines = await q<{ sum: string; withoutAmount: string }>(
          `SELECT COALESCE(sum("amount"), 0)::text AS sum, count(*) FILTER (WHERE "amount" IS NULL)::text AS "withoutAmount"
             FROM "InstallmentLine" WHERE "installmentId" = $1`,
          [row.id],
        );
        expect(lines[0]!.sum, `${where}: lineas de ${row.id}`).toBe(row.total);
        expect(lines[0]!.withoutAmount).toBe("0");
        const sides = await q<{ direction: string; sum: string }>(
          `SELECT "direction", sum("amount")::text AS sum FROM "LedgerEntry" WHERE "transactionId" = $1 GROUP BY "direction"`,
          [row.tx],
        );
        expect(
          sides.map((s) => s.sum),
          `${where}: asiento de ${row.id}`,
        ).toEqual([row.total, row.total]);
      }

      // INV-09: el alquiler vigente es el del ultimo ajuste aplicado (o el base).
      const last = await q<{ newAmount: string }>(
        `SELECT "newAmount"::text AS "newAmount" FROM "RentAdjustment"
          WHERE "contractId" = $1 AND "status" = 'applied' ORDER BY "effectivePeriod" DESC LIMIT 1`,
        [contract.id],
      );
      const current = await q<{ rent: string }>(
        `SELECT "currentRentAmount"::text AS rent FROM "LeaseContract" WHERE "id" = $1`,
        [contract.id],
      );
      expect(current[0]!.rent, `${where}: INV-09`).toBe(
        last[0]?.newAmount ?? String(contract.baseRent),
      );
    }
  }

  for (const seed of SEEDS) {
    it(`seed ${String(seed)} · INV-06 e INV-09 se sostienen tras ${String(OPS_PER_SEED)} operaciones aleatorias`, async () => {
      const prng = createPrng(seed);
      const levels = ipcSeries(prng);
      const loaded = new Set<string>();
      let now = Date.parse(START);
      h.clock.set(new Date(now).toISOString());

      // Contratos de la semilla (siembra con `migrator`; los jobs y la API hacen el resto).
      const contracts: ContractInfo[] = [];
      for (let index = 0; index < prng.int(2, 3); index += 1) {
        const indexed = prng.chance(0.65);
        const baseRent = prng.int(100_000, 90_000_000);
        const start = prng.pick(["2026-01-01", "2026-02-01", "2026-03-01"]);
        const templates: Parameters<typeof seedActiveContract>[1]["templates"] = [
          ...(prng.chance(0.5)
            ? [
                {
                  kind: "expenses" as const,
                  description: "Expensas fijas",
                  amount: prng.int(1_000, 4_000_000),
                  fromPeriod: start,
                },
              ]
            : []),
          ...(prng.chance(0.3)
            ? [
                {
                  kind: "discount" as const,
                  description: "Bonificacion",
                  amount: prng.int(1_000, Math.floor(baseRent / 2)),
                  fromPeriod: start,
                },
              ]
            : []),
          ...(prng.chance(0.4)
            ? [
                {
                  kind: "utilities" as const,
                  description: "Servicio variable",
                  amount: null,
                  fromPeriod: start,
                },
              ]
            : []),
        ];
        const seeded = await seedActiveContract(h, {
          tenant: "a",
          startDate: start,
          endDate: "2027-12-31",
          baseRent,
          first: start,
          dueDay: prng.int(1, 28),
          regime: "dnu70_2023",
          indexType: indexed ? "ipc" : "none",
          adjustEveryMonths: indexed ? prng.pick([3, 3, 6]) : null,
          shares: shares(prng),
          templates,
        });
        contracts.push({ id: seeded.id, ownerIds: seeded.ownerIds, baseRent, indexed });
      }

      const owner = () => w.as("ownerA");
      const loadIndexes = async (withhold = true): Promise<void> => {
        const today = new Date(now).toISOString().slice(0, 10);
        for (const [date, value] of levels) {
          if (date > today || loaded.has(date)) continue;
          // Algunos meses no llegan a tiempo (el ajuste espera `pending_index`); se completan mas tarde.
          if (withhold && prng.chance(0.4)) {
            hit("index_withheld");
            continue;
          }
          loaded.add(date);
          await h.migrator.query(
            `INSERT INTO "IndexValue" ("series","valueDate","valueE6","source") VALUES ('ipc',$1,$2,'provider') ON CONFLICT DO NOTHING`,
            [date, value],
          );
        }
      };
      const jobs = async (withhold = true): Promise<void> => {
        await loadIndexes(withhold);
        const generated = await generateInstallments({ sequelize: h.sequelize }, h.clock, {
          tenantIds: [h.seed.a.id],
        });
        expect(generated.contractErrors + generated.tenantErrors, "installments-generate").toBe(0);
        if (generated.issued > 0) hit("generated_issued");
        if (generated.blocked > 0) hit("generated_blocked");
        const prepared = await runAdjustmentsPrepare({ sequelize: h.sequelize }, h.clock, {
          tenantIds: [h.seed.a.id],
        });
        expect(prepared.contractErrors + prepared.tenantErrors, "adjustments-prepare").toBe(0);
        if (prepared.created > 0) hit("adjustment_created");
        const pending = await q<{ n: string }>(
          `SELECT count(*)::text AS n FROM "RentAdjustment" WHERE "contractId" = ANY($1::uuid[]) AND "status" = 'pending_index'`,
          [contracts.map((c) => c.id)],
        );
        if (pending[0]!.n !== "0") hit("adjustment_pending_index");
        if (prepared.promoted > 0) hit("adjustment_promoted");
      };

      const ids = contracts.map((c) => c.id);
      const pickRow = async <T extends object>(sql: string): Promise<T | undefined> => {
        const rows = await q<T>(sql, [ids]);
        return rows.length === 0 ? undefined : prng.pick(rows);
      };

      for (let step = 1; step <= OPS_PER_SEED; step += 1) {
        const op = prng.weighted({
          advance: 5,
          complete_draft: 4,
          void_draft: 1,
          apply: 4,
          skip: 1,
          revert: 2,
        });
        if (op === "advance") {
          now += prng.int(3, 45) * DAY_MS;
          h.clock.set(new Date(now).toISOString());
          await jobs();
        } else if (op === "complete_draft") {
          const draft = await pickRow<{ id: string }>(
            `SELECT "id" FROM "Installment" WHERE "contractId" = ANY($1::uuid[]) AND "status" = 'draft'`,
          );
          if (!draft) continue;
          const lines = await q<{
            kind: string;
            description: string;
            amount: string | null;
            templateId: string | null;
          }>(
            `SELECT "kind","description","amount"::text AS amount,"templateId" FROM "InstallmentLine"
              WHERE "installmentId" = $1 ORDER BY "position"`,
            [draft.id],
          );
          const body = {
            lines: lines.map((line) => ({
              kind: line.kind,
              description: line.description,
              amount: line.amount === null ? prng.int(1, 3_000_000) : Number(line.amount),
              templateId: line.templateId,
            })),
          };
          const put = await request(h.app)
            .put(`${MGMT}/installments/${draft.id}/lines`)
            .set(owner())
            .send(body);
          expect([200, 409, 422], `PUT lines: ${put.text}`).toContain(put.status);
          if (put.status !== 200) continue;
          hit("draft_completed");
          const issue = await request(h.app)
            .post(`${MGMT}/installments/${draft.id}/issue`)
            .set(owner());
          expect([200, 409, 422], `POST issue: ${issue.text}`).toContain(issue.status);
          if (issue.status === 200) hit("draft_issued");
        } else if (op === "void_draft") {
          const draft = await pickRow<{ id: string }>(
            `SELECT "id" FROM "Installment" WHERE "contractId" = ANY($1::uuid[]) AND "status" = 'draft'`,
          );
          if (!draft) continue;
          const res = await request(h.app)
            .post(`${MGMT}/installments/${draft.id}/void`)
            .set(owner())
            .send({ reasonCode: "other" });
          expect([200, 409], `POST void: ${res.text}`).toContain(res.status);
          if (res.status === 200) hit("draft_voided");
        } else if (op === "apply" || op === "skip") {
          const adjustment = await pickRow<{
            id: string;
            startIndexE6: string;
            endIndexE6: string;
          }>(
            `SELECT "id", "startIndexE6"::text AS "startIndexE6", "endIndexE6"::text AS "endIndexE6" FROM "RentAdjustment"
              WHERE "contractId" = ANY($1::uuid[]) AND "status" = 'proposed'`,
          );
          if (!adjustment) {
            hit("no_proposed_adjustment");
            continue;
          }
          const res =
            op === "apply"
              ? await request(h.app)
                  .post(`${MGMT}/adjustments/${adjustment.id}/apply`)
                  .set(owner())
                  .send({
                    expectedStartIndexE6: Number(adjustment.startIndexE6),
                    expectedEndIndexE6: Number(adjustment.endIndexE6),
                    acknowledgeDecrease: true,
                  })
              : await request(h.app)
                  .post(`${MGMT}/adjustments/${adjustment.id}/skip`)
                  .set(owner())
                  .send({ reason: "other" });
          // 409: hay un ajuste anterior sin resolver o la cuota del periodo ya salio; ambos son rechazos validos del diseno.
          expect([200, 409], `${op}: ${res.text}`).toContain(res.status);
          if (res.status === 200) hit(op === "apply" ? "adjustment_applied" : "adjustment_skipped");
          else hit(`${op}_rejected`);
          if (op === "apply" && res.status === 200 && prng.chance(0.4)) {
            // Un arrepentimiento: la cuota del periodo todavia no salio, asi que se puede revertir.
            const undo = await request(h.app)
              .post(`${MGMT}/adjustments/${adjustment.id}/revert`)
              .set(owner())
              .send({});
            expect([200, 409], `revert inmediato: ${undo.text}`).toContain(undo.status);
            hit(undo.status === 200 ? "adjustment_reverted" : "revert_rejected");
          }
        } else {
          const adjustment = await pickRow<{ id: string }>(
            `SELECT "id" FROM "RentAdjustment" WHERE "contractId" = ANY($1::uuid[]) AND "status" = 'applied'`,
          );
          if (!adjustment) continue;
          const res = await request(h.app)
            .post(`${MGMT}/adjustments/${adjustment.id}/revert`)
            .set(owner())
            .send({});
          expect([200, 409], `revert: ${res.text}`).toContain(res.status);
          hit(res.status === 200 ? "adjustment_reverted" : "revert_rejected");
        }
        if (step % CHECK_EVERY === 0)
          await verify(contracts, `seed ${String(seed)} paso ${String(step)} (${op})`);
      }
      await verify(contracts, `seed ${String(seed)} final`);
      // Cierre: llegan los indices que faltaban y pasa un dia; los ajustes que esperaban pasan a `proposed` (FUN-18) y todo sigue cuadrando.
      now += DAY_MS;
      h.clock.set(new Date(now).toISOString());
      await jobs(false);
      await verify(contracts, `seed ${String(seed)} tras cargar los indices que faltaban`);
    }, 300_000);
  }

  it("el generador no es vacuo: se ejercitaron las ramas que importan (cuotas emitidas, borradores completados, ajustes aplicados y revertidos)", () => {
    for (const branch of [
      "generated_issued",
      "adjustment_created",
      "adjustment_promoted",
      "adjustment_applied",
      "adjustment_reverted",
      "draft_completed",
      "draft_issued",
    ]) {
      expect(stats[branch] ?? 0, `${branch} (${JSON.stringify(stats)})`).toBeGreaterThan(0);
    }
  });

  it("el tenant B no cambio en ninguna corrida", async () => {
    expect(diffSnapshots(bBefore, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
  });
});
