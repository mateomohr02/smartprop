import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import {
  enableManagement,
  seedActiveContract,
  type SeededContract,
} from "../integration/installments-fixtures.js";
import {
  seedCashAccount,
  setContractTerms,
} from "../integration/management-collections-fixtures.js";
import { dumpBook } from "./payments-dump.js";

/**
 * CONTRAEJEMPLOS MINIMOS de O-43 (D48: «el cobro que cancela una cuota ajusta su reparto por propietario para que la suma de los cobros
 * de esa cuota sea exactamente lo acreditado por el asiento A, sin residuos de 1 o 2 centavos en 2.2»), reducidos a mano a partir de lo que
 * encontro la propiedad aleatoria de cobranzas (GM4-10, hallazgos H1 y H2). Cada prueba cuenta la historia por la API y afirma lo que el
 * diseno promete: al cancelar la cuota, el `2.2` de cada propietario queda en 0 y la suma de los brutos de sus cobros es lo que acredito
 * el asiento A. Los controles (sin el factor que dispara el hallazgo) pasan; las dos pruebas de hallazgo fallan hasta que se corrijan.
 *
 * Los montos son de pocos centavos A PROPOSITO: es lo que hace visible el redondeo; con importes grandes el resultado es el mismo
 * (residuo de uno a cuatro centavos), solo que escondido en el medio de la cadena.
 */
const MGMT = "/api/v1/management";

