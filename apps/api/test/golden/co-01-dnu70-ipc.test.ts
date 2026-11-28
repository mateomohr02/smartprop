import { RentAdjustmentDetailDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";

/**
 * CASO DE ORO CO-01 (D47.6, `docs/gestion-casos-de-oro.md`) · contrato DNU 70/2023 con IPC trimestral, de PUNTA A PUNTA: alta y
 * activacion por la API, indices cargados por el superadmin desde el backoffice, `adjustments-prepare`, aplicacion del ajuste por la
 * API, `installments-generate` y asiento A de cada cuota, al centavo, con el reloj de la prueba (sin esperas). Cubre FUN-16, FUN-17 y
 * FUN-18 y las ramas L15-03, L15-08, L15-09, L16-08, L16-10, L16-12 y L16-21.
 *
 * Todos los importes de abajo son los del documento (centavos), escritos a mano: NO se calculan con el codigo bajo prueba. Si el contador
 * cambia un supuesto, se corrige primero el documento y despues estos numeros. El cobro (asiento B) y los honorarios son del hito GM4: aca
 * se prueba hasta el devengamiento (asiento A) y el INV-06.
 */
const MGMT = "/api/v1/management";

/** Niveles ilustrativos del IPC (base 100 en noviembre de 2025), `valueE6`. */
const IPC: Record<string, number> = {
  "2025-11-01": 100_000_000,
  "2025-12-01": 102_500_000,
  "2026-01-01": 104_550_000,
  "2026-02-01": 106_118_000,
  "2026-03-01": 108_665_000,
  "2026-04-01": 110_947_000,
  "2026-05-01": 112_944_000,
};

const RENT_BASE = "40000000";
const RENT_AFTER_ADJUSTMENT_1 = 42_447_200; // 40.000.000 x 106.118.000 / 100.000.000 (encadenado; sumar variaciones daria 42.400.000)
const RENT_AFTER_ADJUSTMENT_2 = 45_177_600; // 42.447.200 x 112.944.000 / 106.118.000 = 40.000.000 x 112.944.000 / 100.000.000

describe("CO-01 · DNU 70/2023 con IPC trimestral: ajustes encadenados, de punta a punta", () => {
  let g: GoldenWorld;
  let contractId: string;
  let owner: string;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  const owner_ = () => g.as("ownerA");

  beforeAll(async () => {
    g = await startGoldenWorld();
    g.at("2026-01-02T15:00:00Z");
    ({ contractId, ownerPersonId: owner } = await g.createActiveLease({
      ownerName: "García",
      lesseeName: "Inquilina Pérez",
      contract: {
        regime: "dnu70_2023",
        startDate: "2026-01-01",
        endDate: "2027-12-31",
        baseRentAmount: 40_000_000,
        indexType: "ipc",
        adjustEveryMonths: 3,
        adminFeeBp: 500,
      },
    }));
    await g.seedTenantB();
    bBefore = await g.snapshotB();
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  const periods = async () =>
    (await g.installments(contractId)).map((i) => [i.periodMonth, i.total, i.status]);
  const adjustments = () =>
    g.q<{
      id: string;
      effectivePeriod: string;
      status: string;
      previousAmount: string;
      newAmount: string | null;
      startIndexE6: string | null;
      endIndexE6: string | null;
    }>(
      `SELECT "id", to_char("effectivePeriod",'YYYY-MM-DD') AS "effectivePeriod", "status", "previousAmount"::text AS "previousAmount",
              "newAmount"::text AS "newAmount", "startIndexE6"::text AS "startIndexE6", "endIndexE6"::text AS "endIndexE6"
         FROM "RentAdjustment" WHERE "contractId" = $1 ORDER BY "effectivePeriod"`,
      [contractId],
    );
  const currentRent = async () =>
    (
      await g.q<{ rent: string }>(
        `SELECT "currentRentAmount"::text AS rent FROM "LeaseContract" WHERE "id" = $1`,
        [contractId],
      )
    )[0]!.rent;
  const ledgerTransactions = async () =>
    Number(
      (
        await g.q<{ n: string }>(
          `SELECT count(*)::text AS n FROM "LedgerTransaction" WHERE "tenantId" = $1`,
          [g.h.seed.a.id],
        )
      )[0]!.n,
    );
  const load = async (date: string) => {
    const res = await g.loadIndex("ipc", date, IPC[date]!);
    expect(res.status, `${date}: ${res.text}`).toBe(200);
    expect(res.body.data).toMatchObject({ source: "manual", valueE6: IPC[date] });
  };

  it("enero a marzo: las tres cuotas salen al empezar cada mes local con el alquiler base y su asiento A (sin ajuste todavia)", async () => {
    for (const [iso, expected] of [
      ["2026-01-02T15:00:00Z", 1],
      ["2026-02-01T15:00:00Z", 2],
      ["2026-03-01T15:00:00Z", 3],
    ] as const) {
      g.at(iso);
      const summary = await g.generate();
      expect(summary.contractErrors + summary.tenantErrors).toBe(0);
      expect(await g.installments(contractId)).toHaveLength(expected);
    }
    expect(await periods()).toEqual([
      ["2026-01-01", RENT_BASE, "issued"],
      ["2026-02-01", RENT_BASE, "issued"],
      ["2026-03-01", RENT_BASE, "issued"],
    ]);
    const [jan] = await g.installments(contractId);
    expect(jan!.dueDate).toBe("2026-01-10");
    expect(await g.entries(jan!.issueTransactionId!)).toEqual([
      { code: "1.4", direction: "debit", amount: RENT_BASE, personId: null, contractId },
      { code: "2.2", direction: "credit", amount: RENT_BASE, personId: owner, contractId: null },
    ]);
  });

  it("L16-08 y L15-08: falta el nivel de febrero 2026 -> el ajuste de abril queda `pending_index` SIN monto y la cuota de abril no se genera", async () => {
    g.at("2026-03-02T15:00:00Z");
    for (const date of ["2025-11-01", "2025-12-01", "2026-01-01", "2026-03-01"]) await load(date);
    g.at("2026-03-05T15:00:00Z");
    const prepared = await g.prepare();
    expect(prepared).toMatchObject({ created: 1, contractErrors: 0, tenantErrors: 0 });
    expect(await adjustments()).toEqual([
      expect.objectContaining({
        effectivePeriod: "2026-04-01",
        status: "pending_index",
        previousAmount: RENT_BASE,
        newAmount: null,
      }),
    ]);

    g.at("2026-04-01T15:00:00Z");
    const generated = await g.generate();
    expect(generated.blocked).toBe(1);
    expect(await g.installments(contractId), "la cuota de abril espera su ajuste").toHaveLength(3);
    expect(await currentRent()).toBe(RENT_BASE);
  });

  it("L16-10 y L16-12 (ajuste 1): al cargar febrero a mano pasa a `proposed` con 42.447.200 (no 42.400.000) y al confirmarlo el alquiler vigente es ese", async () => {
    g.at("2026-04-02T15:00:00Z");
    await load("2026-02-01");
    const prepared = await g.prepare();
    expect(prepared.promoted).toBe(1);
    const [adjustment] = await adjustments();
    expect(adjustment).toMatchObject({
      effectivePeriod: "2026-04-01",
      status: "proposed",
      previousAmount: RENT_BASE,
      newAmount: String(RENT_AFTER_ADJUSTMENT_1),
      startIndexE6: "100000000",
      endIndexE6: "106118000",
    });
    expect(adjustment!.newAmount).not.toBe("42400000");

    const preview = await request(g.app).get(`${MGMT}/adjustments/${adjustment!.id}`).set(owner_());
    expect(preview.status, preview.text).toBe(200);
    expect(preview.body.data).toMatchObject({
      newAmount: RENT_AFTER_ADJUSTMENT_1,
      factorE6: 1_061_180,
    });

    const applied = await request(g.app)
      .post(`${MGMT}/adjustments/${adjustment!.id}/apply`)
      .set(owner_())
      .send({ expectedStartIndexE6: 100_000_000, expectedEndIndexE6: 106_118_000 });
    expect(applied.status, applied.text).toBe(200);
    expect(RentAdjustmentDetailDtoSchema.parse(applied.body.data)).toMatchObject({
      status: "applied",
      source: "index",
      previousAmount: 40_000_000,
      newAmount: RENT_AFTER_ADJUSTMENT_1,
    });
    expect(
      await currentRent(),
      "INV-09: el alquiler vigente es el del ultimo ajuste aplicado",
    ).toBe(String(RENT_AFTER_ADJUSTMENT_1));
  });

  it("L15-09: la cuota de abril sale con 42.447.200 y su asiento A es 1.4 contra 2.2 del propietario, al centavo", async () => {
    const summary = await g.generate();
    expect(summary).toMatchObject({ issued: 1, blocked: 0, contractErrors: 0 });
    const april = (await g.installments(contractId))[3]!;
    expect(april).toMatchObject({
      periodMonth: "2026-04-01",
      dueDate: "2026-04-10",
      status: "issued",
      total: String(RENT_AFTER_ADJUSTMENT_1),
    });
    expect(await g.entries(april.issueTransactionId!)).toEqual([
      { code: "1.4", direction: "debit", amount: "42447200", personId: null, contractId },
      { code: "2.2", direction: "credit", amount: "42447200", personId: owner, contractId: null },
    ]);
  });

  it("junio y julio: el ajuste 2 se encadena (45.177.600) y la cuota de julio sale con ese alquiler; mayo y junio, con el de abril", async () => {
    g.at("2026-05-01T15:00:00Z");
    await g.generate();
    g.at("2026-05-02T15:00:00Z");
    await load("2026-04-01");
    await load("2026-05-01");
    g.at("2026-06-01T15:00:00Z");
    await g.generate();
    g.at("2026-06-02T15:00:00Z");
    const prepared = await g.prepare();
    expect(prepared).toMatchObject({ created: 1, contractErrors: 0 });
    const second = (await adjustments())[1]!;
    expect(second).toMatchObject({
      effectivePeriod: "2026-07-01",
      status: "proposed",
      previousAmount: String(RENT_AFTER_ADJUSTMENT_1),
      newAmount: String(RENT_AFTER_ADJUSTMENT_2),
      startIndexE6: "106118000",
      endIndexE6: "112944000",
    });
    const applied = await request(g.app)
      .post(`${MGMT}/adjustments/${second.id}/apply`)
      .set(owner_())
      .send({ expectedStartIndexE6: 106_118_000, expectedEndIndexE6: 112_944_000 });
    expect(applied.status, applied.text).toBe(200);
    expect(await currentRent()).toBe(String(RENT_AFTER_ADJUSTMENT_2));

    g.at("2026-07-01T15:00:00Z");
    expect(await g.generate()).toMatchObject({ issued: 1, blocked: 0, contractErrors: 0 });
    const all = await g.installments(contractId);
    expect(all.map((i) => [i.periodMonth, i.total])).toEqual([
      ["2026-01-01", "40000000"],
      ["2026-02-01", "40000000"],
      ["2026-03-01", "40000000"],
      ["2026-04-01", "42447200"],
      ["2026-05-01", "42447200"],
      ["2026-06-01", "42447200"],
      ["2026-07-01", "45177600"],
    ]);
    expect(await g.entries(all[6]!.issueTransactionId!)).toEqual([
      { code: "1.4", direction: "debit", amount: "45177600", personId: null, contractId },
      { code: "2.2", direction: "credit", amount: "45177600", personId: owner, contractId: null },
    ]);
  });

  it("INV-06: con todas las cuotas emitidas y sin cobros, 1.4 = 2.2 = 292.519.200 (3 x 40.000.000 + 3 x 42.447.200 + 45.177.600); cada asiento cuadra", async () => {
    const expected = 120_000_000n + 127_341_600n + 45_177_600n;
    expect(expected).toBe(292_519_200n);
    expect(await g.balance("a", "1.4", { contractId })).toBe(expected);
    expect(-(await g.balance("a", "2.2", { personId: owner }))).toBe(expected);
    const unbalanced = await g.q<{ id: string }>(
      `SELECT t."id" FROM "LedgerTransaction" t JOIN "LedgerEntry" e ON e."transactionId" = t."id"
        WHERE t."tenantId" = $1 GROUP BY t."id"
       HAVING sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END) <> 0`,
      [g.h.seed.a.id],
    );
    expect(unbalanced).toEqual([]);
  });

  it("idempotente: repetir los jobs el mismo dia no agrega cuotas, ajustes ni asientos", async () => {
    const before = {
      installments: (await g.installments(contractId)).length,
      adjustments: (await adjustments()).length,
      transactions: await ledgerTransactions(),
    };
    const generated = await g.generate();
    const prepared = await g.prepare();
    expect(generated.issued + generated.discarded + generated.ended).toBe(0);
    expect(prepared.created + prepared.promoted).toBe(0);
    expect((await g.installments(contractId)).length).toBe(before.installments);
    expect((await adjustments()).length).toBe(before.adjustments);
    expect(await ledgerTransactions()).toBe(before.transactions);
  });

  it("el tenant B no cambio en todo el recorrido (su contrato sembrado no genero cuotas ni ajustes)", async () => {
    await g.expectBUnchanged(bBefore);
  });
});
