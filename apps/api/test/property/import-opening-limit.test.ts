import { ImportPreviewDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { createManagementImportHandler } from "../../src/worker/handlers/management-import.handler.js";
import { buildCsv } from "../../test-utils/import-fixtures.js";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import { MGMT } from "../golden/payments-golden-kit.js";

/**
 * La apertura de una moneda con mas de 100 movimientos (BUG-GM609-1, corregido por O-77): una planilla con 110 saldos de propietarios
 * en una moneda pasa la vista previa sin errores; como un asiento admite hasta 100 movimientos (O-22), la apertura de la moneda se parte
 * en varios asientos balanceados contra `3.1` (`import:<trabajo>:opening:<moneda>:<n>`), todos en la transaccion del job, y la
 * importacion queda `completed`.
 */
describe("importacion · la apertura de una moneda con mas de 100 movimientos (BUG-GM609-1)", () => {
  let g: GoldenWorld;

  beforeAll(async () => {
    g = await startGoldenWorld();
    g.at("2026-11-11T12:00:00Z");
  }, 300_000);
  afterAll(async () => {
    await g?.close();
  });

  it("110 saldos de propietarios en pesos se aplican en la apertura (completed), como dice la vista previa", async () => {
    const people: Record<string, string>[] = [];
    const owners: Record<string, string>[] = [];
    for (let i = 0; i < 110; i += 1) {
      const document = String(20_000_000 + i);
      people.push({
        name: `Propietario de la planilla ${String(i)}`,
        kind: "fisica",
        roles: "propietario",
        documentType: "dni",
        documentNumber: document,
      });
      owners.push({
        ownerDocumentType: "dni",
        ownerDocumentNumber: document,
        currency: "ARS",
        amount: "1000",
      });
    }
    const upload = await request(g.app)
      .post(`${MGMT}/imports`)
      .set(g.as("ownerA"))
      .attach(
        "file",
        buildCsv({
          people,
          opening_owner: owners,
          opening_cash: [
            {
              name: "Banco de terceros",
              kind: "banco",
              custody: "terceros",
              currency: "ARS",
              amount: "500000",
              bankName: "Banco Nación",
              accountLast4: "1234",
            },
          ],
        }),
        { filename: "planilla-grande.csv" },
      );
    expect(upload.status, upload.text).toBe(201);
    const preview = ImportPreviewDtoSchema.parse(upload.body.data);
    // La vista previa no encuentra nada que objetar...
    expect(preview.job.rowsError).toBe(0);
    const confirm = await request(g.app)
      .post(`${MGMT}/imports/${preview.job.id}/confirm`)
      .set(g.as("ownerA"))
      .send({});
    expect(confirm.status, confirm.text).toBe(202);
    g.h.clock.advance(60_000);
    await createOutboxRunner({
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
    const job = await g.q<{ status: string; failureCode: string | null }>(
      `SELECT "status","failureCode" FROM "ImportJob" WHERE "id" = $1`,
      [preview.job.id],
    );
    // ...y al aplicar tampoco: 110 saldos + 1 caja + 3.1 son 2 asientos (99 + 12 movimientos).
    expect(job[0]).toEqual({ status: "completed", failureCode: null });
    const opening = await g.q<{ idempotencyKey: string; entries: number }>(
      `SELECT t."idempotencyKey", count(e.*)::int AS "entries" FROM "LedgerTransaction" t
           JOIN "LedgerEntry" e ON e."transactionId" = t."id" AND e."tenantId" = t."tenantId"
          WHERE t."tenantId" = $1 AND t."kind" = 'opening_balance' AND t."sourceId" = $2
          GROUP BY t."id" ORDER BY t."idempotencyKey"`,
      [g.h.seed.a.id, preview.job.id],
    );
    expect(opening).toEqual([
      { idempotencyKey: `import:${preview.job.id}:opening:ARS:1`, entries: 100 },
      { idempotencyKey: `import:${preview.job.id}:opening:ARS:2`, entries: 13 },
    ]);
  });
});