describe("O-43 · contraejemplos minimos de GM4-10", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let cashId: string;

  beforeAll(async () => {
    h = await startAuthHarness();
    w = await prepareInventoryWorld(h);
    await enableManagement(h, "a");
    await enableManagement(h, "b");
    await h.migrator.query(`UPDATE "RefreshToken" SET "expiresAt" = '2035-01-01'`);
    cashId = await seedCashAccount(h, "a", { name: "Banco O-43" });
  }, 300_000);
  afterAll(async () => {
    await h?.close();
  });

  const q = async <T extends object>(sql: string, params: unknown[] = []): Promise<T[]> =>
    (await h.migrator.query(sql, params)).rows as T[];
  const owner = () => w.as("ownerA");

  /**
   * Contrato de UNA cuota (alquiler `rent`) con dos propietarios, donde el de menor `personId` (el primero del reparto por prefijos)
   * tiene `firstBp` y el otro el resto. Los ids son al azar: se resiembra hasta que el orden sea el pedido.
   */
  async function seedTwoOwners(rent: number, firstBp: number): Promise<SeededContract> {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const seeded = await seedActiveContract(h, {
        tenant: "a",
        startDate: "2026-06-01",
        endDate: "2026-06-30",
        baseRent: rent,
        first: "2026-06-01",
        shares: [firstBp, 10_000 - firstBp],
      });
      if (seeded.ownerIds[0]! < seeded.ownerIds[1]!) {
        await setContractTerms(h, seeded.id, { lateFeeDailyBp: 0, adminFeeBp: 0 });
        return seeded;
      }
      await h.migrator.query(`UPDATE "LeaseContract" SET "status" = 'ended' WHERE "id" = $1`, [
        seeded.id,
      ]);
    }
    throw new Error("no se pudo ordenar los propietarios");
  }

  async function issue(contract: SeededContract): Promise<void> {
    h.clock.set("2026-06-02T15:00:00Z");
    await generateInstallments({ sequelize: h.sequelize }, h.clock, { tenantIds: [h.seed.a.id] });
    const open = await q<{ n: string }>(
      `SELECT count(*)::text AS n FROM "Installment" WHERE "contractId" = $1 AND "status" = 'issued'`,
      [contract.id],
    );
    expect(open[0]!.n).toBe("1");
  }

  const pay = async (contract: SeededContract, amount: number): Promise<string> => {
    const res = await request(h.app)
      .post(`${MGMT}/payments`)
      .set(owner())
      .set(
        "Idempotency-Key",
        `o43-${contract.id}-${String(amount)}-${Math.random().toString(36).slice(2)}`,
      )
      .send({
        contractId: contract.id,
        cashAccountId: cashId,
        method: "bank_transfer",
        amount,
        receivedOn: "2026-06-02",
      });
    expect(res.status, res.text).toBe(201);
    return res.body.data.id as string;
  };

  /** 2.2 de cada propietario (en el orden del reparto) y lo que le acredito el asiento A a cada uno. */
  async function accrued(
    contract: SeededContract,
  ): Promise<{ balance22: bigint[]; credited: bigint[]; gross: bigint[] }> {
    const balance22: bigint[] = [];
    const credited: bigint[] = [];
    const gross: bigint[] = [];
    for (const ownerId of contract.ownerIds) {
      const [b] = await q<{ b: string }>(
        `SELECT COALESCE(sum(b."balance"),0)::text AS b FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
          WHERE a."code" = '2.2' AND a."personId" = $1`,
        [ownerId],
      );
      balance22.push(BigInt(b!.b));
      const [c] = await q<{ c: string }>(
        `SELECT COALESCE(sum(e."amount"),0)::text AS c FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId"
           JOIN "LedgerTransaction" t ON t."id" = e."transactionId"
          WHERE a."code" = '2.2' AND a."personId" = $1 AND e."direction" = 'credit' AND t."kind" = 'installment_issue'`,
        [ownerId],
      );
      credited.push(BigInt(c!.c));
      const [g] = await q<{ g: string }>(
        `SELECT COALESCE(sum(s."grossAmount"),0)::text AS g FROM "PaymentOwnerShare" s
          WHERE s."ownerPersonId" = $1 AND s."kind" = 'collection' AND s."voidedAt" IS NULL`,
        [ownerId],
      );
      gross.push(BigInt(g!.g));
    }
    return { balance22, credited, gross };
  }

  it("control: dos cobros de 5 de una cuota de 10 entre 33,33 % y 66,67 % cierran exacto (el ajuste de O-43 funciona)", async () => {
    const contract = await seedTwoOwners(10, 3_333);
    await issue(contract);
    await pay(contract, 5);
    await pay(contract, 5);
    const { balance22, credited, gross } = await accrued(contract);
    expect(credited).toEqual([3n, 7n]); // asiento A: floor(10 x 3333 / 10000) = 3 y el resto
    expect(gross, "los brutos de los cobros suman lo acreditado").toEqual([3n, 7n]);
    expect(balance22).toEqual([0n, 0n]);
  });

  it("control: tres cobros de 1 centavo de una cuota de 3 entre 50 % y 50 % cierran exacto", async () => {
    const contract = await seedTwoOwners(3, 5_000);
    await issue(contract);
    await pay(contract, 1);
    await pay(contract, 1);
    await pay(contract, 1);
    const { balance22 } = await accrued(contract);
    expect(balance22).toEqual([0n, 0n]);
  });

  it("H1 · tres cobros de 1 centavo de una cuota de 3 entre 91,52 % y 8,48 %: 2.2 deberia cerrar en 0 y queda +2 / -2 (el cierre se omite por dejar un bruto negativo)", async () => {
    const contract = await seedTwoOwners(3, 9_152);
    await issue(contract);
    await pay(contract, 1);
    await pay(contract, 1);
    await pay(contract, 1);
    expect(
      (
        await q<{ status: string; paid: string }>(
          `SELECT "status", "paidAmount"::text AS paid FROM "Installment" WHERE "contractId" = $1`,
          [contract.id],
        )
      )[0],
    ).toEqual({ status: "paid", paid: "3" });
    const { balance22, credited, gross } = await accrued(contract);
    expect(credited, "asiento A: floor(3 x 9152 / 10000) = 2 y el resto").toEqual([2n, 1n]);
    const book = await dumpBook(h, [contract.id]);
    expect(
      gross,
      `O-43: la suma de los cobros de la cuota es lo acreditado por el asiento A\n${book}`,
    ).toEqual(credited);
    expect(balance22, `O-43: sin residuos en 2.2\n${book}`).toEqual([0n, 0n]);
  });

  it("H2 · cobrar 5, cobrar 5 (cancela), revertir el primero y cobrar 5 de nuevo (cancela) en una cuota de 10 entre 33,33 % y 66,67 %: 2.2 deberia cerrar en 0 y queda -1 / +1 (el ajuste del cobro 2 no se descuenta)", async () => {
    const contract = await seedTwoOwners(10, 3_333);
    await issue(contract);
    const first = await pay(contract, 5);
    await pay(contract, 5);
    const undo = await request(h.app)
      .post(`${MGMT}/payments/${first}/reverse`)
      .set(owner())
      .send({ reasonCode: "wrong_amount" });
    expect(undo.status, undo.text).toBe(200);
    await pay(contract, 5);
    expect(
      (
        await q<{ status: string; paid: string }>(
          `SELECT "status", "paidAmount"::text AS paid FROM "Installment" WHERE "contractId" = $1`,
          [contract.id],
        )
      )[0],
    ).toEqual({ status: "paid", paid: "10" });
    const { balance22, credited, gross } = await accrued(contract);
    expect(credited).toEqual([3n, 7n]);
    // Los brutos de los cobros vigentes: se excluye el revertido (partes anuladas).
    const book = await dumpBook(h, [contract.id]);
    expect(
      gross,
      `O-43: la suma de los cobros VIGENTES de la cuota es lo acreditado por el asiento A\n${book}`,
    ).toEqual(credited);
    expect(balance22, `O-43: sin residuos en 2.2\n${book}`).toEqual([0n, 0n]);
  });
});
