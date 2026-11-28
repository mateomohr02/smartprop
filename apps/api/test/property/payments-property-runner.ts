import { randomUUID } from "node:crypto";
import {
  ContractDebtDtoSchema,
  LeasePaymentDtoSchema,
  type ContractDebtDto,
} from "@smartprop/shared";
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
 * PROPIEDADES DE COBRANZAS (GM4-10, D47, D48) sobre Postgres real (rol `app`, RLS y disparadores reales), la API y los jobs reales, con
 * un reloj de prueba y semillas fijas. Por cada semilla se arma un tenant con 1 a 3 contratos (1 a 3 propietarios con porcentajes al azar,
 * descuentos, expensas, servicios y cargos fijos, punitorios al propietario o a la inmobiliaria, honorarios sobre el alquiler o sobre
 * todo lo cobrado) y se recorre una secuencia aleatoria de operaciones: pasan los dias (el job emite cuotas), se cobran montos parciales,
 * totales, de centavos y de punitorios, se rechazan cobros de mas, se repiten cobros con la misma clave, se revierten cobros (en o fuera
 * de orden), se anulan cuotas sin cobros y se cobra y revierte en el acto. Despues de cada tres operaciones y al final se verifica contra
 * la base (como `migrator`), con un calculo hecho a partir del documento y no con las funciones del codigo:
 *
 *  - INV-05  Σ netos de los propietarios + honorarios + punitorios de la inmobiliaria = monto del cobro;
 *  - INV-10  `Installment.paidAmount` = Σ imputaciones a lineas de cobros vigentes, `0 <= cobrado <= total` y el estado deriva de eso;
 *  - INV-11  Σ imputaciones de un cobro = su monto (y capital + punitorios = monto);
 *  - INV-13  honorarios acumulados de un propietario = redondeo(base cobrada acumulada x bp / 10000), en uno o en varios pagos;
 *  - O-43    con todas las cuotas canceladas, `1.4` y el `2.2` de cada propietario quedan EXACTAMENTE en 0 (con descuentos y varios propietarios);
 *  - cobrar y revertir en el acto deja el libro, las cuotas y los honorarios como estaban; los recibos no tienen saltos; la cobertura de
 *    terceros cuadra; las cuentas corrientes coinciden con el libro.
 *
 * Reproducir una falla: el nombre de cada prueba lleva su semilla; el generador es deterministico y el reloj es falso. NO se debilita una
 * propiedad para que pase: un contraejemplo es un hallazgo.
 */
const MGMT = "/api/v1/management";
const OPS_PER_SEED = 32;
const CHECK_EVERY = 3;
const START = "2026-06-02T15:00:00Z";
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

interface PayRecord {
  id: string;
  contractId: string;
  key: string;
  body: object;
  reversed: boolean;
  /** Se puede repetir con la misma clave y el mismo cuerpo (los cobros del `pay_and_revert` no). */
  retryable: boolean;
}

export interface PaymentsPropertyOptions {
  title: string;
  seeds: readonly number[];
  /**
   * `latest`: solo se revierte el ULTIMO cobro vigente de cada contrato (la cadena nunca queda fuera de orden).
   * `any`: se revierte cualquier cobro vigente (decision O-50: puede ser uno del medio de la cadena).
   */
  reverseMode: "latest" | "any";
  /** Titulo de la prueba que afirma O-43 al final (cada archivo cita su hallazgo). */
  closingTitle: string;
}

