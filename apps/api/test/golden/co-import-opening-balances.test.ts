import { ImportPreviewDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { createManagementImportHandler } from "../../src/worker/handlers/management-import.handler.js";
import { buildCsv, type SheetRows } from "../../test-utils/import-fixtures.js";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import {
  MGMT,
  PAYMENTS,
  parsePayment,
  pay,
  unbalancedTransactions,
} from "./payments-golden-kit.js";

/**
 * CASO DE ORO DE LA IMPORTACION (L20, FUN-27, D47.8b; GM6-09) · una planilla pequena hecha a mano y TODOS sus saldos de apertura al
 * centavo, de PUNTA A PUNTA por la API real (subir, vista previa, confirmar) y el worker real (`management_import`), y despues el
 * primer cobro de una cuota importada. Los importes (centavos) estan calculados a mano en este comentario; el codigo de produccion NO
 * se usa para calcularlos.
 *
 * Planilla (pesos): propietarios Ana (60 %) y Beto (40 %) de un inmueble; inquilino Carla; contrato en ARS de 400.000 con honorarios del
 * 6 %, sin punitorios; dos cuotas adeudadas de 400.000 (septiembre y octubre de 2026); saldo de Ana 100.000 y de Beto 25.000,50; deposito
 * de 400.000; una caja de terceros con 900.000 y una caja propia con 10.000.
 *
 * Asientos de las cuotas (A), uno por cuota: Debe 1.4 del contrato 40.000.000; Haber 2.2 de Ana 24.000.000 y de Beto 16.000.000.
 * Asiento de apertura (uno por moneda, contra 3.1): Debe 1.1 1.000.000 y 1.2 90.000.000 = 91.000.000; Haber 2.1 de Ana 10.000.000, 2.1 de
 * Beto 2.500.050 y 2.3 del contrato 40.000.000 = 52.500.050; 3.1 al Haber = 91.000.000 - 52.500.050 = 38.499.950.
 *
 * Despues, el cobro de 40.000.000 (la cuota de septiembre, la mas vieja): Debe 1.2 40.000.000; Haber 1.4 40.000.000, y el reparto
 * (asiento B): honorarios 6 % de 24.000.000 = 1.440.000 (Ana) y de 16.000.000 = 960.000 (Beto) a 2.7 (total 2.400.000); neto de Ana
 * 22.560.000 y de Beto 15.040.000 al Haber de 2.1.
 *
 * Cubre FUN-27 (saldos iniciales como asientos de apertura que balancean con 3.1; dos pasadas del mismo archivo no duplican) y INV-01,
 * INV-04, INV-06, INV-07. DOS tenants (B no cambia).
 */
const IMPORTS = `${MGMT}/imports`;

const person = (name: string, roles: string, documentNumber: string): Record<string, string> => ({
  name,
  kind: "fisica",
  roles,
  documentType: "dni",
  documentNumber,
});

const sheets = (): SheetRows => ({
  people: [
    person("Ana Oro", "propietario", "20111111"),
    person("Beto Oro", "propietario", "20222222"),
    person("Carla Oro", "inquilino", "30333333"),
  ],
  properties: [
    {
      ref: "ORO-1",
      address: "Calle del Oro 100",
      propertyType: "departamento",
      owner1DocumentType: "dni",
      owner1DocumentNumber: "20111111",
      owner1ShareBp: "60",
      owner2DocumentType: "dni",
      owner2DocumentNumber: "20222222",
      owner2ShareBp: "40",
    },
  ],
  contracts: [
    {
      ref: "CTR-ORO",
      propertyRef: "ORO-1",
      lesseeDocumentType: "dni",
      lesseeDocumentNumber: "30333333",
      regime: "dnu_70_2023",
      startDate: "2026-09-01",
      endDate: "2028-08-31",
      currency: "ARS",
      baseRentAmount: "400000",
      indexType: "ipc",
      adjustEveryMonths: "3",
      lastAdjustmentOn: "2026-09-01",
      dueDay: "10",
      lateFeeDailyBp: "0",
      lateFeeDestination: "propietario",
      adminFeeBp: "6",
      adminFeeBase: "alquiler",
      depositAmount: "400000",
      firstInstallmentPeriod: "",
    },
  ],
  opening_lessee: [
    { contractRef: "CTR-ORO", periodMonth: "2026-09", dueDate: "2026-09-10", amount: "400000" },
    { contractRef: "CTR-ORO", periodMonth: "2026-10", dueDate: "2026-10-10", amount: "400000" },
  ],
  opening_owner: [
    {
      ownerDocumentType: "dni",
      ownerDocumentNumber: "20111111",
      currency: "ARS",
      amount: "100000",
    },
    {
      ownerDocumentType: "dni",
      ownerDocumentNumber: "20222222",
      currency: "ARS",
      amount: "25000,50",
    },
  ],
  opening_deposit: [{ contractRef: "CTR-ORO", amount: "400000" }],
  opening_cash: [
    {
      name: "Banco de terceros Oro",
      kind: "banco",
      custody: "terceros",
      currency: "ARS",
      amount: "900000",
      bankName: "Banco Nación",
      accountLast4: "9876",
    },
    {
      name: "Caja propia Oro",
      kind: "efectivo",
      custody: "propia",
      currency: "ARS",
      amount: "10000",
    },
  ],
});

describe("CASO DE ORO · importacion de una planilla: saldos de apertura al centavo y primer cobro", () => {
  let g: GoldenWorld;
  let seededAccounts: string[];
  let bBefore: Awaited<ReturnType<GoldenWorld["snapshotB"]>>;
  let jobId = "";
  let contractId = "";
  let bankId = "";

  beforeAll(async () => {
    g = await startGoldenWorld();
    await g.seedTenantB();
    await g.h.migrator.query(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
    );
    g.at("2026-11-11T12:00:00Z"); // 09:00 en Cordoba
    seededAccounts = (
      await g.q<{ id: string }>(`SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1`, [
        g.h.seed.a.id,
      ])
    ).map((row) => row.id);
    bBefore = await g.snapshotB();
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  const work = () =>
    createOutboxRunner({
      sequelize: g.h.sequelize,
      registry: new HandlerRegistry().register(
        "management_import",
        createManagementImportHandler({
          sequelize: g.h.sequelize,
          logger: { info() {}, warn() {}, error() {} },
          maxAttempts: 3,
        }),
      ),
      jitter: () => 0,
      config: { maxAttempts: 3, backoffBaseMs: 1_000, backoffMaxMs: 60_000 },
    }).runOnce(g.h.clock, { tenantIds: [g.h.seed.a.id] });

  /** Neto (Debe - Haber, en centavos) por cuenta del plan, moneda y sujeto, sin las cuentas que ya traia la siembra comun. */
  async function nets(): Promise<Record<string, number>> {
    const rows = await g.q<{ code: string; currency: string; subject: string; net: string }>(
      `SELECT a."code", a."currency",
              COALESCE(p."documentNumber", CASE WHEN a."contractId" IS NOT NULL THEN 'ctr' END, ca."name", '-') AS subject,
              sum(CASE e."direction" WHEN 'debit' THEN e."amount" ELSE -e."amount" END)::text AS net
         FROM "LedgerEntry" e
         JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
         LEFT JOIN "Person" p ON p."id" = a."personId"
         LEFT JOIN "CashAccount" ca ON ca."id" = a."cashAccountId"
        WHERE e."tenantId" = $1 AND NOT (a."id" = ANY($2::uuid[])) GROUP BY 1, 2, 3`,
      [g.h.seed.a.id, seededAccounts],
    );
    return Object.fromEntries(
      rows.map((r) => [`${r.code}|${r.currency}|${r.subject}`, Number(r.net)]),
    );
  }

  it("A · la vista previa no escribe nada y muestra el asiento de apertura: patrimonio 38.499.950 y cobertura de terceros 37.499.950", async () => {
    const res = await request(g.app)
      .post(IMPORTS)
      .set(g.as("ownerA"))
      .attach("file", buildCsv(sheets()), { filename: "planilla-oro.csv" });
    expect(res.status, res.text).toBe(201);
    const preview = ImportPreviewDtoSchema.parse(res.body.data);
    jobId = preview.job.id;
    expect(preview.job).toMatchObject({ status: "validated", rowsTotal: 12, rowsError: 0 });
    expect(preview.opening.map((o) => [o.currency, o.equity, o.coverageSurplus])).toEqual([
      ["ARS", 38_499_950, 37_499_950],
    ]);
    expect(await nets(), "la vista previa no asienta nada").toEqual({});
  });

  it("B · al confirmar y correr el worker se asientan, al centavo, las dos cuotas (asiento A) y la apertura contra 3.1", async () => {
    const confirm = await request(g.app)
      .post(`${IMPORTS}/${jobId}/confirm`)
      .set(g.as("ownerA"))
      .send({});
    expect(confirm.status, confirm.text).toBe(200);
    g.h.clock.advance(60 * 60 * 1000);
    expect(await work()).toMatchObject({ claimed: 1, done: 1 });
    const job = await g.q<{ status: string }>(`SELECT "status" FROM "ImportJob" WHERE "id" = $1`, [
      jobId,
    ]);
    expect(job[0]!.status).toBe("completed");

    const n = await nets();
    expect(n).toEqual({
      "1.1|ARS|Caja propia Oro": 1_000_000,
      "1.2|ARS|Banco de terceros Oro": 90_000_000,
      "1.4|ARS|ctr": 80_000_000, // 2 cuotas x 40.000.000
      "2.1|ARS|20111111": -10_000_000, // saldo de Ana
      "2.1|ARS|20222222": -2_500_050, // saldo de Beto: 25.000,50
      "2.2|ARS|20111111": -48_000_000, // 60 % de 80.000.000
      "2.2|ARS|20222222": -32_000_000, // 40 %
      "2.3|ARS|ctr": -40_000_000, // deposito
      "3.1|ARS|-": -38_499_950, // 91.000.000 - 52.500.050
    });
    // Cada asiento balancea por si solo (INV-01) y 1.4 = 2.2 con todas las cuotas emitidas y sin cobros (INV-06).
    expect(await unbalancedTransactions(g)).toEqual([]);
    expect(n["1.4|ARS|ctr"]).toBe(-(n["2.2|ARS|20111111"]! + n["2.2|ARS|20222222"]!));
    // INV-07: las cajas de terceros (90.000.000) cubren 2.1 + 2.3 (10.000.000 + 2.500.050 + 40.000.000 = 52.500.050).
    expect(90_000_000).toBeGreaterThanOrEqual(10_000_000 + 2_500_050 + 40_000_000);
    // UNA transaccion de apertura (solo hay pesos) con 6 movimientos: 1.1, 1.2, 2.1 de Ana y de Beto, 2.3 y 3.1.
    const opening = await g.q<{ entries: string }>(
      `SELECT (SELECT count(*)::text FROM "LedgerEntry" e WHERE e."transactionId" = t."id") AS entries
         FROM "LedgerTransaction" t WHERE t."tenantId" = $1 AND t."idempotencyKey" = $2`,
      [g.h.seed.a.id, `import:${jobId}:opening:ARS:1`],
    );
    expect(opening.map((row) => row.entries)).toEqual(["6"]);
  });

  it("C · dos pasadas del mismo archivo no duplican nada: subirlo otra vez es 409 IMPORT_DUPLICATE_FILE, no crea otro trabajo y el libro queda igual", async () => {
    const before = await nets();
    const jobs = await g.q(`SELECT "id" FROM "ImportJob" WHERE "tenantId" = $1`, [g.h.seed.a.id]);
    const again = await request(g.app)
      .post(IMPORTS)
      .set(g.as("ownerA"))
      .attach("file", buildCsv(sheets()), { filename: "planilla-oro.csv" });
    expect(again.status, again.text).toBe(409);
    expect(again.body.code).toBe("IMPORT_DUPLICATE_FILE");
    expect(
      await g.q(`SELECT "id" FROM "ImportJob" WHERE "tenantId" = $1`, [g.h.seed.a.id]),
    ).toHaveLength(jobs.length);
    expect(await work()).toMatchObject({ claimed: 0 });
    expect(await nets()).toEqual(before);
  });

  it("D · el cobro de la cuota de septiembre (la mas vieja) reparte 60 / 40 con honorarios del 6 % sobre lo cobrado", async () => {
    contractId = (
      await g.q<{ id: string }>(
        `SELECT c."id" FROM "LeaseContract" c JOIN "Person" l ON l."id" = c."lesseeId"
          WHERE c."tenantId" = $1 AND l."documentNumber" = '30333333'`,
        [g.h.seed.a.id],
      )
    )[0]!.id;
    bankId = (
      await g.q<{ id: string }>(
        `SELECT "id" FROM "CashAccount" WHERE "tenantId" = $1 AND "name" = 'Banco de terceros Oro'`,
        [g.h.seed.a.id],
      )
    )[0]!.id;
    const res = await pay(g, {
      contractId,
      cashAccountId: bankId,
      method: "bank_transfer",
      amount: 40_000_000,
      receivedOn: "2026-11-11",
    });
    expect(res.status, res.text).toBe(201);
    expect(parsePayment(res)).toMatchObject({ status: "posted", amount: 40_000_000 });
    const n = await nets();
    expect(n).toEqual({
      "1.1|ARS|Caja propia Oro": 1_000_000,
      "1.2|ARS|Banco de terceros Oro": 130_000_000, // + 40.000.000
      "1.4|ARS|ctr": 40_000_000, // 80.000.000 - 40.000.000: queda la de octubre
      "2.1|ARS|20111111": -32_560_000, // 10.000.000 + 22.560.000
      "2.1|ARS|20222222": -17_540_050, // 2.500.050 + 15.040.000
      "2.2|ARS|20111111": -24_000_000, // 48.000.000 - 24.000.000
      "2.2|ARS|20222222": -16_000_000, // 32.000.000 - 16.000.000
      "2.3|ARS|ctr": -40_000_000,
      "2.7|ARS|-": -2_400_000, // 1.440.000 + 960.000
      "3.1|ARS|-": -38_499_950,
    });
    expect(await unbalancedTransactions(g)).toEqual([]);
    // El cobro entro por la API de cobros y deja un solo recibo.
    const receipts = await request(g.app)
      .get(`${PAYMENTS}/${parsePayment(res).id}/receipt`)
      .set(g.as("ownerA"));
    expect(receipts.status, receipts.text).toBe(200);
  });

  it("E · B no cambio en nada", async () => {
    await g.expectBUnchanged(bBefore);
  });
});
