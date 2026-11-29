import { ImportPreviewDtoSchema } from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { createManagementImportHandler } from "../../src/worker/handlers/management-import.handler.js";
import { buildCsv } from "../../test-utils/import-fixtures.js";
import { startGoldenWorld, type GoldenWorld } from "../../test-utils/golden-world.js";
import { MGMT } from "../golden/payments-golden-kit.js";

/**
 * DEFECTO CONOCIDO · BUG-GM609-1 (GM6-09): una planilla con muchos saldos de apertura en UNA moneda pasa la vista previa sin errores y
 * despues falla al aplicar.
 *
 * Pasos: importar una planilla (ARS) con 110 propietarios, un saldo inicial de cada uno (`opening_owner`) y una caja de terceros que los
 * cubre con holgura. La vista previa responde `rowsError = 0`; se confirma y corre el worker.
 *
 * Esperado (diseno): L20-14 y O-76: los saldos de apertura se asientan en UNA transaccion `opening_balance` por moneda; y la vista previa
 * valida lo mismo que va a pasar al aplicar (O-76: «para que una fila valida no falle despues»). La importacion queda `completed`.
 *
 * Obtenido: el asiento de apertura lleva un movimiento por saldo de propietario, por deposito y por caja, mas el de `3.1`; con 112
 * movimientos supera `MAX_LEDGER_ENTRIES = 100` (O-22, `packages/shared/src/management/ledger/entries.ts`) y la aplicacion termina `failed`
 * con `ROW_NOT_APPLICABLE` (se revierte todo). Una inmobiliaria con unos 100 propietarios con saldo, depositos y cajas en pesos no puede
 * importar su planilla, y la vista previa no lo avisa. Hay dos formas de cerrarlo (decision del humano): partir la apertura en varios
 * asientos por moneda, o rechazar en la vista previa con un codigo que lo explique.
 *
 * Mientras no se corrija, la prueba usa `it.fails`: pasa mientras el defecto exista y FALLA cuando se arregle (entonces hay que sacarle
 * el `.fails`). Ningun hito se cierra con ella presente (`pnpm check:test-fail --release`).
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

  // BUG-GM609-1 2026-11-29
  it.fails(
    "110 saldos de propietarios en pesos se aplican en la apertura (completed), como dice la vista previa",
    async () => {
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
      expect(confirm.status, confirm.text).toBe(200);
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
      // ...pero al aplicar falla (obtenido: status `failed`, failureCode `ROW_NOT_APPLICABLE`).
      expect(job[0]).toEqual({ status: "completed", failureCode: null });
    },
  );
});