export function registerPaymentsProperty(options: PaymentsPropertyOptions): void {
  const { seeds: SEEDS, reverseMode } = options;
  const findings: string[] = [];
  describe(options.title, () => {
    let h: AuthHarness;
    let w: InventoryWorld;
    let bBefore: Awaited<ReturnType<typeof snapshotTenant>>;

    beforeAll(async () => {
      h = await startAuthHarness();
      w = await prepareInventoryWorld(h);
      await enableManagement(h, "a");
      await enableManagement(h, "b");
      await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
      // El contrato de B existe y NO debe cambiar: los jobs se corren acotados a A y los cobros salen de A.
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

    async function balancesSnapshot(): Promise<Record<string, string>> {
      const rows = await q<{ accountId: string; balance: string }>(
        `SELECT "accountId", "balance"::text AS balance FROM "LedgerBalance" WHERE "tenantId" = $1`,
        [h.seed.a.id],
      );
      // Una cuenta nueva con saldo 0 (la crea el cobro) no cuenta como un cambio del libro.
      return Object.fromEntries(
        rows.filter((r) => r.balance !== "0").map((r) => [r.accountId, r.balance]),
      );
    }

    async function contractState(contractIds: string[]): Promise<unknown> {
      return {
        installments: await q(
          `SELECT "id","status","paidAmount"::text AS "paidAmount","lateFeeUnpaid"::text AS "lateFeeUnpaid",
                to_char("interestFromDate",'YYYY-MM-DD') AS "interestFromDate"
           FROM "Installment" WHERE "contractId" = ANY($1::uuid[]) ORDER BY "id"`,
          [contractIds],
        ),
        balances: await balancesSnapshot(),
        fees: await q(
          `SELECT s."ownerPersonId", sum(s."feeAmount")::text AS fee FROM "PaymentOwnerShare" s JOIN "LeasePayment" p ON p."id" = s."paymentId"
          WHERE p."contractId" = ANY($1::uuid[]) AND s."voidedAt" IS NULL GROUP BY 1 ORDER BY 1`,
          [contractIds],
        ),
      };
    }

    for (const seed of SEEDS) {
      it(`seed ${String(seed)} · los invariantes se sostienen tras ${String(OPS_PER_SEED)} operaciones aleatorias`, async () => {
        const prng = createPrng(seed);
        let now = Date.parse(START);
        h.clock.set(new Date(now).toISOString());
        const today = (): string => new Date(now).toISOString().slice(0, 10);
        const setNow = (): void => h.clock.set(new Date(now).toISOString());

        const cashId = await seedCashAccount(h, "a", { name: `Banco seed ${String(seed)}` });
        const baseline = {
          fees: BigInt(
            (
              await q<{ b: string }>(
                `SELECT COALESCE(sum(b."balance"),0)::text AS b FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
                WHERE b."tenantId" = $1 AND a."code" = '2.7' AND b."currency" = 'ARS'`,
                [h.seed.a.id],
              )
            )[0]!.b,
          ),
          agency: BigInt(
            (
              await q<{ b: string }>(
                `SELECT COALESCE(sum(b."balance"),0)::text AS b FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
                WHERE b."tenantId" = $1 AND a."code" = '4.4' AND b."currency" = 'ARS'`,
                [h.seed.a.id],
              )
            )[0]!.b,
          ),
        };

        // Contratos de la semilla. El primero siempre tiene 2 o 3 propietarios y un descuento (el caso dificil de O-43).
        const contracts: TrackedContract[] = [];
        for (let index = 0; index < prng.int(1, 3); index += 1) {
          const hard = index === 0;
          const baseRent = prng.int(100_000, 90_000_000);
          const start = prng.pick(["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"]);
          const templates: Parameters<typeof seedActiveContract>[1]["templates"] = [
            ...(prng.chance(0.5)
              ? [
                  {
                    kind: "expenses" as const,
                    description: "Expensas",
                    amount: prng.int(1_000, 4_000_000),
                    fromPeriod: start,
                  },
                ]
              : []),
            ...(hard || prng.chance(0.35)
              ? [
                  {
                    kind: "discount" as const,
                    description: "Bonificacion",
                    amount: prng.int(1_000, Math.max(1_001, Math.floor(baseRent / 2))),
                    fromPeriod: start,
                  },
                ]
              : []),
            ...(prng.chance(0.3)
              ? [
                  {
                    kind: "utilities" as const,
                    description: "Servicio",
                    amount: prng.int(1_000, 900_000),
                    fromPeriod: start,
                  },
                ]
              : []),
            ...(prng.chance(0.2)
              ? [
                  {
                    kind: "charge" as const,
                    description: "Cargo",
                    amount: prng.int(1_000, 500_000),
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
            shares: shares(prng, hard ? prng.int(2, 3) : prng.int(1, 3)),
            templates,
          });
          const terms = {
            lateFeeDailyBp: prng.pick([0, 5, 10, 10, 25, 100]),
            lateFeeDestination: prng.pick(["agency", "owner"] as const),
            adminFeeBp: prng.pick([0, 300, 600, 600, 999, 1_500]),
            adminFeeBase: prng.pick(["rent", "owner_collected"] as const),
          };
          await setContractTerms(h, seeded.id, terms);
          contracts.push({
            id: seeded.id,
            ownerIds: seeded.ownerIds,
            adminFeeBp: terms.adminFeeBp,
            adminFeeBase: terms.adminFeeBase,
            lateFeeDestination: terms.lateFeeDestination,
          });
        }
        const ids = contracts.map((c) => c.id);
        const generate = async (): Promise<void> => {
          const out = await generateInstallments({ sequelize: h.sequelize }, h.clock, {
            tenantIds: [h.seed.a.id],
          });
          expect(out.contractErrors + out.tenantErrors, "installments-generate").toBe(0);
        };
        await generate();

        const log: PayRecord[] = [];
        const history: string[] = [];
        const looseFees = new Set<string>();
        const book = async (label: string): Promise<void> => {
          try {
            const violations = await checkBook(h, {
              tenantId: h.seed.a.id,
              contracts,
              cashAccountId: cashId,
              baseline,
              looseFees,
              label,
              closing: "collect",
            });
            for (const violation of violations) {
              if (!findings.includes(violation)) findings.push(violation);
            }
          } catch (error) {
            const text = error instanceof Error ? error.message : String(error);
            throw new Error(
              `${text}\nHistorial:\n${history.join("\n")}\nLibro:\n${await dumpBook(h, ids)}`,
              { cause: error },
            );
          }
        };
        const footprint = async () => ({
          payments: (
            await q<{ n: string }>(
              `SELECT count(*)::text AS n FROM "LeasePayment" WHERE "contractId" = ANY($1::uuid[])`,
              [ids],
            )
          )[0]!.n,
          tx: (
            await q<{ n: string }>(
              `SELECT count(*)::text AS n FROM "LedgerTransaction" WHERE "tenantId" = $1`,
              [h.seed.a.id],
            )
          )[0]!.n,
          receipts: (
            await q<{ n: string }>(
              `SELECT count(*)::text AS n FROM "Receipt" WHERE "tenantId" = $1`,
              [h.seed.a.id],
            )
          )[0]!.n,
        });

        const debtOf = async (contractId: string): Promise<ContractDebtDto> => {
          const res = await request(h.app)
            .get(`${MGMT}/contracts/${contractId}/debt?asOf=${today()}`)
            .set(owner());
          expect(res.status, res.text).toBe(200);
          return ContractDebtDtoSchema.parse(res.body.data);
        };
        const payBody = (contractId: string, amount: number): object => ({
          contractId,
          cashAccountId: cashId,
          method: prng.pick(["bank_transfer", "bank_transfer", "check", "other"]),
          amount,
          receivedOn: today(),
        });
        const post = (body: object, key: string) =>
          request(h.app)
            .post(`${MGMT}/payments`)
            .set(owner())
            .set("Idempotency-Key", key)
            .send(body);
        const reverseReq = (id: string) =>
          request(h.app)
            .post(`${MGMT}/payments/${id}/reverse`)
            .set(owner())
            .send({
              reasonCode: prng.pick([
                "wrong_amount",
                "wrong_account",
                "duplicate",
                "entered_in_error",
                "other",
              ]),
            });

        /** Cobra un monto elegido sobre la deuda de un contrato al azar; `null` si no hay deuda. */
        async function payOnce(label: string): Promise<PayRecord | null> {
          const contract = prng.pick(contracts);
          const debt = await debtOf(contract.id);
          if (debt.totalDue === 0) return null;
          const kind = prng.weighted({
            partial: 45,
            oldest: 15,
            everything: 10,
            cents: 10,
            lateFeeOnly: 10,
            oneShort: 10,
          });
          const first = debt.installments[0]!;
          let amount: number;
          switch (kind) {
            case "partial":
              amount = prng.int(1, debt.totalDue);
              break;
            case "oldest":
              amount = first.totalDue;
              break;
            case "everything":
              amount = debt.totalDue;
              break;
            case "cents":
              amount = Math.min(prng.int(1, 5), debt.totalDue);
              break;
            case "lateFeeOnly":
              amount = first.lateFeeDue > 0 ? Math.min(first.lateFeeDue, debt.totalDue) : 1;
              break;
            default:
              amount = Math.max(1, debt.totalDue - 1);
          }
          hit(`pay_${kind}`);
          const body = payBody(contract.id, amount);
          const key = `prop-${randomUUID()}`;
          const res = await post(body, key);
          expect(
            res.status,
            `${label} cobro ${String(amount)} de ${String(debt.totalDue)}: ${res.text}`,
          ).toBe(201);
          const dto = LeasePaymentDtoSchema.parse(res.body.data);
          const record: PayRecord = {
            id: dto.id,
            contractId: contract.id,
            key,
            body,
            reversed: false,
            retryable: true,
          };
          history.push(
            `pay ${String(amount)} (${kind}) c${String(contracts.indexOf(contract))} el ${today()} -> late ${String(dto.lateFeeAmount)} cap ${String(dto.principalAmount)} [${dto.id.slice(0, 6)}]`,
          );
          log.push(record);
          if (dto.ownerShares.length > 1) hit("pay_multi_owner");
          if (dto.lateFeeAmount > 0) hit("pay_with_late_fee");
          return record;
        }

        for (let step = 1; step <= OPS_PER_SEED; step += 1) {
          const op = prng.weighted({
            advance: 10,
            pay: 36,
            pay_over: 6,
            retry: 6,
            reverse: 12,
            pay_and_revert: 10,
            void_installment: 4,
            pay_all: 6,
          });
          const label = `seed ${String(seed)} paso ${String(step)} (${op})`;
          if (op === "advance") {
            now += prng.int(1, 9) * DAY_MS;
            setNow();
            await generate();
            hit("advance");
          } else if (op === "pay") {
            await payOnce(label);
          } else if (op === "pay_all") {
            // Cancela todo lo que debe un contrato: las cuotas con descuentos y varios propietarios cierran su reparto (O-43).
            const contract = prng.pick(contracts);
            const debt = await debtOf(contract.id);
            if (debt.totalDue === 0) continue;
            const body = payBody(contract.id, debt.totalDue);
            const key = `prop-${randomUUID()}`;
            const res = await post(body, key);
            expect(res.status, `${label}: ${res.text}`).toBe(201);
            log.push({
              id: res.body.data.id as string,
              contractId: contract.id,
              key,
              body,
              reversed: false,
              retryable: true,
            });
            history.push(
              `pay_all ${String(debt.totalDue)} c${String(contracts.indexOf(contract))} el ${today()} [${String(res.body.data.id).slice(0, 6)}]`,
            );
            hit("pay_all");
          } else if (op === "pay_over") {
            const contract = prng.pick(contracts);
            const debt = await debtOf(contract.id);
            const before = await footprint();
            const res = await post(
              payBody(contract.id, debt.totalDue + prng.int(1, 1_000)),
              `prop-${randomUUID()}`,
            );
            if (debt.totalDue === 0) {
              expect([409, 422], `${label}: ${res.text}`).toContain(res.status);
            } else {
              expect(res.status, `${label}: ${res.text}`).toBe(422);
              expect(res.body.code).toBe("PAYMENT_EXCEEDS_DEBT");
            }
            expect(await footprint(), `${label}: un rechazo no escribe nada`).toEqual(before);
            hit("pay_over_rejected");
          } else if (op === "retry") {
            const last = log.filter((p) => p.retryable).at(-1);
            if (!last) continue;
            const before = await footprint();
            const res = await post(last.body, last.key);
            if (last.reversed) {
              // El cobro ya se revirtio: el reintento con la misma clave devuelve ese mismo cobro, nunca crea otro.
              expect(res.status, `${label}: ${res.text}`).toBe(200);
            } else {
              expect(res.status, `${label}: ${res.text}`).toBe(200);
            }
            expect(res.body.data.id).toBe(last.id);
            expect(await footprint(), `${label}: el reintento no escribe nada`).toEqual(before);
            hit("retry");
          } else if (op === "reverse") {
            const open = log.filter((p) => !p.reversed);
            if (open.length === 0) continue;
            const candidates =
              reverseMode === "any"
                ? open
                : contracts.flatMap((c) => open.filter((p) => p.contractId === c.id).slice(-1));
            const target = prng.pick(candidates);
            const latest = open.filter((p) => p.contractId === target.contractId).at(-1)!;
            const res = await reverseReq(target.id);
            expect(res.status, `${label}: ${res.text}`).toBe(200);
            target.reversed = true;
            history.push(
              `reverse [${target.id.slice(0, 6)}] c${String(contracts.indexOf(contracts.find((c) => c.id === target.contractId)!))} el ${today()}`,
            );
            if (latest.id !== target.id) {
              looseFees.add(target.contractId);
              hit("reverse_out_of_order");
            } else {
              hit("reverse_latest");
            }
          } else if (op === "pay_and_revert") {
            const contract = prng.pick(contracts);
            const debt = await debtOf(contract.id);
            if (debt.totalDue === 0) continue;
            const before = await contractState(ids);
            const amount = prng.int(1, debt.totalDue);
            const res = await post(payBody(contract.id, amount), `prop-${randomUUID()}`);
            expect(res.status, `${label}: ${res.text}`).toBe(201);
            const undo = await reverseReq(res.body.data.id as string);
            expect(undo.status, `${label}: ${undo.text}`).toBe(200);
            log.push({
              id: res.body.data.id as string,
              contractId: contract.id,
              key: "-",
              body: {},
              reversed: true,
              retryable: false,
            });
            history.push(
              `pay_and_revert ${String(amount)} c${String(contracts.indexOf(contract))} el ${today()}`,
            );
            expect(
              await contractState(ids),
              `${label}: cobrar y revertir en el acto deja el libro como estaba`,
            ).toEqual(before);
            hit("pay_and_revert");
          } else {
            const row = (
              await q<{ id: string }>(
                `SELECT i."id" FROM "Installment" i
                WHERE i."contractId" = ANY($1::uuid[]) AND i."status" = 'issued' AND i."issuedAt" IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM "PaymentAllocation" a JOIN "LeasePayment" p ON p."id" = a."paymentId"
                                   WHERE a."installmentId" = i."id" AND p."status" = 'posted')
                ORDER BY i."id" LIMIT 1 OFFSET $2`,
                [ids, prng.int(0, 3)],
              )
            )[0];
            if (!row) continue;
            const res = await request(h.app)
              .post(`${MGMT}/installments/${row.id}/void`)
              .set(owner())
              .send({ reasonCode: "entered_in_error" });
            expect(res.status, `${label}: ${res.text}`).toBe(200);
            hit("void_installment");
          }
          if (step % CHECK_EVERY === 0) await book(label);
        }
        await book(`seed ${String(seed)} final`);

        // Cierre: se cobra todo lo que quede (cierra el reparto de cada cuota, O-43) y las cuentas corrientes coinciden con el libro.
        for (const contract of contracts) {
          const debt = await debtOf(contract.id);
          if (debt.totalDue > 0) {
            const res = await post(payBody(contract.id, debt.totalDue), `prop-${randomUUID()}`);
            expect(res.status, `cierre: ${res.text}`).toBe(201);
          }
        }
        await book(`seed ${String(seed)} tras cobrar todo`);
        for (const contract of contracts) {
          const lessee = await request(h.app)
            .get(`${MGMT}/ledger/statements/lessee/${contract.id}`)
            .set(owner());
          expect(lessee.status, lessee.text).toBe(200);
          expect(lessee.body.data.balanceDue, `cuenta corriente del inquilino ${contract.id}`).toBe(
            0,
          );
          for (const ownerId of contract.ownerIds) {
            const statement = await request(h.app)
              .get(`${MGMT}/ledger/statements/owner/${ownerId}?currency=ARS`)
              .set(owner());
            expect(statement.status, statement.text).toBe(200);
            const [b21] = await q<{ b: string }>(
              `SELECT COALESCE(sum(b."balance"),0)::text AS b FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
              WHERE a."code" = '2.1' AND a."personId" = $1 AND b."currency" = 'ARS'`,
              [ownerId],
            );
            expect(
              String(statement.body.data.payable),
              `cuenta corriente del propietario ${ownerId}`,
            ).toBe(b21!.b);
          }
        }
        const closed = await q<{ owners: string; discounts: string }>(
          `SELECT (SELECT count(*) FROM "LeaseContractOwner" o WHERE o."contractId" = i."contractId")::text AS owners,
                (SELECT count(*) FROM "InstallmentLine" l WHERE l."installmentId" = i."id" AND l."kind" = 'discount')::text AS discounts
           FROM "Installment" i WHERE i."contractId" = ANY($1::uuid[]) AND i."status" = 'paid'`,
          [ids],
        );
        for (const row of closed) {
          if (Number(row.owners) > 1 && Number(row.discounts) > 0)
            hit("closed_multi_owner_discount");
        }
        expect(
          diffSnapshots(bBefore, await snapshotTenant(h.migrator, h.seed.b.id)),
          `seed ${String(seed)}: B no cambia`,
        ).toEqual([]);
      }, 600_000);
    }

    it("el generador no es vacuo: se ejercitaron cobros parciales, de centavos y de punitorios, rechazos, reintentos, reversas y anulaciones", () => {
      for (const branch of [
        "advance",
        "pay_partial",
        "pay_oldest",
        "pay_everything",
        "pay_cents",
        "pay_with_late_fee",
        "pay_multi_owner",
        "pay_all",
        "pay_over_rejected",
        "retry",
        "reverse_latest",
        ...(reverseMode === "any" ? ["reverse_out_of_order"] : []),
        "pay_and_revert",
        "void_installment",
        "closed_multi_owner_discount",
      ]) {
        expect(stats[branch] ?? 0, `${branch} (${JSON.stringify(stats)})`).toBeGreaterThan(0);
      }
    });

    it("el tenant B no cambio en ninguna corrida", async () => {
      expect(diffSnapshots(bBefore, await snapshotTenant(h.migrator, h.seed.b.id))).toEqual([]);
    });

    it(options.closingTitle, () => {
      // O-43 se junta durante la corrida (para ver TODOS los contraejemplos de una vez) y se afirma aca.
      expect(findings).toEqual([]);
    });
  });
}
