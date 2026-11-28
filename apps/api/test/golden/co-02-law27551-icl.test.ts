import { RentAdjustmentDetailDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";

/**
 * CASO DE ORO CO-02 (D47.6, `docs/gestion-casos-de-oro.md`) · contrato Ley 27.551 con ICL anual, de PUNTA A PUNTA: validacion del
 * regimen (L14-06), alta y activacion por la API, catch-up de once cuotas tras una caida larga del job, indice del dia del ajuste que
 * todavia no existe (el ajuste espera sin monto y la cuota de marzo de 2027 tampoco sale), carga manual del superadmin, aplicacion por la
 * API, cuota ajustada con su asiento A al centavo, y la ausencia del ajuste de 2028 (cae fuera del plazo). Cubre FUN-16, FUN-17 y FUN-18
 * y las ramas L14-06, L15-08, L15-12, L16-07, L16-08, L16-10, L16-12 y L16-21.
 *
 * Los importes (centavos) son los del documento, escritos a mano: NO se calculan con el codigo bajo prueba.
 */
const MGMT = "/api/v1/management";
const ICL_START = 8_123_456; // 2026-03-01
const ICL_END = 9_876_543; // 2027-03-01
const RENT_BASE = "35000000";
const RENT_ADJUSTED = 42_553_195; // redondeo(35.000.000 x 9.876.543 / 8.123.456)

describe("CO-02 · Ley 27.551 con ICL anual: un ajuste al ano, al centavo, de punta a punta", () => {
  let g: GoldenWorld;
  let contractId: string;
  let owner: string;
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  const ownerA = () => g.as("ownerA");

  beforeAll(async () => {
    g = await startGoldenWorld();
    g.at("2026-03-02T15:00:00Z");
    ({ contractId, ownerPersonId: owner } = await g.createActiveLease({
      ownerName: "López",
      lesseeName: "Inquilino Gómez",
      contract: {
        regime: "law27551",
        startDate: "2026-03-01",
        endDate: "2028-02-29",
        baseRentAmount: 35_000_000,
        indexType: "icl",
        adjustEveryMonths: 12,
        adminFeeBp: 600,
      },
    }));
    await g.seedTenantB();
    bBefore = await g.snapshotB();
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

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
  const status = async () =>
    (
      await g.q<{ status: string; rent: string }>(
        `SELECT "status", "currentRentAmount"::text AS rent FROM "LeaseContract" WHERE "id" = $1`,
        [contractId],
      )
    )[0]!;

  it("L14-06: un contrato `law27551` con IPC o con periodicidad distinta de 12 da 422 LEASE_REGIME_MISMATCH; el mismo con `dnu70_2023` e IPC es valido", async () => {
    // Un inmueble con titular y un inquilino aparte, para no chocar con el contrato activo del caso.
    const person = async (name: string, role: string) =>
      (await g.iw.post("ownerA", `${MGMT}/people`, { kind: "natural", name, roles: [role] })).body
        .data.id as string;
    const lesseeId = await person("Inquilino Validacion", "lessee");
    const propertyId = await g.iw.createProperty("ownerA");
    await g.iw
      .put("ownerA", `${MGMT}/properties/${propertyId}/owners`, {
        owners: [{ personId: await person("Titular Validacion", "owner"), shareBp: 10_000 }],
      })
      .expect(200);
    const body = (over: Record<string, unknown>) => ({
      propertyId,
      lesseeId,
      currency: "ARS",
      baseRentAmount: 35_000_000,
      dueDay: 10,
      startDate: "2030-03-01",
      endDate: "2032-02-29",
      ...over,
    });
    for (const [name, over] of [
      ["ley 27.551 con IPC", { regime: "law27551", indexType: "ipc", adjustEveryMonths: 12 }],
      [
        "ley 27.551 con periodicidad 6",
        { regime: "law27551", indexType: "icl", adjustEveryMonths: 6 },
      ],
    ] as const) {
      const res = await g.iw.post("ownerA", `${MGMT}/contracts`, body(over));
      expect(res.status, `${name}: ${res.text}`).toBe(422);
      expect(res.body.code, name).toBe("LEASE_REGIME_MISMATCH");
    }
    const valid = await g.iw.post(
      "ownerA",
      `${MGMT}/contracts`,
      body({ regime: "dnu70_2023", indexType: "ipc", adjustEveryMonths: 3 }),
    );
    expect(valid.status, valid.text).toBe(201);
  });

  it("marzo de 2026: la primera cuota sale con 35.000.000 y se carga el ICL del primer dia (8,123456)", async () => {
    expect((await g.generate()).issued).toBe(1);
    const res = await g.loadIndex("icl", "2026-03-01", ICL_START);
    expect(res.status, res.text).toBe(200);
    expect(await g.installments(contractId)).toEqual([
      expect.objectContaining({ periodMonth: "2026-03-01", total: RENT_BASE, status: "issued" }),
    ]);
  });

  it("L16-07/L16-08: un ano despues (caida larga del job) salen las once cuotas faltantes y el ajuste de marzo de 2027 espera SIN monto el ICL de ese dia", async () => {
    g.at("2027-02-15T15:00:00Z");
    const generated = await g.generate();
    expect(generated).toMatchObject({ issued: 11, contractErrors: 0, tenantErrors: 0 });
    const list = await g.installments(contractId);
    expect(list).toHaveLength(12);
    expect(list.at(-1)).toMatchObject({ periodMonth: "2027-02-01", total: RENT_BASE });

    const prepared = await g.prepare();
    expect(prepared).toMatchObject({ created: 1, contractErrors: 0 });
    expect(await adjustments()).toEqual([
      expect.objectContaining({
        effectivePeriod: "2027-03-01",
        status: "pending_index",
        previousAmount: RENT_BASE,
        newAmount: null,
      }),
    ]);
  });

  it("L15-08: el 2027-03-01 la cuota de marzo NO se genera mientras el ajuste espera el indice", async () => {
    g.at("2027-03-01T15:00:00Z");
    // El tenant A tiene ademas el contrato sembrado, bloqueado por su propio ajuste: se cuenta por lo menos el de este caso.
    expect((await g.generate()).blocked).toBeGreaterThanOrEqual(1);
    expect(await g.installments(contractId)).toHaveLength(12);
    expect((await status()).rent).toBe(RENT_BASE);
  });

  it("L16-10 y L16-12: con el ICL de 2027-03-01 (9,876543) el ajuste pasa a `proposed` con 42.553.195 y al confirmarlo es el alquiler vigente", async () => {
    g.at("2027-03-02T15:00:00Z");
    const loaded = await g.loadIndex("icl", "2027-03-01", ICL_END);
    expect(loaded.status, loaded.text).toBe(200);
    expect((await g.prepare()).promoted).toBe(1);
    const [adjustment] = await adjustments();
    expect(adjustment).toMatchObject({
      status: "proposed",
      newAmount: String(RENT_ADJUSTED),
      startIndexE6: String(ICL_START),
      endIndexE6: String(ICL_END),
    });
    const preview = await request(g.app).get(`${MGMT}/adjustments/${adjustment!.id}`).set(ownerA());
    expect(preview.body.data).toMatchObject({ newAmount: RENT_ADJUSTED, factorE6: 1_215_806 });
    const applied = await request(g.app)
      .post(`${MGMT}/adjustments/${adjustment!.id}/apply`)
      .set(ownerA())
      .send({ expectedStartIndexE6: ICL_START, expectedEndIndexE6: ICL_END });
    expect(applied.status, applied.text).toBe(200);
    expect(RentAdjustmentDetailDtoSchema.parse(applied.body.data)).toMatchObject({
      status: "applied",
      previousAmount: 35_000_000,
      newAmount: RENT_ADJUSTED,
    });
    expect((await status()).rent).toBe(String(RENT_ADJUSTED));
  });

  it("L15-09: la cuota de marzo de 2027 sale con 42.553.195 y su asiento A es 1.4 contra 2.2 del propietario, al centavo", async () => {
    expect(await g.generate()).toMatchObject({ issued: 1, contractErrors: 0 });
    const march = (await g.installments(contractId))[12]!;
    expect(march).toMatchObject({
      periodMonth: "2027-03-01",
      dueDate: "2027-03-10",
      status: "issued",
      total: "42553195",
    });
    expect(await g.entries(march.issueTransactionId!)).toEqual([
      { code: "1.4", direction: "debit", amount: "42553195", personId: null, contractId },
      { code: "2.2", direction: "credit", amount: "42553195", personId: owner, contractId: null },
    ]);
  });

  it("no hay segundo ajuste: el de marzo de 2028 caeria fuera del plazo (fin 2028-02-29) y no se crea; el contrato termina `ended` con 24 cuotas", async () => {
    g.at("2028-01-30T15:00:00Z");
    expect((await g.prepare()).created).toBe(0);
    await g.generate();
    g.at("2028-03-02T15:00:00Z");
    const last = await g.generate();
    expect(last).toMatchObject({ contractErrors: 0, tenantErrors: 0 });
    expect((await g.prepare()).created).toBe(0);
    expect(await adjustments()).toHaveLength(1);
    expect(await status()).toEqual({ status: "ended", rent: String(RENT_ADJUSTED) });
    const list = await g.installments(contractId);
    expect(list).toHaveLength(24);
    expect(list.slice(0, 12).every((i) => i.total === RENT_BASE)).toBe(true);
    expect(list.slice(12).every((i) => i.total === "42553195")).toBe(true);
    expect(list.at(-1)).toMatchObject({ periodMonth: "2028-02-01", dueDate: "2028-02-10" });
  });

  it("INV-06: con las 24 cuotas emitidas y sin cobros, 1.4 = 2.2 = 930.638.340 (12 x 35.000.000 + 12 x 42.553.195); cada asiento cuadra", async () => {
    const expected = 12n * 35_000_000n + 12n * 42_553_195n;
    expect(expected).toBe(930_638_340n);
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

  it("el tenant B no cambio en todo el recorrido", async () => {
    await g.expectBUnchanged(bBefore);
  });
});
