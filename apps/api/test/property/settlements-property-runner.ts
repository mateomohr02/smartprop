import { randomUUID } from "node:crypto";
import {
  ContractDebtDtoSchema,
  CoverageDtoSchema,
  ExpenseDtoSchema,
  LeasePaymentDtoSchema,
  OwnerPendingDtoSchema,
  SettlementDetailDtoSchema,
  CashTransferDtoSchema,
  type CoverageCurrencyDto,
} from "@smartprop/shared";
import type { Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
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
import { fundCash, seedSupplier } from "../integration/management-expenses-fixtures.js";
import {
  checkSettlementsBook,
  coverageFromLedger,
  runnerOf,
} from "./settlements-invariants-kit.js";

/**
 * PROPIEDADES DE LIQUIDACIONES, GASTOS, TRASPASOS Y COBERTURA (GM5-11, D47, D48) sobre Postgres real (rol `app`, RLS y disparadores
 * reales), la API y los jobs reales, con un reloj de prueba y semillas fijas. Por cada semilla se arma un tenant con 1 a 3 contratos
 * (1 a 3 propietarios con porcentajes al azar), dos cajas de terceros y una propia, y se recorre una secuencia aleatoria de operaciones
 * de la API: pasan los dias, se cobra, se revierten cobros (owner y admin), se registran, pagan y anulan gastos (a cargo del
 * propietario, del inquilino y de la inmobiliaria, con y sin pago en el acto), se arman borradores de liquidacion, se excluyen items, se
 * emiten, se pagan (con y sin caja), se anulan y se revierte su pago, y se hacen traspasos, retiros de fondos propios y reversas de
 * traspasos, con montos que rondan los limites. Despues de cada tres operaciones y al final se verifica contra la base (como `migrator`),
 * con un calculo hecho a partir del documento y no con las funciones del codigo:
 *
 *  - INV-12  cada parte de cobro o de gasto esta en a lo sumo una liquidacion no anulada y las marcas coinciden con las lineas;
 *  - INV-07  la cobertura de terceros que informa la API sale del libro; ninguna operacion del admin (salvo reconocer un gasto, O-66) ni un retiro la deja negativa; con un
 *            deficit previo no se retira ni se paga un gasto desde terceros (O-49, O-61, O-64); pagar una liquidacion no la cambia;
 *  - libro balanceado en cada asiento y moneda;
 *  - lo liquidado a cada propietario + lo pendiente = lo acreditado, y `2.1` = acreditado - lo pagado (liquidaciones pagadas con caja);
 *  - los totales de cada liquidacion salen de sus lineas, el arrastre pasa una sola vez y la numeracion no tiene saltos;
 *  - un rechazo (409, 422, 403) no escribe nada en el libro.
 *
 * COBERTURA GARANTIZADA POR SEMILLA. Las ramas de pago de una liquidacion (pago con caja, cierre sin caja, reintento tardio de un pago
 * vigente y de uno revertido) dependen de que la corrida al azar llegue a ellas; en una corrida normal se ven 2 o 3 veces en las 8
 * semillas y una corrida sin ellas hacia fallar la prueba «el generador no es vacuo» «por azar». Por eso, al terminar las operaciones
 * al azar, CADA semilla recorre un escenario determinista sobre un contrato propio (`guaranteedScenario`): cobra, emite, paga con caja,
 * revierte y repaga, anota una clave nueva sobre el pago vigente (O-67), carga gastos y cierra sin caja una liquidacion en negativo.
 * Los estados esperados del escenario se afirman con `expect` (un rechazo ahi es un hallazgo, no un azar) y al final de la semilla se
 * exige que ESA semilla haya ejercitado cada rama (no solo el total de la corrida).
 *
 * Reproducir una falla: el nombre de cada prueba lleva su semilla; el generador es deterministico y el reloj es falso. NO se debilita una
 * propiedad para que pase: un contraejemplo es un hallazgo.
 */
const MGMT = "/api/v1/management";
const CHECK_EVERY = 3;
const START = "2026-11-12T15:00:00Z";
const DAY_MS = 86_400_000;

const stats: Record<string, number> = {};
const hit = (name: string): void => {
  stats[name] = (stats[name] ?? 0) + 1;
};

/** Porcentajes de propietarios (en bp) que suman 10.000 exactos. */
function shares(prng: Prng, owners: number): number[] {
  if (owners === 1) return [10_000];
  const cuts = Array.from({ length: owners - 1 }, () => prng.int(500, 9_500)).sort((a, b) => a - b);
  const result = [cuts[0]!];
  for (let i = 1; i < cuts.length; i += 1) result.push(cuts[i]! - cuts[i - 1]!);
  result.push(10_000 - cuts.at(-1)!);
  return result.every((share) => share > 0) ? result : [5_000, 5_000];
}

/** Codigos de rechazo que el diseno define para estas operaciones: cualquier otro (o un 5xx) hace fallar la corrida. */
const KNOWN_REJECTIONS = new Set([
  "IN_ISSUED_SETTLEMENT",
  "ALREADY_REVERSED",
  "INSUFFICIENT_THIRD_PARTY_FUNDS",
  "SETTLEMENT_ITEMS_TAKEN",
  "INVALID_TRANSITION",
  "SETTLEMENT_NOT_PAYABLE",
  "NOTHING_TO_LIQUIDATE",
  "EXPENSE_CUSTODY_MISMATCH",
  "CASH_ACCOUNT_CUSTODY_INVALID",
  "VALIDATION_ERROR",
  "CURRENCY_MISMATCH",
  "FORBIDDEN",
  "REVERSAL_NOT_ALLOWED",
  "BACKDATE_NOT_ALLOWED",
  "PAYMENT_EXCEEDS_DEBT",
  "IDEMPOTENCY_CONFLICT",
]);

type Role = "ownerA" | "adminA";

interface Tracked {
  id: string;
  ownerIds: string[];
  propertyId: string;
}

export interface SettlementsPropertyOptions {
  title: string;
  seeds: readonly number[];
  opsPerSeed: number;
  /** Pesos de cada operacion (los que falten valen 0). */
  weights: Record<string, number>;
  closingTitle: string;
}

/** Reglas que se afirman por separado: cada violacion de la corrida cae en una. */
const CATEGORIES = [
  {
    id: "INV-12",
    title: "INV-12: cada parte en a lo sumo una liquidacion y las marcas coinciden con las lineas",
  },
  { id: "libro", title: "libro balanceado en cada asiento" },
  { id: "identidad", title: "liquidado + pendiente = acreditado y 2.1 = acreditado - pagado" },
  { id: "liquidacion", title: "los totales salen de las lineas, numeracion y arrastre" },
  {
    id: "INV-07-retiro",
    title: "INV-07: el retiro respeta la cobertura y los limites (O-61, FUN-24)",
  },
  { id: "INV-07-gasto", title: "INV-07: pagar un gasto desde terceros (O-64)" },
  { id: "INV-07-liquidacion", title: "INV-07: pagar y revertir el pago de una liquidacion" },
  {
    id: "INV-07-gasto-reconocido",
    title:
      "INV-07: el gasto reconocido que deja la cobertura negativa se acepta y abre UNA alerta coverage_deficit (O-66)",
  },
  {
    id: "INV-07-admin",
    title: "INV-07: ninguna operacion del admin deja la cobertura negativa (O-49)",
  },
  {
    id: "INV-07-alerta",
    title: "INV-07: la cobertura de la API sale del libro y el deficit levanta la alerta",
  },
  {
    id: "pendiente",
    title: "lo pendiente que informa la API coincide con las partes sin liquidar",
  },
  { id: "rechazos", title: "un rechazo no escribe nada" },
  { id: "reintento", title: "el reintento idempotente no escribe nada" },
] as const;

function categoryOf(text: string): string {
  if (text.includes("INV-12")) return "INV-12";
  if (text.includes("libro balanceado")) return "libro";
  if (text.includes("liquidado + pendiente") || text.includes("2.1 = acreditado"))
    return "identidad";
  if (
    text.includes("liquidacion al centavo") ||
    text.includes("numeracion") ||
    text.includes("arrastre") ||
    text.includes("liquidacion:")
  ) {
    return "liquidacion";
  }
  if (text.includes("expense_create")) return "INV-07-gasto-reconocido";
  if (text.includes("O-61") || text.includes("FUN-24") || text.includes("SEC-40"))
    return "INV-07-retiro";
  if (text.includes("O-64")) return "INV-07-gasto";
  if (text.includes("una liquidacion")) return "INV-07-liquidacion";
  if (text.includes("O-49") || text.includes("el admin") || text.includes("por adminA"))
    return "INV-07-admin";
  if (text.includes("INV-07")) return "INV-07-alerta";
  if (text.includes("pendiente del propietario") || text.includes("saldo a pagar"))
    return "pendiente";
  if (text.includes("un rechazo")) return "rechazos";
  if (text.includes("reintento")) return "reintento";
  return "otras";
}

export const DEFAULT_WEIGHTS: Record<string, number> = {
  advance: 6,
  pay: 24,
  reverse_payment: 7,
  expense_create: 12,
  expense_pay: 5,
  expense_void: 4,
  settle_create: 12,
  settle_exclude: 5,
  settle_issue: 11,
  settle_pay: 11,
  settle_void: 3,
  settle_reverse_pay: 4,
  transfer: 4,
  withdraw: 7,
  reverse_transfer: 3,
};

export function registerSettlementsProperty(options: SettlementsPropertyOptions): void {
  const findings = new Map<string, string[]>();
  const note = (text: string): void => {
    const category = categoryOf(text);
    const list = findings.get(category) ?? [];
    if (!list.includes(text)) list.push(text);
    findings.set(category, list);
  };
  const samples = new Map<string, string>();

  describe(options.title, () => {
    let h: AuthHarness;
    let w: InventoryWorld;
    let app: Express;
    let bBefore: Awaited<ReturnType<typeof snapshotTenant>>;

    beforeAll(async () => {
      h = await startAuthHarness({ poolMax: 12 });
      w = await prepareInventoryWorld(h);
      await enableManagement(h, "a");
      await enableManagement(h, "b");
      await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
      const storage = new FakeDocumentStorage(h.clock);
      ({ app } = h.build({}, undefined, { documents: { storage } }));
      // El contrato de B existe y NO debe cambiar: los jobs se corren acotados a A y todo lo demas sale de A.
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

    const db = () => runnerOf(h);
    const q = <T extends object>(sql: string, params: unknown[] = []) => db().query<T>(sql, params);
    const as = (role: Role) => w.as(role);

    for (const seed of options.seeds) {
      it(`seed ${String(seed)} · los invariantes se sostienen tras ${String(options.opsPerSeed)} operaciones aleatorias`, async () => {
        const prng = createPrng(seed);
        // El reloj nunca retrocede entre semillas: el tenant conserva lo que dejaron las anteriores.
        let now = Math.max(h.clock.now().getTime(), Date.parse(START));
        const setNow = (): void => h.clock.set(new Date(now).toISOString());
        const today = (): string => new Date(now).toISOString().slice(0, 10);
        setNow();
        const tenantId = h.seed.a.id;
        const history: string[] = [];
        /** Las estadisticas al empezar la semilla: al final se exige que ESTA semilla haya ejercitado cada rama de pago. */
        const statsAtStart = { ...stats };
        /** Pagos de liquidaciones que salieron bien: la clave, el cuerpo y el intento, para reintentarlos tarde (O-67). */
        const settlePays: { settlementId: string; key: string; body: object; attempt: number }[] =
          [];

        // --- escena: cajas, contratos, proveedores -------------------------------------------------------------------------------------
        const t1 = await seedCashAccount(h, "a", { name: `Terceros 1 seed ${String(seed)}` });
        const t2 = await seedCashAccount(h, "a", { name: `Terceros 2 seed ${String(seed)}` });
        const own = await seedCashAccount(h, "a", {
          name: `Propia seed ${String(seed)}`,
          custody: "own",
        });
        await fundCash(h, "a", own, 500_000_000);
        const suppliers = [await seedSupplier(h, "a"), await seedSupplier(h, "a")];
        const contracts: Tracked[] = [];
        for (let index = 0; index < prng.int(1, 3); index += 1) {
          const start = prng.pick(["2026-09-01", "2026-10-01", "2026-11-01"]);
          const seeded = await seedActiveContract(h, {
            tenant: "a",
            startDate: start,
            endDate: "2027-12-31",
            baseRent: prng.int(500_000, 60_000_000),
            first: start,
            dueDay: prng.int(1, 28),
            shares: shares(prng, index === 0 ? prng.int(2, 3) : prng.int(1, 3)),
            templates: prng.chance(0.4)
              ? [
                  {
                    kind: "expenses" as const,
                    description: "Expensas",
                    amount: prng.int(1_000, 3_000_000),
                    fromPeriod: start,
                  },
                ]
              : [],
          });
          await setContractTerms(h, seeded.id, {
            lateFeeDailyBp: prng.pick([0, 10, 25]),
            lateFeeDestination: prng.pick(["agency", "owner"] as const),
            adminFeeBp: prng.pick([0, 300, 600, 999, 1_500]),
            adminFeeBase: prng.pick(["rent", "owner_collected"] as const),
          });
          contracts.push({
            id: seeded.id,
            ownerIds: seeded.ownerIds,
            propertyId: seeded.propertyId,
          });
        }
        const ids = contracts.map((c) => c.id);
        const owners = [...new Set(contracts.flatMap((c) => c.ownerIds))];
        const generate = async (): Promise<void> => {
          const out = await generateInstallments({ sequelize: h.sequelize }, h.clock, {
            tenantIds: [tenantId],
          });
          expect(out.contractErrors + out.tenantErrors, "installments-generate").toBe(0);
        };
        await generate();

        // --- ayudas de la API --------------------------------------------------------------------------------------------------------------
        const get = (role: Role, url: string) => request(app).get(url).set(as(role));
        const post = (role: Role, url: string, body: object = {}, key?: string) => {
          const req = request(app).post(url).set(as(role));
          if (key) req.set("Idempotency-Key", key);
          return req.send(body);
        };
        const put = (role: Role, url: string, body: object) =>
          request(app).put(url).set(as(role)).send(body);

        /** Falla la corrida si el status no es de los esperados (un 5xx o un codigo que el diseno no define es un hallazgo). */
        function expectKnown(label: string, res: request.Response, ok: readonly number[]): void {
          const code = (res.body as { code?: string }).code;
          const fine =
            ok.includes(res.status) ||
            (res.status >= 400 &&
              res.status < 500 &&
              code !== undefined &&
              KNOWN_REJECTIONS.has(code));
          if (!fine) {
            throw new Error(
              `${label}: respuesta inesperada ${String(res.status)} ${res.text}\nHistorial:\n${history.join("\n")}`,
            );
          }
        }
        const rejected = (res: request.Response): boolean => res.status >= 400;

        const coverageApi = async (): Promise<CoverageCurrencyDto> => {
          const res = await get("ownerA", `${MGMT}/cash/coverage`);
          expect(res.status, res.text).toBe(200);
          const found = CoverageDtoSchema.parse(res.body.data).currencies.find(
            (c) => c.currency === "ARS",
          );
          if (!found) throw new Error("la cobertura no trae ARS");
          return found;
        };
        const footprint = async (): Promise<string> =>
          JSON.stringify(
            await q(
              `SELECT (SELECT count(*) FROM "LedgerTransaction" WHERE "tenantId" = $1)::int AS tx,
                      (SELECT count(*) FROM "LedgerEntry" WHERE "tenantId" = $1)::int AS en,
                      (SELECT count(*) FROM "Expense" WHERE "tenantId" = $1)::int AS ex,
                      (SELECT count(*) FROM "LeasePayment" WHERE "tenantId" = $1)::int AS pa,
                      (SELECT count(*) FROM "CashTransfer" WHERE "tenantId" = $1)::int AS tr,
                      (SELECT count(*) FROM "PaymentOwnerShare" WHERE "tenantId" = $1)::int AS ps,
                      (SELECT count(*) FROM "PaymentOwnerShare" WHERE "tenantId" = $1 AND "settlementId" IS NOT NULL)::int AS pm,
                      (SELECT count(*) FROM "ExpenseOwnerShare" WHERE "tenantId" = $1 AND "settlementId" IS NOT NULL)::int AS em,
                      (SELECT string_agg("status" || ':' || c, ',' ORDER BY "status") FROM
                         (SELECT "status", count(*) c FROM "OwnerSettlement" WHERE "tenantId" = $1 GROUP BY 1) x) AS st`,
              [tenantId],
            ),
          );
        const cashBalance = async (cashId: string): Promise<bigint> =>
          BigInt(
            (
              await q<{ b: string }>(
                `SELECT COALESCE(sum(b."balance"), 0)::text AS b FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
                  WHERE a."cashAccountId" = $1`,
                [cashId],
              )
            )[0]!.b,
          );

        const book = async (label: string): Promise<void> => {
          for (const violation of await checkSettlementsBook(h, {
            tenantId,
            ownerIds: owners,
            label,
          })) {
            note(violation);
          }
          // La cobertura que informa la API sale del libro.
          const api = await coverageApi();
          const manual = await coverageFromLedger(db(), tenantId);
          if (
            BigInt(api.thirdPartyCash) !== manual.thirdPartyCash ||
            BigInt(api.liabilitiesTotal) !== manual.liabilities
          ) {
            note(
              `[${label}] INV-07: la API informa cajas ${String(api.thirdPartyCash)} y pasivos ${String(api.liabilitiesTotal)}; el libro da ${String(manual.thirdPartyCash)} y ${String(manual.liabilities)}`,
            );
          }
          // Lo pendiente que informa la API coincide con las partes sin liquidar y con las liquidaciones cerradas en negativo.
          for (const ownerId of owners) {
            const res = await get(
              "ownerA",
              `${MGMT}/owners/${ownerId}/pending?currency=ARS&cutoffDate=2099-12-31`,
            );
            expect(res.status, res.text).toBe(200);
            const pending = OwnerPendingDtoSchema.parse(res.body.data);
            const rows = await q<{ pend: string; carry: string; payable: string }>(
              `SELECT
                 (COALESCE((SELECT sum(s."grossAmount" + s."lateFeeAmount" - s."feeAmount") FROM "PaymentOwnerShare" s
                             JOIN "LeasePayment" p ON p."id" = s."paymentId" AND p."tenantId" = s."tenantId" JOIN "LeaseContract" lc ON lc."id" = p."contractId" AND lc."tenantId" = p."tenantId"
                            WHERE s."tenantId" = $1 AND s."ownerPersonId" = $2 AND s."settlementId" IS NULL AND s."voidedAt" IS NULL
                              AND lc."currency" = 'ARS'), 0)
                  - COALESCE((SELECT sum(s."amount") FROM "ExpenseOwnerShare" s JOIN "Expense" e ON e."id" = s."expenseId" AND e."tenantId" = s."tenantId"
                            WHERE s."tenantId" = $1 AND s."ownerPersonId" = $2 AND s."settlementId" IS NULL AND s."voidedAt" IS NULL
                              AND e."currency" = 'ARS'), 0))::text AS pend,
                 COALESCE((SELECT sum("netAmount") FROM "OwnerSettlement"
                            WHERE "tenantId" = $1 AND "ownerPersonId" = $2 AND "currency" = 'ARS' AND "status" = 'paid'
                              AND "netAmount" < 0 AND "carriedIntoSettlementId" IS NULL), 0)::text AS carry,
                 COALESCE((SELECT sum(b."balance") FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
                            WHERE b."tenantId" = $1 AND a."code" = '2.1' AND a."personId" = $2 AND b."currency" = 'ARS'), 0)::text AS payable`,
              [tenantId, ownerId],
            );
            const expectedPending = BigInt(rows[0]!.pend) + BigInt(rows[0]!.carry);
            if (BigInt(pending.estimatedNet) !== expectedPending) {
              note(
                `[${label}] pendiente del propietario ${ownerId}: la API estima ${String(pending.estimatedNet)} y las partes sin liquidar mas el arrastre dan ${String(expectedPending)}`,
              );
            }
            if (BigInt(pending.payableBalance) !== BigInt(rows[0]!.payable)) {
              note(
                `[${label}] saldo a pagar del propietario ${ownerId}: la API da ${String(pending.payableBalance)} y 2.1 vale ${rows[0]!.payable}`,
              );
            }
          }
        };

        /**
         * O-67: un reintento tardio del pago con su clave vieja. Si ese intento ya se revirtio (o la liquidacion tiene otro intento)
         * responde 409 ALREADY_REVERSED sin escribir; si sigue vigente, 200 con el mismo resultado y sin escribir. Es DETERMINISTA y no
         * consume el generador y corre al FINAL de cada semilla: las trayectorias de las demas operaciones son las de siempre.
         */
        const lateRetry = async (
          label: string,
          old: (typeof settlePays)[number],
        ): Promise<void> => {
          const state = (
            await q<{ status: string; payAttempt: number }>(
              `SELECT "status", "payAttempt" FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "id" = $2`,
              [tenantId, old.settlementId],
            )
          )[0]!;
          const current = state.status === "paid" && state.payAttempt === old.attempt;
          const foot = await footprint();
          const res = await post(
            old.attempt % 2 === 0 ? "adminA" : "ownerA",
            `${MGMT}/settlements/${old.settlementId}/pay`,
            old.body,
            old.key,
          );
          expectKnown(label, res, [200]);
          const code = (res.body as { code?: string }).code;
          if (current ? res.status !== 200 : res.status !== 409 || code !== "ALREADY_REVERSED") {
            note(
              `[${label}] reintento tardio del pago con la clave del intento ${String(old.attempt)} (${current ? "vigente" : "revertido"}) respondio ${String(res.status)} ${code ?? ""}`,
            );
          }
          if ((await footprint()) !== foot) {
            note(
              `[${label}] reintento tardio del pago escribio en el libro o en las liquidaciones`,
            );
          }
          hit(`settle_late_retry_${current ? "current" : "reverted"}_${String(res.status)}`);
        };

        // --- seleccion de objetos -----------------------------------------------------------------------------------------------------------
        const pickRow = async <T extends object>(
          sql: string,
          params: unknown[],
        ): Promise<T | null> => {
          // Orden por creacion: los UUID cambian en cada corrida y el orden fisico de la tabla no esta garantizado; asi la misma semilla
          // elige las mismas filas.
          const rows = await q<T>(`${sql} ORDER BY "createdAt", "id"`, params);
          return rows.length === 0 ? null : prng.pick(rows);
        };
        const role = (): Role => prng.pick(["ownerA", "adminA"] as const);
        const ownerPayable = async (ownerId: string): Promise<bigint> =>
          BigInt(
            (
              await q<{ b: string }>(
                `SELECT COALESCE(sum(b."balance"), 0)::text AS b FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
                  WHERE b."tenantId" = $1 AND a."code" = '2.1' AND a."personId" = $2 AND b."currency" = 'ARS'`,
                [tenantId, ownerId],
              )
            )[0]!.b,
          );
        const positive = (value: bigint): bigint => (value > 0n ? value : 0n);

        // La siembra comun del tenant deja pasivos de terceros sin caja que los respalde: se fondea una caja de terceros para partir de una
        // cobertura exacta (o con un colchon al azar), asi las ramas «con cobertura» no quedan tapadas por un deficit heredado.
        const baseCoverage = await coverageFromLedger(db(), tenantId);
        const buffer = BigInt(prng.pick([0, 0, 5_000_000, 50_000_000]));
        const topUp = (baseCoverage.surplus < 0n ? -baseCoverage.surplus : 0n) + buffer;
        if (topUp > 0n) await fundCash(h, "a", t1, Number(topUp));
        let covBefore = await coverageApi();

        /**
         * ESCENARIO DETERMINISTA de cada semilla (ver la cabecera). Corre DESPUES de las operaciones al azar, sobre un contrato propio con
         * dos propietarios (60 / 40) que el azar no toco. Los estados esperados se afirman: un rechazo aca no es azar, es un hallazgo.
         *  1. sin deficit previo (se fondea una caja de terceros, como la escena);
         *  2. dos cobros (uno parcial y el resto) a la caja de terceros;
         *  3. O1: borrador con una exclusion, emision, PAGO CON CAJA (clave K1), reversa del pago y pago otra vez (K2, intento 2), una
         *     clave nueva K3 con el mismo cuerpo sobre el pago vigente (200, queda anotada: O-67) y una segunda reversa: K1, K2 y K3
         *     quedan como claves de intentos revertidos (el reintento tardio de cada una es 409 ALREADY_REVERSED);
         *  4. gastos del propietario (grande), de la inmobiliaria y del inquilino;
         *  5. O2: su neto queda en negativo, se emite y se CIERRA SIN CAJA (clave vigente: su reintento tardio es 200); un borrador de O1 con lo
         *     que sigue pendiente se anula.
         */
        const guaranteedScenario = async (): Promise<void> => {
          const tag = `seed ${String(seed)} escenario`;
          const must = (res: request.Response, status: number, what: string): void => {
            if (res.status !== status) {
              throw new Error(
                `${tag}: ${what} respondio ${String(res.status)} ${res.text} (esperaba ${String(status)})\nHistorial:\n${history.join("\n")}`,
              );
            }
          };
          // 1.
          const base = await coverageFromLedger(db(), tenantId);
          if (base.surplus < 0n) await fundCash(h, "a", t1, Number(-base.surplus));

          // 2. Un contrato propio, con cuotas vencidas a hoy.
          const first = new Date(now);
          first.setUTCDate(1);
          first.setUTCMonth(first.getUTCMonth() - 2);
          const start = first.toISOString().slice(0, 10);
          const own2 = await seedActiveContract(h, {
            tenant: "a",
            startDate: start,
            endDate: "2035-12-31",
            baseRent: prng.int(5_000_000, 40_000_000),
            first: start,
            dueDay: 5,
            shares: [6_000, 4_000],
          });
          await setContractTerms(h, own2.id, {
            lateFeeDailyBp: 0,
            lateFeeDestination: "agency",
            adminFeeBp: 600,
            adminFeeBase: "rent",
          });
          ids.push(own2.id);
          const [o1, o2] = own2.ownerIds as [string, string];
          owners.push(o1, o2);
          await generate();
          const debt = async () => {
            const res = await get("ownerA", `${MGMT}/contracts/${own2.id}/debt?asOf=${today()}`);
            expect(res.status, res.text).toBe(200);
            return ContractDebtDtoSchema.parse(res.body.data);
          };
          const collect = (amount: number) =>
            post(
              "ownerA",
              `${MGMT}/payments`,
              {
                contractId: own2.id,
                cashAccountId: t1,
                method: "bank_transfer",
                amount,
                receivedOn: today(),
              },
              `prop-${randomUUID()}`,
            );
          const due = (await debt()).totalDue;
          if (due < 2)
            throw new Error(`${tag}: el contrato propio no tiene deuda a hoy (${String(due)})`);
          const partial = Math.floor(due / 2);
          must(await collect(partial), 201, "el cobro parcial");
          hit("pay_partial");
          const rest = (await debt()).totalDue;
          must(await collect(rest), 201, "el cobro del resto");
          hit("pay_everything");
          history.push(`escenario: cobros ${String(partial)} y ${String(rest)}`);

          const create = async (ownerId: string) => {
            const res = await post("ownerA", `${MGMT}/settlements`, {
              ownerPersonId: ownerId,
              currency: "ARS",
              cutoffDate: today(),
            });
            must(res, 201, "crear el borrador");
            hit("settle_create_201");
            return SettlementDetailDtoSchema.parse(res.body.data).id;
          };
          const issue = async (id: string) => {
            must(await post("ownerA", `${MGMT}/settlements/${id}/issue`), 200, "emitir");
            hit("settle_issue_200");
          };
          const netOf = async (id: string): Promise<bigint> =>
            BigInt(
              (
                await q<{ n: string }>(
                  `SELECT "netAmount"::text AS n FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "id" = $2`,
                  [tenantId, id],
                )
              )[0]!.n,
            );
          const pay = async (id: string, body: object, key: string, attempt: number) => {
            must(await post("ownerA", `${MGMT}/settlements/${id}/pay`, body, key), 200, "pagar");
            settlePays.push({ settlementId: id, key, body, attempt });
          };
          const reversePay = async (id: string) => {
            must(
              await post("ownerA", `${MGMT}/settlements/${id}/reverse-payment`, {
                reasonCode: "entered_in_error",
              }),
              200,
              "revertir el pago",
            );
            hit("settle_reverse_pay_200");
          };

          // 3. O1.
          const s1 = await create(o1);
          const pending = OwnerPendingDtoSchema.parse(
            (await get("ownerA", `${MGMT}/owners/${o1}/pending?currency=ARS&cutoffDate=${today()}`))
              .body.data,
          );
          const firstItem = pending.payments[0];
          if (!firstItem || pending.payments.length < 2) {
            throw new Error(
              `${tag}: O1 debia tener dos cobros pendientes y tiene ${String(pending.payments.length)}`,
            );
          }
          must(
            await put("ownerA", `${MGMT}/settlements/${s1}/exclusions`, {
              excluded: [{ referenceType: "payment_owner_share", referenceId: firstItem.id }],
            }),
            200,
            "excluir un cobro",
          );
          hit("settle_exclude_some");
          await issue(s1);
          if ((await netOf(s1)) <= 0n) throw new Error(`${tag}: el neto de O1 debia ser positivo`);
          const transfer = { cashAccountId: t1, paidOn: today(), reference: "TRF ESC" };
          const k1 = `prop-${randomUUID()}`;
          const k2 = `prop-${randomUUID()}`;
          const k3 = `prop-${randomUUID()}`;
          await pay(s1, transfer, k1, 1);
          hit("settle_pay_transfer");
          await reversePay(s1);
          await pay(s1, transfer, k2, 2);
          hit("settle_pay_transfer");
          await pay(s1, transfer, k3, 2); // clave nueva, mismo cuerpo, pago vigente: 200 y queda anotada en el intento 2 (O-67)
          await reversePay(s1);
          history.push("escenario: O1 pagada con caja, revertida, repagada y revertida otra vez");

          // 4. Gastos (despues de los pagos con caja: reconocerlos puede dejar la cobertura en negativo, O-66).
          const expense = (chargedTo: "owner" | "agency" | "lessee", amount: number) =>
            post(
              "ownerA",
              `${MGMT}/expenses`,
              {
                chargedTo,
                propertyId: own2.propertyId,
                contractId: own2.id,
                supplierId: suppliers[0],
                category: "repair",
                description: `Gasto escenario ${chargedTo}`,
                amount,
                currency: "ARS",
                incurredOn: today(),
              },
              `prop-${randomUUID()}`,
            );
          must(await expense("owner", (partial + rest) * 3), 201, "el gasto del propietario");
          hit("expense_owner_201");
          must(
            await expense("agency", prng.int(1_000, 50_000)),
            201,
            "el gasto de la inmobiliaria",
          );
          hit("expense_agency_201");
          must(await expense("lessee", prng.int(1_000, 50_000)), 201, "el gasto del inquilino");
          hit("expense_lessee_201");

          // 5. O2: neto negativo, cierre sin caja; un borrador de O1 con lo que sigue pendiente se anula.
          const s2 = await create(o2);
          await issue(s2);
          if ((await netOf(s2)) > 0n)
            throw new Error(`${tag}: el neto de O2 debia ser cero o negativo`);
          await pay(s2, { paidOn: today() }, `prop-${randomUUID()}`, 1);
          hit("settle_pay_close");
          // El arrastre solo no alcanza para un borrador (no hay nada que liquidar): el borrador es de O1, con el cobro excluido y su parte
          // del gasto del propietario, que siguen pendientes.
          const s3 = await create(o1);
          must(await post("ownerA", `${MGMT}/settlements/${s3}/void`), 200, "anular el borrador");
          hit("settle_void_200");
          history.push("escenario: O2 cerrada sin caja y un borrador anulado");
        };

        // ------------------------------------------------------------------------------------------------------------------------------------
        for (let step = 1; step <= options.opsPerSeed; step += 1) {
          const op = prng.weighted(options.weights as Record<string, number>);
          const label = `seed ${String(seed)} paso ${String(step)} (${op})`;
          const before = await footprint();
          let actor: Role = "ownerA";
          let res: request.Response | null = null;
          let sensitive: "retiro" | "expense_pay_third" | "settlement_pay" | "reversal" | "other" =
            "other";
          let withdraw: { amount: number; fees: number; from: string } | null = null;
          /** Pago (`sign` -1) o reversa del pago (`sign` +1) de una liquidacion: con lo que valia 2.1 del propietario antes. */
          let settlementMove: {
            ownerId: string;
            net: bigint;
            sign: bigint;
            ownerBefore: bigint;
          } | null = null;

          switch (op) {
            case "advance": {
              now += prng.int(1, 9) * DAY_MS;
              setNow();
              await generate();
              hit("advance");
              history.push(`advance -> ${today()}`);
              break;
            }
            case "pay": {
              const contract = prng.pick(contracts);
              const debtRes = await get(
                "ownerA",
                `${MGMT}/contracts/${contract.id}/debt?asOf=${today()}`,
              );
              expect(debtRes.status, debtRes.text).toBe(200);
              const debt = ContractDebtDtoSchema.parse(debtRes.body.data);
              if (debt.totalDue === 0) break;
              const kind = prng.weighted({
                partial: 45,
                oldest: 15,
                everything: 15,
                cents: 10,
                oneShort: 15,
              });
              const amount =
                kind === "partial"
                  ? prng.int(1, debt.totalDue)
                  : kind === "oldest"
                    ? debt.installments[0]!.totalDue
                    : kind === "everything"
                      ? debt.totalDue
                      : kind === "cents"
                        ? Math.min(prng.int(1, 5), debt.totalDue)
                        : Math.max(1, debt.totalDue - 1);
              res = await post(
                "ownerA",
                `${MGMT}/payments`,
                {
                  contractId: contract.id,
                  cashAccountId: prng.pick([t1, t1, t2]),
                  method: "bank_transfer",
                  amount,
                  receivedOn: today(),
                },
                `prop-${randomUUID()}`,
              );
              expect(res.status, `${label}: ${res.text}`).toBe(201);
              LeasePaymentDtoSchema.parse(res.body.data);
              history.push(
                `pay ${String(amount)} c${String(contracts.indexOf(contract))} ${today()}`,
              );
              hit(`pay_${kind}`);
              break;
            }
            case "reverse_payment": {
              const target = await pickRow<{ id: string }>(
                `SELECT "id" FROM "LeasePayment" WHERE "tenantId" = $1 AND "status" = 'posted' AND "contractId" = ANY($2::uuid[])`,
                [tenantId, ids],
              );
              if (!target) break;
              actor = role();
              sensitive = "reversal";
              res = await post(actor, `${MGMT}/payments/${target.id}/reverse`, {
                reasonCode: prng.pick([
                  "wrong_amount",
                  "wrong_account",
                  "entered_in_error",
                  "other",
                ]),
              });
              expectKnown(label, res, [200]);
              history.push(
                `reverse_payment [${target.id.slice(0, 6)}] ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`reverse_payment_${String(res.status)}`);
              break;
            }
            case "expense_create": {
              const contract = prng.pick(contracts);
              const chargedTo = prng.weighted({ owner: 50, lessee: 20, agency: 30 });
              const pays = prng.chance(0.4);
              const cash = chargedTo === "agency" ? own : prng.pick([t1, t2]);
              actor = role();
              if (pays) sensitive = chargedTo === "agency" ? "other" : "expense_pay_third";
              res = await post(
                actor,
                `${MGMT}/expenses`,
                {
                  chargedTo,
                  propertyId: contract.propertyId,
                  contractId: contract.id,
                  supplierId: prng.pick(suppliers),
                  category: prng.pick(["repair", "maintenance", "taxes", "utilities"]),
                  description: `Gasto ${String(step)}`,
                  amount: prng.pick([
                    prng.int(1, 5),
                    prng.int(1_000, 4_000_000),
                    prng.int(100_000, 40_000_000),
                    prng.int(30_000_000, 120_000_000),
                  ]),
                  currency: "ARS",
                  incurredOn: today(),
                  ...(pays ? { payNow: { cashAccountId: cash, paidOn: today() } } : {}),
                },
                `prop-${randomUUID()}`,
              );
              expectKnown(label, res, [201, 200]);
              if (res.status === 201) ExpenseDtoSchema.parse(res.body.data);
              history.push(
                `expense ${chargedTo}${pays ? " +pay" : ""} ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`expense_${chargedTo}_${String(res.status)}`);
              break;
            }
            case "expense_pay": {
              const target = await pickRow<{
                id: string;
                chargedTo: string;
                idempotencyKey: string;
              }>(
                // El gasto que la siembra comun deja en A (`seed-expense-*`) es una fila de fixture del suite de aislamiento: su asiento es el
                // de apertura del libro sembrado (a proposito, para no cambiar los saldos ni los asientos que cuentan las pruebas del
                // libro; ver `seedSettlementsCash`), SIN reconocimiento que acredite 2.4. Pagarlo deja 2.4 en negativo y mueve el excedente,
                // y no es un gasto del sistema: no entra en la eleccion.
                `SELECT "id","chargedTo","idempotencyKey" FROM "Expense"
                  WHERE "tenantId" = $1 AND "status" = 'registered' AND "idempotencyKey" NOT LIKE 'seed-expense-%'`,
                [tenantId],
              );
              if (!target) break;
              actor = role();
              const cash = target.chargedTo === "agency" ? own : prng.pick([t1, t2]);
              if (target.chargedTo !== "agency") sensitive = "expense_pay_third";
              res = await post(
                actor,
                `${MGMT}/expenses/${target.id}/pay`,
                { cashAccountId: cash, paidOn: today() },
                `prop-${randomUUID()}`,
              );
              expectKnown(label, res, [200]);
              history.push(
                `expense_pay ${target.chargedTo} ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`expense_pay_${String(res.status)}`);
              break;
            }
            case "expense_void": {
              const target = await pickRow<{ id: string }>(
                `SELECT "id" FROM "Expense" WHERE "tenantId" = $1 AND "status" <> 'void'`,
                [tenantId],
              );
              if (!target) break;
              actor = role();
              sensitive = "reversal";
              res = await post(actor, `${MGMT}/expenses/${target.id}/void`, {
                reasonCode: "entered_in_error",
              });
              expectKnown(label, res, [200]);
              history.push(
                `expense_void ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`expense_void_${String(res.status)}`);
              break;
            }
            case "settle_create": {
              const ownerId = prng.pick(owners);
              actor = role();
              const cutoff = prng.pick([
                today(),
                today(),
                "2099-12-31",
                new Date(now - prng.int(1, 20) * DAY_MS).toISOString().slice(0, 10),
              ]);
              res = await post(actor, `${MGMT}/settlements`, {
                ownerPersonId: ownerId,
                currency: "ARS",
                cutoffDate: cutoff,
              });
              expectKnown(label, res, [200, 201]);
              if (res.status < 400) SettlementDetailDtoSchema.parse(res.body.data);
              history.push(
                `settle_create ${actor} cutoff ${cutoff} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`settle_create_${String(res.status)}`);
              break;
            }
            case "settle_exclude": {
              const draft = await pickRow<{
                id: string;
                ownerPersonId: string;
                cutoffDate: string;
              }>(
                `SELECT "id","ownerPersonId", to_char("cutoffDate",'YYYY-MM-DD') AS "cutoffDate" FROM "OwnerSettlement"
                  WHERE "tenantId" = $1 AND "status" = 'draft'`,
                [tenantId],
              );
              if (!draft) break;
              actor = role();
              const pend = OwnerPendingDtoSchema.parse(
                (
                  await get(
                    actor,
                    `${MGMT}/owners/${draft.ownerPersonId}/pending?currency=ARS&cutoffDate=${draft.cutoffDate}`,
                  )
                ).body.data,
              );
              const items = [
                ...pend.payments.map((p) => ({
                  referenceType: "payment_owner_share",
                  referenceId: p.id,
                })),
                ...pend.expenses.map((e) => ({
                  referenceType: "expense_owner_share",
                  referenceId: e.id,
                })),
              ];
              const excluded = items.filter(() => prng.chance(0.4));
              res = await put(actor, `${MGMT}/settlements/${draft.id}/exclusions`, { excluded });
              expectKnown(label, res, [200]);
              if (res.status === 200) SettlementDetailDtoSchema.parse(res.body.data);
              history.push(
                `settle_exclude ${String(excluded.length)}/${String(items.length)} -> ${String(res.status)}`,
              );
              hit(excluded.length > 0 ? "settle_exclude_some" : "settle_exclude_none");
              break;
            }
            case "settle_issue": {
              const draft = await pickRow<{ id: string }>(
                `SELECT "id" FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "status" = 'draft'`,
                [tenantId],
              );
              if (!draft) break;
              actor = role();
              res = await post(actor, `${MGMT}/settlements/${draft.id}/issue`);
              expectKnown(label, res, [200]);
              if (res.status === 200) SettlementDetailDtoSchema.parse(res.body.data);
              history.push(
                `settle_issue [${draft.id.slice(0, 6)}] -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`settle_issue_${String(res.status)}`);
              break;
            }
            case "settle_pay": {
              const target = await pickRow<{
                id: string;
                netAmount: string;
                ownerPersonId: string;
              }>(
                `SELECT "id","netAmount"::text AS "netAmount","ownerPersonId" FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "status" = 'issued'`,
                [tenantId],
              );
              if (!target) break;
              actor = role();
              sensitive = "settlement_pay";
              const net = BigInt(target.netAmount);
              settlementMove = {
                ownerId: target.ownerPersonId,
                net,
                sign: -1n,
                ownerBefore: await ownerPayable(target.ownerPersonId),
              };
              const wrong = prng.chance(0.1);
              const body =
                net > 0n !== wrong
                  ? { cashAccountId: prng.pick([t1, t1, t2]), paidOn: today(), reference: "TRF 1" }
                  : { paidOn: today() };
              const key = `prop-${randomUUID()}`;
              res = await post(actor, `${MGMT}/settlements/${target.id}/pay`, body, key);
              expectKnown(label, res, [200]);
              if (res.status === 200) {
                SettlementDetailDtoSchema.parse(res.body.data);
                // Un reintento con la misma clave y el mismo cuerpo no escribe nada mas.
                const foot = await footprint();
                const retry = await post(actor, `${MGMT}/settlements/${target.id}/pay`, body, key);
                if (retry.status !== 200) {
                  note(
                    `[${label}] el reintento identico del pago respondio ${String(retry.status)} ${retry.text}`,
                  );
                }
                if ((await footprint()) !== foot)
                  note(`[${label}] el reintento identico del pago escribio en el libro`);
                hit(net > 0n ? "settle_pay_transfer" : "settle_pay_close");
                const attempt = (
                  await q<{ n: number }>(
                    `SELECT "payAttempt" AS n FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "id" = $2`,
                    [tenantId, target.id],
                  )
                )[0]!.n;
                settlePays.push({ settlementId: target.id, key, body, attempt });
              }
              history.push(
                `settle_pay net ${target.netAmount} ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`settle_pay_${String(res.status)}`);
              break;
            }
            case "settle_void": {
              const target = await pickRow<{ id: string }>(
                `SELECT "id" FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "status" <> 'void'`,
                [tenantId],
              );
              if (!target) break;
              actor = role();
              res = await post(actor, `${MGMT}/settlements/${target.id}/void`);
              expectKnown(label, res, [200]);
              history.push(
                `settle_void -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`settle_void_${String(res.status)}`);
              break;
            }
            case "settle_reverse_pay": {
              const target = await pickRow<{
                id: string;
                netAmount: string;
                ownerPersonId: string;
              }>(
                `SELECT "id","netAmount"::text AS "netAmount","ownerPersonId" FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "status" = 'paid'`,
                [tenantId],
              );
              if (!target) break;
              actor = prng.chance(0.2) ? "adminA" : "ownerA";
              sensitive = "settlement_pay";
              settlementMove = {
                ownerId: target.ownerPersonId,
                net: BigInt(target.netAmount),
                sign: 1n,
                ownerBefore: await ownerPayable(target.ownerPersonId),
              };
              res = await post(actor, `${MGMT}/settlements/${target.id}/reverse-payment`, {
                reasonCode: "entered_in_error",
              });
              expectKnown(label, res, [200]);
              history.push(
                `settle_reverse_pay ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`settle_reverse_pay_${String(res.status)}`);
              break;
            }
            case "transfer": {
              const from = prng.pick([t1, t2]);
              const to = from === t1 ? t2 : t1;
              const balance = Number(await cashBalance(from));
              actor = role();
              res = await post(
                actor,
                `${MGMT}/cash/transfers`,
                {
                  kind: "between_accounts",
                  fromCashAccountId: from,
                  toCashAccountId: to,
                  amount: Math.max(1, prng.int(1, Math.max(1, Math.floor(balance * 1.2)))),
                  occurredOn: today(),
                },
                `prop-${randomUUID()}`,
              );
              expectKnown(label, res, [201]);
              if (res.status === 201) CashTransferDtoSchema.parse(res.body.data);
              history.push(
                `transfer ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`transfer_${String(res.status)}`);
              break;
            }
            case "withdraw": {
              const cov = covBefore;
              const from = prng.pick([t1, t2]);
              const mode = prng.weighted({
                exact: 20,
                over: 15,
                fees: 15,
                random: 30,
                overFees: 10,
                all: 10,
              });
              const limit = Math.max(0, cov.withdrawable);
              let amount: number;
              let fees: number;
              switch (mode) {
                case "exact":
                  amount = limit;
                  fees = Math.min(cov.feesToWithdraw, amount);
                  break;
                case "over":
                  amount = limit + 1;
                  fees = Math.min(cov.feesToWithdraw, amount);
                  break;
                case "fees":
                  amount = cov.feesToWithdraw;
                  fees = cov.feesToWithdraw;
                  break;
                case "overFees":
                  amount = cov.feesToWithdraw + 1;
                  fees = cov.feesToWithdraw + 1;
                  break;
                case "all":
                  amount = Math.max(limit, 1);
                  fees = Math.min(cov.feesToWithdraw, amount);
                  break;
                default:
                  amount = prng.int(1, Math.max(1, limit));
                  fees = prng.int(0, Math.min(amount, Math.max(0, cov.feesToWithdraw)));
              }
              if (amount <= 0) {
                amount = 1;
                fees = 0;
              }
              actor = prng.chance(0.15) ? "adminA" : "ownerA";
              sensitive = "retiro";
              withdraw = { amount, fees, from };
              res = await post(
                actor,
                `${MGMT}/cash/transfers`,
                {
                  kind: "own_funds_withdrawal",
                  fromCashAccountId: from,
                  toCashAccountId: own,
                  amount,
                  feesRecognizedAmount: fees,
                  occurredOn: today(),
                },
                `prop-${randomUUID()}`,
              );
              expectKnown(label, res, [201]);
              if (res.status === 201) CashTransferDtoSchema.parse(res.body.data);
              history.push(
                `withdraw ${mode} ${String(amount)}/${String(fees)} ${actor} (withdrawable ${String(cov.withdrawable)}) -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`withdraw_${mode}_${String(res.status)}`);
              break;
            }
            case "reverse_transfer": {
              const target = await pickRow<{ id: string }>(
                `SELECT "id" FROM "CashTransfer" WHERE "tenantId" = $1 AND "status" = 'posted'`,
                [tenantId],
              );
              if (!target) break;
              actor = role();
              res = await post(actor, `${MGMT}/cash/transfers/${target.id}/reverse`, {
                reasonCode: "entered_in_error",
              });
              expectKnown(label, res, [200]);
              history.push(
                `reverse_transfer ${actor} -> ${String(res.status)} ${(res.body as { code?: string }).code ?? ""}`,
              );
              hit(`reverse_transfer_${String(res.status)}`);
              break;
            }
            default:
              throw new Error(`operacion desconocida ${op}`);
          }

          // --- reglas por operacion ----------------------------------------------------------------------------------------------------------
          const covAfter = await coverageApi();
          if (res && rejected(res)) {
            const code = (res.body as { code?: string }).code ?? "SIN_CODIGO";
            hit(`rej_${op}_${String(res.status)}_${code}`);
            samples.set(
              `${op}:${String(res.status)}:${code}`,
              (res.body as { message?: string }).message ?? res.text,
            );
          }
          if (res) {
            if (
              rejected(res) &&
              (await footprint()) !== before &&
              !(res.body as { code?: string }).code?.startsWith("SETTLEMENT_ITEMS")
            ) {
              note(
                `[${label}] un rechazo (${String(res.status)} ${(res.body as { code?: string }).code ?? ""}) escribio en el libro o en las liquidaciones`,
              );
            }
            const ok = !rejected(res);
            const surplusBefore = BigInt(covBefore.surplus);
            const surplusAfter = BigInt(covAfter.surplus);
            if (op === "withdraw" && withdraw) {
              const cashFrom = withdraw.from;
              if (ok && actor === "adminA")
                note(
                  `[${label}] SEC-40/FUN-24: el admin hizo un retiro de fondos propios (${String(res.status)})`,
                );
              if (ok) {
                const expected = surplusBefore - BigInt(withdraw.amount - withdraw.fees);
                if (surplusAfter !== expected) {
                  note(
                    `[${label}] INV-07: tras el retiro de ${String(withdraw.amount)} (honorarios ${String(withdraw.fees)}) el excedente es ${String(surplusAfter)} y debia ser ${String(expected)}`,
                  );
                }
                if (surplusAfter < 0n)
                  note(
                    `[${label}] INV-07: un retiro dejo la cobertura negativa (${String(surplusAfter)})`,
                  );
                if (surplusBefore < 0n)
                  note(
                    `[${label}] O-61: se retiro con un deficit previo de ${String(surplusBefore)}`,
                  );
              } else if (actor === "ownerA" && res.status === 409) {
                const fromBalance = await cashBalance(cashFrom);
                const wouldBeFine =
                  surplusBefore >= 0n &&
                  BigInt(withdraw.fees) <= BigInt(covBefore.feesToWithdraw) &&
                  BigInt(withdraw.amount) <= fromBalance &&
                  surplusBefore - BigInt(withdraw.amount - withdraw.fees) >= 0n;
                if (wouldBeFine) {
                  note(
                    `[${label}] FUN-24: se rechazo un retiro valido de ${String(withdraw.amount)} (honorarios ${String(withdraw.fees)}, excedente ${String(surplusBefore)}, caja ${String(fromBalance)})`,
                  );
                }
              }
              if (surplusBefore < 0n && ok) hit("withdraw_with_deficit_accepted");
            }
            if (ok) {
              if (settlementMove && settlementMove.net > 0n) {
                // Una transferencia mueve la misma suma de la caja de terceros y de 2.1 del propietario (solo cuenta la parte positiva).
                const ownerAfter = await ownerPayable(settlementMove.ownerId);
                const expected =
                  settlementMove.sign * settlementMove.net -
                  (positive(ownerAfter) - positive(settlementMove.ownerBefore));
                if (surplusAfter - surplusBefore !== expected) {
                  note(
                    `[${label}] INV-07: ${op === "settle_pay" ? "pagar" : "revertir el pago de"} una liquidacion de ${String(settlementMove.net)} cambio el excedente en ${String(surplusAfter - surplusBefore)} y debia cambiar ${String(expected)}`,
                  );
                }
                if (op === "settle_pay" && surplusAfter !== surplusBefore) {
                  note(
                    `[${label}] INV-07: pagar una liquidacion cambio el excedente de ${String(surplusBefore)} a ${String(surplusAfter)} (el diseno dice que no lo cambia)`,
                  );
                }
              } else if (settlementMove && surplusAfter !== surplusBefore) {
                note(
                  `[${label}] INV-07: cerrar o reabrir una liquidacion sin transferencia cambio el excedente de ${String(surplusBefore)} a ${String(surplusAfter)}`,
                );
              }
              if (sensitive === "expense_pay_third" && op === "expense_pay" && surplusBefore < 0n) {
                note(
                  `[${label}] O-64: se pago un gasto desde terceros con un deficit previo de ${String(surplusBefore)}`,
                );
              }
              if (
                sensitive === "expense_pay_third" &&
                op === "expense_pay" &&
                surplusAfter !== surplusBefore
              ) {
                note(
                  `[${label}] INV-07: pagar un gasto desde terceros cambio el excedente de ${String(surplusBefore)} a ${String(surplusAfter)}`,
                );
              }
              if (op === "expense_create" && surplusAfter < 0n && surplusAfter < surplusBefore) {
                // O-66: el alta no se frena para ningun rol, pero la cobertura negativa abre UNA alerta por moneda (solo hay ARS).
                hit(`expense_into_deficit_${actor}`);
                const alerts = await q(
                  `SELECT 1 FROM "Alert" WHERE "tenantId" = $1 AND "type" = 'coverage_deficit' AND "status" = 'open'`,
                  [tenantId],
                );
                if (alerts.length !== 1)
                  note(
                    `[${label}] O-66: ${op} por ${actor} dejo la cobertura en ${String(surplusAfter)} y hay ${String(alerts.length)} alertas coverage_deficit abiertas (debia haber 1)`,
                  );
              } else if (
                op !== "expense_create" &&
                actor === "adminA" &&
                surplusAfter < 0n &&
                surplusAfter < surplusBefore
              ) {
                note(
                  `[${label}] INV-07 / O-49: una operacion del admin (${op}) dejo la cobertura en ${String(surplusAfter)} (antes ${String(surplusBefore)})`,
                );
              }
              if (surplusBefore >= 0n && surplusAfter < 0n && op !== "expense_create") {
                if (op === "reverse_payment" && actor === "ownerA") {
                  hit("owner_reversal_into_deficit");
                  const alert = await q(
                    `SELECT 1 FROM "Alert" WHERE "tenantId" = $1 AND "type" = 'coverage_deficit' AND "status" = 'open'`,
                    [tenantId],
                  );
                  if (alert.length === 0)
                    note(
                      `[${label}] O-49: la reversa del owner dejo un deficit de ${String(surplusAfter)} sin alerta coverage_deficit abierta`,
                    );
                } else {
                  note(
                    `[${label}] INV-07: ${op} por ${actor} llevo la cobertura de ${String(surplusBefore)} a ${String(surplusAfter)} (${String(res.status)})`,
                  );
                }
              }
            } else if (
              op === "expense_pay" &&
              sensitive === "expense_pay_third" &&
              surplusBefore < 0n
            ) {
              hit("expense_pay_rejected_with_deficit");
            }
          }
          covBefore = covAfter;
          if (surplusNegative(covAfter)) hit("deficit_state");
          if (step % CHECK_EVERY === 0) await book(label);
        }
        await guaranteedScenario();
        await book(`seed ${String(seed)} escenario`);
        // O-67: al final de la semilla (sin tocar sus trayectorias) se reintenta CADA pago con su clave vieja: el vigente da 200 y el
        // revertido 409 ALREADY_REVERSED, sin escribir. Despues, `book` verifica que nunca haya dos asientos D vigentes.
        for (const [index, old] of settlePays.entries()) {
          await lateRetry(`seed ${String(seed)} reintento tardio ${String(index + 1)}`, old);
        }
        await book(`seed ${String(seed)} final`);
        // Cada semilla (no solo la corrida entera) ejercito las ramas de pago de una liquidacion.
        for (const branch of [
          "settle_pay_transfer",
          "settle_pay_close",
          "settle_late_retry_current_200",
          "settle_late_retry_reverted_409",
        ]) {
          expect(
            (stats[branch] ?? 0) - (statsAtStart[branch] ?? 0),
            `seed ${String(seed)}: ${branch}`,
          ).toBeGreaterThan(0);
        }
        expect(
          diffSnapshots(bBefore, await snapshotTenant(h.migrator, h.seed.b.id)),
          `seed ${String(seed)}: B no cambia`,
        ).toEqual([]);
        history.length = 0;
        // Los contratos de esta semilla se cierran: el job de cuotas y las lecturas de las semillas siguientes no los recorren.
        await h.migrator.query(
          `UPDATE "LeaseContract" SET "status" = 'ended' WHERE "id" = ANY($1::uuid[])`,
          [ids],
        );
      }, 900_000);
    }

    it("el generador no es vacuo: se ejercitaron cobros, gastos de las tres responsabilidades, borradores, exclusiones, emisiones, pagos con y sin caja, anulaciones, traspasos y retiros", () => {
      for (const branch of [
        "pay_partial",
        "settle_exclude_some",
        "settle_pay_transfer",
        "settle_pay_close",
        "expense_owner_201",
        "expense_agency_201",
        "expense_lessee_201",
      ]) {
        expect(stats[branch] ?? 0, `${branch} (${JSON.stringify(stats)})`).toBeGreaterThan(0);
      }
      const anyOf = (prefix: string): number =>
        Object.entries(stats)
          .filter(([key]) => key.startsWith(prefix))
          .reduce((total, [, n]) => total + n, 0);
      for (const prefix of [
        "settle_create_201",
        "settle_issue_200",
        "settle_void_200",
        "withdraw_",
        "transfer_",
        "reverse_payment_",
      ]) {
        expect(anyOf(prefix), `${prefix} (${JSON.stringify(stats)})`).toBeGreaterThan(0);
      }
    });

    it("el tenant B no cambio en ninguna corrida", async () => {
      expect(diffSnapshots(bBefore, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    });

    it("estadisticas de la corrida (PROP_STATS=1 las imprime)", () => {
      if (process.env.PROP_STATS === "1") {
        console.warn(JSON.stringify({ stats, samples: Object.fromEntries(samples) }, null, 1));
      }
      expect(Object.keys(stats).length).toBeGreaterThan(0);
    });

    // Las violaciones se juntan durante la corrida (para ver TODOS los contraejemplos de una vez) y se afirman aca, una prueba por regla.
    for (const category of CATEGORIES) {
      it(`${options.closingTitle} · ${category.title}`, () => {
        expect(findings.get(category.id) ?? []).toEqual([]);
      });
    }
    it(`${options.closingTitle} · sin violaciones fuera de las reglas conocidas`, () => {
      const known = new Set<string>(CATEGORIES.map((c) => c.id));
      expect([...findings.keys()].filter((id) => !known.has(id))).toEqual([]);
    });
  });
}

function surplusNegative(cov: CoverageCurrencyDto): boolean {
  return cov.surplus < 0;
}
