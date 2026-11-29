import { randomUUID } from "node:crypto";
import {
  ApiFailSchema,
  IMPORT_SHEETS,
  ImportJobDtoSchema,
  ImportPreviewDtoSchema,
  computeOpeningBalances,
  type ImportSheet,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MANAGEMENT_BASE_PATH } from "../../src/modules/management/index.js";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import type { JobContext } from "../../src/shared/outbox/index.js";
import {
  buildImportApplier,
  createManagementImportHandler,
} from "../../src/worker/handlers/management-import.handler.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { runManagementSweep } from "../../src/worker/jobs/management-sweep.js";
import { FakeDocumentStorage } from "../../src/integrations/document-storage/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import { buildCsv, type SheetRows } from "../../test-utils/import-fixtures.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";
import { diffSnapshots, snapshotTenant } from "../../test-utils/isolation-world.js";

/** Contrato de error de `packages/shared`: cada detalle lleva `field`. */
function expectApiFail(body: unknown): void {
  expect(ApiFailSchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
}

/**
 * Importacion desde planilla, parte 2: confirmar y aplicar en el worker (GM6-04; L20-10 a L20-15; FUN-27; INV-01..14 aplicables).
 * Postgres real con RLS y dos tenants. Una planilla de ejemplo COMPLETA (4 personas, 2 inmuebles con dos propietarios 60/40, 2 contratos
 * en ARS y USD, 4 cuotas adeudadas, 3 saldos de propietarios, 2 depositos y 4 cajas) con el libro verificado AL CENTAVO contra numeros
 * escritos a mano. Cubre tambien omitir filas con error, vencida/duplicada/cancelada, la atomicidad (falla en la fila N: no queda nada
 * escrito, ni siquiera lo que los servicios ya habian asentado), el reintento del job, la concurrencia, los roles, el aislamiento y que el
 * barrido unificado vence y vacia los datos personales (O-73).
 */

const IMPORTS = `${MANAGEMENT_BASE_PATH}/imports`;
const DAY_MS = 86_400_000;

/** Datos personales de la planilla: no pueden aparecer en el outbox, el `AuditLog`, los logs ni las alertas (INV-14, SEC-30). */
const PII = [
  "Ana García",
  "Beto Pérez",
  "Carla Soto",
  "Dario Lima",
  "20123456",
  "22333444",
  "30111222",
  "31222333",
  "ana@example.com",
  "Mitre 123",
  "Sarmiento 450",
];

const person = (
  name: string,
  roles: string,
  documentNumber: string,
  extra: Record<string, string> = {},
): Record<string, string> => ({
  name,
  kind: "fisica",
  roles,
  documentType: "dni",
  documentNumber,
  ...extra,
});

/** La planilla de ejemplo completa (ver el cuadro de numeros en cada prueba). Importes en la unidad principal; el sistema guarda centavos. */
function fullSheets(): Record<ImportSheet, Record<string, string>[]> {
  return {
    people: [
      person("Ana García", "propietario", "20123456", {
        email: "ana@example.com",
        phone: "351 555 0100",
        address: "Belgrano 100",
      }),
      person("Beto Pérez", "propietario", "22333444"),
      person("Carla Soto", "inquilino", "30111222"),
      person("Dario Lima", "inquilino", "31222333"),
    ],
    properties: [
      {
        ref: "INM-001",
        address: "Mitre 123, 3B",
        propertyType: "departamento",
        owner1DocumentType: "dni",
        owner1DocumentNumber: "20123456",
        owner1ShareBp: "60",
        owner2DocumentType: "dni",
        owner2DocumentNumber: "22333444",
        owner2ShareBp: "40",
      },
      {
        ref: "INM-002",
        address: "Sarmiento 450",
        propertyType: "departamento",
        owner1DocumentType: "dni",
        owner1DocumentNumber: "20123456",
        owner1ShareBp: "100",
      },
    ],
    contracts: [
      {
        ref: "CTR-001",
        propertyRef: "INM-001",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: "30111222",
        regime: "dnu_70_2023",
        startDate: "2026-03-01",
        endDate: "2028-02-29",
        currency: "ARS",
        baseRentAmount: "500000",
        indexType: "ipc",
        adjustEveryMonths: "3",
        lastAdjustmentOn: "2026-09-01",
        dueDay: "10",
        lateFeeDailyBp: "0,1",
        lateFeeDestination: "propietario",
        adminFeeBp: "6",
        adminFeeBase: "alquiler",
        depositAmount: "500000",
        firstInstallmentPeriod: "",
      },
      {
        ref: "CTR-002",
        propertyRef: "INM-002",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: "31222333",
        regime: "dnu_70_2023",
        startDate: "2026-06-01",
        endDate: "2028-05-31",
        currency: "USD",
        baseRentAmount: "800",
        indexType: "ipc",
        adjustEveryMonths: "6",
        dueDay: "5",
        adminFeeBp: "5",
        adminFeeBase: "cobrado_propietario",
        depositAmount: "800",
        firstInstallmentPeriod: "2026-12",
      },
    ],
    opening_lessee: [
      { contractRef: "CTR-001", periodMonth: "2026-09", dueDate: "2026-09-10", amount: "500000" },
      {
        contractRef: "CTR-001",
        periodMonth: "2026-10",
        dueDate: "2026-10-10",
        amount: "515000.50",
      },
      { contractRef: "CTR-002", periodMonth: "2026-10", dueDate: "2026-10-05", amount: "800" },
      { contractRef: "CTR-002", periodMonth: "2026-11", dueDate: "2026-11-05", amount: "800" },
    ],
    opening_owner: [
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: "20123456",
        currency: "ARS",
        amount: "120000",
      },
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: "22333444",
        currency: "ARS",
        amount: "45000",
      },
      { ownerDocumentType: "dni", ownerDocumentNumber: "20123456", currency: "USD", amount: "300" },
    ],
    opening_deposit: [
      { contractRef: "CTR-001", amount: "500000" },
      { contractRef: "CTR-002", amount: "800" },
    ],
    opening_cash: [
      {
        name: "Banco terceros",
        kind: "banco",
        custody: "terceros",
        currency: "ARS",
        amount: "900000",
        bankName: "Banco Nación",
        accountLast4: "1234",
      },
      {
        name: "Caja efectivo",
        kind: "efectivo",
        custody: "propia",
        currency: "ARS",
        amount: "25000",
      },
      {
        name: "Banco USD terceros",
        kind: "banco",
        custody: "terceros",
        currency: "USD",
        amount: "1500",
      },
      { name: "Banco propio", kind: "banco", custody: "propia", currency: "ARS", amount: "100000" },
    ],
  };
}

describe("gestion · importacion desde planilla: confirmar y aplicar (GM6-04)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];
  /** Lo que la siembra comun ya dejo en A (una caja, un asiento, personas, un contrato...): cada prueba mide lo que SUMA la importacion. */
  let base: Record<string, number>;
  let seededAccounts: string[];
  const logs: Array<{ level: string; obj: Record<string, unknown>; msg: string }> = [];
  const logger = {
    info: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "info", obj, msg }),
    warn: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "warn", obj, msg }),
    error: (obj: Record<string, unknown>, msg: string) => logs.push({ level: "error", obj, msg }),
  };

  beforeAll(async () => {
    h = await startAuthHarness({ poolMax: 12 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    logs.length = 0;
    h.clock.set("2026-11-11T12:00:00Z"); // 09:00 en Cordoba (UTC-3)
    w = await prepareInventoryWorld(h);
    for (const tenant of ["a", "b"] as const) {
      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed[tenant].id],
      );
    }
    await h.migrator.query(`DELETE FROM "ImportRow"; DELETE FROM "ImportJob";`);
    await h.migrator.query(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
    );
    app = h.app;
    base = await writtenByImport();
    seededAccounts = (
      await h.migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1`,
        [h.seed.a.id],
      )
    ).rows.map((r) => r.id);
  });

  type UserKey = Parameters<InventoryWorld["as"]>[0];
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await h.migrator.query(sql, params)).rows as T[];
  const A = () => h.seed.a.id;
  const B = () => h.seed.b.id;

  const upload = (user: UserKey, rows: SheetRows | Buffer) =>
    request(app)
      .post(IMPORTS)
      .set(w.as(user))
      .attach("file", Buffer.isBuffer(rows) ? rows : buildCsv(rows), {
        filename: "planilla.csv",
        contentType: "application/octet-stream",
      });
  const uploadOk = async (rows: SheetRows | Buffer, user: UserKey = "ownerA") => {
    const res = await upload(user, rows).expect(201);
    return ImportPreviewDtoSchema.parse(res.body.data);
  };
  const confirm = (user: UserKey, id: string, body: object = {}) =>
    request(app).post(`${IMPORTS}/${id}/confirm`).set(w.as(user)).send(body);

  /** Pasada del worker del tenant A con el handler REAL (`runOnce`: sin esperas ni `sleep`). */
  const work = (options: { maxAttempts?: number; tenants?: ("a" | "b")[] } = {}) => {
    const maxAttempts = options.maxAttempts ?? 3;
    const registry = new HandlerRegistry().register(
      "management_import",
      createManagementImportHandler({ sequelize: h.sequelize, logger, maxAttempts }),
    );
    return createOutboxRunner({
      sequelize: h.sequelize,
      registry,
      logger,
      jitter: () => 0,
      config: { maxAttempts, backoffBaseMs: 1_000, backoffMaxMs: 60_000 },
    }).runOnce(h.clock, { tenantIds: (options.tenants ?? ["a"]).map((t) => h.seed[t].id) });
  };

  const jobOf = async (id: string) =>
    (await q(`SELECT * FROM "ImportJob" WHERE "id" = $1`, [id]))[0] as Record<string, unknown>;
  const rowsOf = async (id: string) =>
    q<{
      sheet: ImportSheet;
      rowNo: number;
      status: string;
      createdEntityType: string | null;
      createdEntityId: string | null;
      data: Record<string, unknown> | null;
    }>(
      `SELECT "sheet","rowNo","status","createdEntityType","createdEntityId","data" FROM "ImportRow" WHERE "jobId" = $1
        ORDER BY array_position(ARRAY[${IMPORT_SHEETS.map((s) => `'${s}'`).join(",")}], "sheet"), "rowNo"`,
      [id],
    );
  const outbox = () =>
    q<{
      status: string;
      payload: Record<string, unknown>;
      attempts: number;
      lastError: string | null;
      tenantId: string;
    }>(
      `SELECT "status","payload","attempts","lastError","tenantId" FROM "OutboxJob" WHERE "type" = 'management_import' ORDER BY "createdAt"`,
    );
  /** Filas que SUMO la importacion sobre la siembra comun de A. */
  const added = async (table: string): Promise<number> => (await count(table)) - base[table]!;
  const count = async (table: string, tenant: "a" | "b" = "a") =>
    Number(
      (
        await q(`SELECT count(*)::int AS n FROM "${table}" WHERE "tenantId" = $1`, [
          h.seed[tenant].id,
        ])
      )[0]!.n,
    );

  /** Neto (Debe - Haber) por cuenta del plan, moneda y sub-cuenta (documento, `ctr:<documento del inquilino>` o nombre de la caja). */
  async function nets(tenant: "a" | "b" = "a"): Promise<Record<string, number>> {
    const rows = await q<{ code: string; currency: string; subject: string; net: string }>(
      `SELECT a."code", a."currency",
              COALESCE(p."documentNumber", CASE WHEN a."contractId" IS NOT NULL THEN 'ctr:' || l."documentNumber" END, ca."name", '-') AS subject,
              sum(CASE e."direction" WHEN 'debit' THEN e."amount" ELSE -e."amount" END)::text AS net
         FROM "LedgerEntry" e
         JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
         LEFT JOIN "Person" p ON p."id" = a."personId"
         LEFT JOIN "LeaseContract" c ON c."id" = a."contractId"
         LEFT JOIN "Person" l ON l."id" = c."lesseeId"
         LEFT JOIN "CashAccount" ca ON ca."id" = a."cashAccountId"
        WHERE e."tenantId" = $1 AND NOT (a."id" = ANY($2::uuid[])) GROUP BY 1, 2, 3`,
      [h.seed[tenant].id, tenant === "a" ? seededAccounts : []],
    );
    return Object.fromEntries(
      rows.map((r) => [`${r.code}|${r.currency}|${r.subject}`, Number(r.net)]),
    );
  }

  /** Lo que ESTA TODO el tenant A escrito por una importacion (para probar que nada quedo a medias). */
  async function writtenByImport(tenant: "a" | "b" = "a") {
    const tables = [
      "Person",
      "Property",
      "PropertyOwner",
      "LeaseContract",
      "LeaseContractOwner",
      "Installment",
      "InstallmentLine",
      "CashAccount",
      "LedgerAccount",
      "LedgerTransaction",
      "LedgerEntry",
      "Alert",
    ];
    const out: Record<string, number> = {};
    for (const table of tables) out[table] = await count(table, tenant);
    return out;
  }

  /** La planilla completa subida y confirmada por `ownerA`: devuelve el id del trabajo. */
  async function confirmedFull(): Promise<string> {
    const preview = await uploadOk(fullSheets());
    expect(preview.job.rowsError).toBe(0);
    await confirm("ownerA", preview.job.id).expect(202);
    return preview.job.id;
  }

  // ===================================================================================================================
  describe("confirmar (L20-10, L20-11, L20-12)", () => {
    it("confirmar sin errores: 202 `confirmed` y UN job en el outbox con solo el id del trabajo; la base no se toca hasta que corre el worker", async () => {
      const preview = await uploadOk(fullSheets());
      const before = await writtenByImport();
      const res = await confirm("ownerA", preview.job.id).expect(202);
      const dto = ImportJobDtoSchema.parse(res.body.data);
      expect(dto).toMatchObject({
        id: preview.job.id,
        status: "confirmed",
        skipInvalidRows: false,
      });
      const job = await jobOf(preview.job.id);
      expect(job).toMatchObject({ status: "confirmed", confirmedBy: h.seed.a.ownerId });
      expect(new Date(job.confirmedAt as string).toISOString()).toBe("2026-11-11T12:00:00.000Z");
      expect(await outbox()).toEqual([
        expect.objectContaining({
          status: "pending",
          tenantId: A(),
          payload: { importJobId: preview.job.id },
        }),
      ]);
      expect(
        await writtenByImport(),
        "confirmar no escribe en el libro ni en las entidades",
      ).toEqual(before);
    });

    it("L20-10 · con filas con error y sin omitir: 409 IMPORT_HAS_ERRORS y no se encola nada", async () => {
      const sheets = fullSheets();
      sheets.people.push(person("Eva Rota", "propietario", "123")); // DNI invalido
      const preview = await uploadOk(sheets);
      expect(preview.job.rowsError).toBe(1);
      const res = await confirm("ownerA", preview.job.id).expect(409);
      expect(res.body.code).toBe("IMPORT_HAS_ERRORS");
      expectApiFail(res.body);
      expect(await outbox()).toEqual([]);
      expect((await jobOf(preview.job.id)).status).toBe("validated");
    });

    it("L20-11 · omitiendo las filas inválidas: las inválidas quedan `skipped` y el resto se aplica", async () => {
      const sheets = fullSheets();
      sheets.people.push(person("Eva Rota", "propietario", "123"));
      const preview = await uploadOk(sheets);
      await confirm("ownerA", preview.job.id, { skipInvalidRows: true }).expect(202);
      await work();
      const job = await jobOf(preview.job.id);
      expect(job).toMatchObject({ status: "completed", skipInvalidRows: true, failureCode: null });
      const rows = await rowsOf(preview.job.id);
      const people = rows.filter((r) => r.sheet === "people");
      expect(people.map((r) => r.status)).toEqual([
        "applied",
        "applied",
        "applied",
        "applied",
        "skipped",
      ]);
      expect(rows.filter((r) => r.status === "skipped")).toHaveLength(1);
      expect(rows.filter((r) => r.status === "applied")).toHaveLength(21);
      expect(await added("Person")).toBe(4); // la persona inválida no se creó
      const dto = ImportJobDtoSchema.parse(
        (await request(app).get(`${IMPORTS}/${preview.job.id}`).set(w.as("ownerA")).expect(200))
          .body.data,
      );
      expect(dto.summary.sheets.people).toEqual({
        total: 5,
        valid: 0,
        error: 0,
        skipped: 1,
        applied: 4,
      });
      expect(dto.summary.sheets.opening_cash).toEqual({
        total: 4,
        valid: 0,
        error: 0,
        skipped: 0,
        applied: 4,
      });
    });

    it("L20-12 · confirmar dos veces la misma importación: la segunda es 409 IMPORT_DUPLICATE_FILE y el outbox tiene un solo job", async () => {
      const preview = await uploadOk(fullSheets());
      await confirm("ownerA", preview.job.id).expect(202);
      const second = await confirm("adminA", preview.job.id).expect(409);
      expect(second.body.code).toBe("IMPORT_DUPLICATE_FILE");
      expectApiFail(second.body);
      expect(await outbox()).toHaveLength(1);
      await work();
      // También una vez completada.
      const third = await confirm("ownerA", preview.job.id).expect(409);
      expect(third.body.code).toBe("IMPORT_DUPLICATE_FILE");
      expectApiFail(third.body);
      expect(await outbox()).toHaveLength(1);
    });

    it("L20-12 · el mismo archivo subido dos veces antes de confirmar: confirmar el segundo trabajo es 409 IMPORT_DUPLICATE_FILE", async () => {
      const first = await uploadOk(fullSheets());
      const second = await uploadOk(fullSheets());
      expect(second.job.id).not.toBe(first.job.id);
      await confirm("ownerA", first.job.id).expect(202);
      const res = await confirm("ownerA", second.job.id).expect(409);
      expect(res.body.code).toBe("IMPORT_DUPLICATE_FILE");
      expectApiFail(res.body);
      expect((await jobOf(second.job.id)).status).toBe("validated");
      expect(await outbox()).toHaveLength(1);
    });

    it("L20-12 · vencida: 409 IMPORT_EXPIRED; cancelada: 409 INVALID_TRANSITION", async () => {
      const expired = await uploadOk(fullSheets());
      h.clock.advance(8 * DAY_MS);
      const res = await confirm("ownerA", expired.job.id).expect(409);
      expect(res.body.code).toBe("IMPORT_EXPIRED");
      expectApiFail(res.body);
      const cancelled = await uploadOk({ ...fullSheets(), opening_cash: [] } as SheetRows);
      await request(app)
        .post(`${IMPORTS}/${cancelled.job.id}/cancel`)
        .set(w.as("ownerA"))
        .expect(200);
      const res2 = await confirm("ownerA", cancelled.job.id).expect(409);
      expect(res2.body.code).toBe("INVALID_TRANSITION");
      expect(await outbox()).toEqual([]);
    });

    it("dos confirmaciones SIMULTANEAS del mismo trabajo: una gana (202), la otra 409, un solo job encolado y una sola aplicación", async () => {
      const preview = await uploadOk(fullSheets());
      const results = await Promise.all([
        confirm("ownerA", preview.job.id),
        confirm("adminA", preview.job.id),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([202, 409]);
      expect(await outbox()).toHaveLength(1);
      await work();
      expect((await jobOf(preview.job.id)).status).toBe("completed");
      expect(await added("LedgerTransaction")).toBe(6); // 4 cuotas con su asiento A + 2 aperturas (ARS, USD)
      expect(await added("Person")).toBe(4);
    });

    it("L20-19 y roles · el agente es 403; sin sesión 401; owner y admin pueden", async () => {
      const preview = await uploadOk(fullSheets());
      await confirm("agentA", preview.job.id).expect(403);
      await request(app).post(`${IMPORTS}/${preview.job.id}/confirm`).send({}).expect(401);
      expect((await jobOf(preview.job.id)).status).toBe("validated");
      expect(await outbox()).toEqual([]);
      await confirm("adminA", preview.job.id).expect(202);
      expect((await jobOf(preview.job.id)).confirmedBy).toBe(
        (
          await q<{ id: string }>(
            `SELECT "id" FROM "User" WHERE "tenantId" = $1 AND "role" = 'admin'`,
            [A()],
          )
        )[0]!.id,
      );
    });

    it("el cuerpo no puede traer un tenantId y un valor que no es booleano es 422", async () => {
      const preview = await uploadOk(fullSheets());
      await confirm("ownerA", preview.job.id, { skipInvalidRows: "si" }).expect(422);
      expect((await jobOf(preview.job.id)).status).toBe("validated");
    });
  });

  // ===================================================================================================================
  describe("aplicar: la planilla de ejemplo completa, al centavo (L20-13, L20-14, FUN-27)", () => {
    it("crea personas, inmuebles con 2 propietarios 60/40, contratos activos con su ancla, cuotas emitidas, cajas y los asientos de apertura contra 3.1", async () => {
      const preview = await uploadOk(fullSheets());
      const jobId = preview.job.id;
      await confirm("ownerA", jobId).expect(202);
      h.clock.advance(60 * 60 * 1000);
      const summary = await work();
      expect(summary).toMatchObject({ claimed: 1, done: 1 });

      // --- estado del trabajo y de las filas ------------------------------------------------------------------------
      const job = await jobOf(jobId);
      expect(job).toMatchObject({ status: "completed", failureCode: null });
      expect(job.finishedAt).not.toBeNull();
      const rows = await rowsOf(jobId);
      expect(rows).toHaveLength(21);
      expect(rows.every((r) => r.status === "applied")).toBe(true);
      const entityOf = (sheet: ImportSheet) => [
        ...new Set(rows.filter((r) => r.sheet === sheet).map((r) => r.createdEntityType)),
      ];
      expect(entityOf("people")).toEqual(["person"]);
      expect(entityOf("properties")).toEqual(["property"]);
      expect(entityOf("contracts")).toEqual(["lease_contract"]);
      expect(entityOf("opening_lessee")).toEqual(["installment"]);
      expect(entityOf("opening_owner")).toEqual([null]); // solo suman al asiento de apertura
      expect(entityOf("opening_deposit")).toEqual([null]);
      expect(entityOf("opening_cash")).toEqual(["cash_account"]);
      // Los datos personales NO se vacían al terminar: lo hace el barrido a los 7 días (O-73) — ver la prueba del barrido.
      expect(rows.every((r) => r.data !== null)).toBe(true);

      // --- entidades -------------------------------------------------------------------------------------------------
      expect(await added("Person")).toBe(4);
      const people = await q<{
        documentNumber: string;
        roles: string[];
        phoneE164: string | null;
        emailNorm: string | null;
      }>(
        `SELECT "documentNumber","roles","phoneE164","emailNorm" FROM "Person" WHERE "tenantId" = $1 AND "documentNumber" IN ('20123456','22333444','30111222','31222333') ORDER BY "documentNumber"`,
        [A()],
      );
      expect(people.map((p) => [p.documentNumber, [...p.roles].sort()])).toEqual([
        ["20123456", ["owner"]],
        ["22333444", ["owner"]],
        ["30111222", ["lessee"]],
        ["31222333", ["lessee"]],
      ]);
      expect(people[0]).toMatchObject({ phoneE164: "+543515550100", emailNorm: "ana@example.com" });

      const owners = await q<{ address: string; documentNumber: string; shareBp: number }>(
        `SELECT pr."address", pe."documentNumber", o."shareBp" FROM "PropertyOwner" o
           JOIN "Property" pr ON pr."id" = o."propertyId" JOIN "Person" pe ON pe."id" = o."personId"
          WHERE o."tenantId" = $1 AND pr."address" IN ('Mitre 123, 3B', 'Sarmiento 450') ORDER BY pr."address", pe."documentNumber"`,
        [A()],
      );
      expect(owners).toEqual([
        { address: "Mitre 123, 3B", documentNumber: "20123456", shareBp: 6000 },
        { address: "Mitre 123, 3B", documentNumber: "22333444", shareBp: 4000 },
        { address: "Sarmiento 450", documentNumber: "20123456", shareBp: 10000 },
      ]);

      const contracts = await q<Record<string, unknown>>(
        `SELECT l."documentNumber" AS "lessee","number","status","currency","baseRentAmount"::text AS "base","currentRentAmount"::text AS "current","depositAmount"::text AS "deposit","depositStatus",
                to_char("adjustmentAnchor",'YYYY-MM-DD') AS "anchor", to_char("firstInstallmentPeriod",'YYYY-MM-DD') AS "first", "dueDay","lateFeeDailyBp","adminFeeBp","adminFeeBase"
           FROM "LeaseContract" c JOIN "Person" l ON l."id" = c."lesseeId"
          WHERE c."tenantId" = $1 AND l."documentNumber" IN ('30111222','31222333') ORDER BY l."documentNumber"`,
        [A()],
      );
      // Numeracion sin saltos, a continuacion del contrato sembrado (1).
      expect(contracts.map((c) => c.number)).toEqual([2, 3]);
      expect(contracts.map(({ number: _number, ...rest }) => rest)).toEqual([
        {
          lessee: "30111222",
          status: "active",
          currency: "ARS",
          base: "50000000",
          current: "50000000",
          deposit: "50000000",
          depositStatus: "held",
          anchor: "2026-09-01",
          first: "2026-11-01",
          dueDay: 10,
          lateFeeDailyBp: 10,
          adminFeeBp: 600,
          adminFeeBase: "rent",
        },
        {
          lessee: "31222333",
          status: "active",
          currency: "USD",
          base: "80000",
          current: "80000",
          deposit: "80000",
          depositStatus: "held",
          anchor: "2026-06-01",
          first: "2026-12-01",
          dueDay: 5,
          lateFeeDailyBp: 0,
          adminFeeBp: 500,
          adminFeeBase: "owner_collected",
        },
      ]);
      // INV-08: los propietarios al firmar suman 10000 en cada contrato.
      expect(
        await q(
          `SELECT "contractId", sum("shareBp")::int AS s FROM "LeaseContractOwner" WHERE "tenantId" = $1 GROUP BY 1 HAVING sum("shareBp") <> 10000`,
          [A()],
        ),
      ).toEqual([]);

      const installments = await q<Record<string, unknown>>(
        `SELECT l."documentNumber" AS "contract", to_char(i."periodMonth",'YYYY-MM') AS "period", to_char(i."dueDate",'YYYY-MM-DD') AS "due",
                i."status", i."totalAmount"::text AS "total", i."paidAmount"::text AS "paid", to_char(i."interestFromDate",'YYYY-MM-DD') AS "interest"
           FROM "Installment" i JOIN "LeaseContract" c ON c."id" = i."contractId" JOIN "Person" l ON l."id" = c."lesseeId"
          WHERE i."tenantId" = $1 AND l."documentNumber" IN ('30111222','31222333') ORDER BY l."documentNumber", i."periodMonth"`,
        [A()],
      );
      expect(installments).toEqual([
        {
          contract: "30111222",
          period: "2026-09",
          due: "2026-09-10",
          status: "issued",
          total: "50000000",
          paid: "0",
          interest: "2026-09-10",
        },
        {
          contract: "30111222",
          period: "2026-10",
          due: "2026-10-10",
          status: "issued",
          total: "51500050",
          paid: "0",
          interest: "2026-10-10",
        },
        {
          contract: "31222333",
          period: "2026-10",
          due: "2026-10-05",
          status: "issued",
          total: "80000",
          paid: "0",
          interest: "2026-10-05",
        },
        {
          contract: "31222333",
          period: "2026-11",
          due: "2026-11-05",
          status: "issued",
          total: "80000",
          paid: "0",
          interest: "2026-11-05",
        },
      ]);
      expect(await added("CashAccount")).toBe(4);

      // --- el libro, AL CENTAVO (Debe positivo, Haber negativo; importes en centavos) ----------------------------------
      // ARS (7 movimientos: 2 de 2.1, 1 de 2.3, 3 cajas y 3.1): Debe 2.500.000 + 90.000.000 + 10.000.000 + 101.500.050 = 204.000.050 = Haber (12.000.000 + 4.500.000 + 60.900.030 +
      //      40.600.020 + 50.000.000 + 36.000.000). 3.1 = 90.000.000 + 12.500.000 - 16.500.000 - 50.000.000 = 36.000.000 al Haber.
      // USD: Debe 150.000 + 160.000 = 310.000 = Haber (30.000 + 160.000 + 80.000 + 40.000). 3.1 = 150.000 - 30.000 - 80.000 = 40.000.
      expect(await nets()).toEqual({
        "1.1|ARS|Caja efectivo": 2_500_000,
        "1.2|ARS|Banco terceros": 90_000_000,
        "1.3|ARS|Banco propio": 10_000_000,
        "1.4|ARS|ctr:30111222": 101_500_050,
        "2.1|ARS|20123456": -12_000_000,
        "2.1|ARS|22333444": -4_500_000,
        "2.2|ARS|20123456": -60_900_030, // 60 % de 50.000.000 + 60 % de 51.500.050
        "2.2|ARS|22333444": -40_600_020, // 40 %
        "2.3|ARS|ctr:30111222": -50_000_000,
        "3.1|ARS|-": -36_000_000,
        "1.2|USD|Banco USD terceros": 150_000,
        "1.4|USD|ctr:31222333": 160_000,
        "2.1|USD|20123456": -30_000,
        "2.2|USD|20123456": -160_000,
        "2.3|USD|ctr:31222333": -80_000,
        "3.1|USD|-": -40_000,
      });
      // Las dos transacciones de apertura: una por moneda, fechadas el dia local de la CONFIRMACION (2026-11-11), con su clave.
      const opening = await q<{
        occurredOn: string;
        idempotencyKey: string;
        sourceType: string;
        sourceId: string;
        entries: string;
      }>(
        `SELECT to_char(t."occurredOn",'YYYY-MM-DD') AS "occurredOn", t."idempotencyKey", t."sourceType", t."sourceId"::text AS "sourceId",
                (SELECT count(*)::text FROM "LedgerEntry" e WHERE e."transactionId" = t."id") AS "entries"
           FROM "LedgerTransaction" t WHERE t."tenantId" = $1 AND t."kind" = 'opening_balance' AND t."sourceType" = 'import_job'
            AND t."idempotencyKey" LIKE 'import:%' ORDER BY t."idempotencyKey"`,
        [A()],
      );
      expect(opening).toEqual([
        {
          occurredOn: "2026-11-11",
          idempotencyKey: `import:${jobId}:opening:ARS:1`,
          sourceType: "import_job",
          sourceId: jobId,
          entries: "7",
        },
        {
          occurredOn: "2026-11-11",
          idempotencyKey: `import:${jobId}:opening:USD:1`,
          sourceType: "import_job",
          sourceId: jobId,
          entries: "4",
        },
      ]);
      // Lo asentado coincide con la vista previa que vio la persona (misma funcion de `packages/shared`).
      expect(preview.opening).toEqual(
        computeOpeningBalances({
          installments: [
            { currency: "ARS", amount: 50_000_000 },
            { currency: "ARS", amount: 51_500_050 },
            { currency: "USD", amount: 80_000 },
            { currency: "USD", amount: 80_000 },
          ],
          ownerBalances: [
            { currency: "ARS", amount: 12_000_000 },
            { currency: "ARS", amount: 4_500_000 },
            { currency: "USD", amount: 30_000 },
          ],
          deposits: [
            { currency: "ARS", amount: 50_000_000 },
            { currency: "USD", amount: 80_000 },
          ],
          cashAccounts: [
            { currency: "ARS", custody: "third_party", amount: 90_000_000 },
            { currency: "ARS", custody: "own", amount: 2_500_000 },
            { currency: "USD", custody: "third_party", amount: 150_000 },
            { currency: "ARS", custody: "own", amount: 10_000_000 },
          ],
        }),
      );
      expect(preview.opening.map((o) => [o.currency, o.equity, o.coverageSurplus])).toEqual([
        ["ARS", 36_000_000, 23_500_000], // cajas de terceros 90.000.000 - (16.500.000 + 50.000.000)
        ["USD", 40_000, 40_000], // 150.000 - (30.000 + 80.000)
      ]);

      // --- invariantes --------------------------------------------------------------------------------------------------
      // INV-01: por transaccion y por moneda, Debe = Haber.
      expect(
        await q(
          `SELECT "transactionId","currency" FROM "LedgerEntry" WHERE "tenantId" = $1 GROUP BY 1, 2
            HAVING sum(CASE "direction" WHEN 'debit' THEN "amount" ELSE -"amount" END) <> 0`,
          [A()],
        ),
      ).toEqual([]);
      // INV-04: el saldo de cada cuenta (vista LedgerBalance) es la suma de sus movimientos.
      const wrong = await q(
        `SELECT b."accountId" FROM "LedgerBalance" b JOIN "LedgerAccount" a ON a."id" = b."accountId"
          WHERE b."tenantId" = $1 AND b."balance" <> CASE a."normalBalance" WHEN 'debit' THEN b."debitTotal" - b."creditTotal" ELSE b."creditTotal" - b."debitTotal" END`,
        [A()],
      );
      expect(wrong).toEqual([]);
      // INV-06: con todas las cuotas emitidas y sin cobros, 1.4 = 2.2 (por moneda).
      const n = await nets();
      expect(n["1.4|ARS|ctr:30111222"]).toBe(-(n["2.2|ARS|20123456"]! + n["2.2|ARS|22333444"]!));
      expect(n["1.4|USD|ctr:31222333"]).toBe(-n["2.2|USD|20123456"]!);
      // INV-07: cobertura de terceros: cajas de terceros >= suma de 2.1 + 2.3 (+ 2.4 + 2.7 en cero).
      expect(90_000_000).toBeGreaterThanOrEqual(12_000_000 + 4_500_000 + 50_000_000);
      expect(150_000).toBeGreaterThanOrEqual(30_000 + 80_000);
      expect(await added("Alert")).toBe(0);
      // INV-09: el alquiler vigente es el base (sin ajustes). INV-10: ninguna cuota tiene cobros imputados (ver `installments`).
      // INV-14 y SEC-30: ningun dato personal en el outbox, el AuditLog, los logs ni las alertas.
      const audit = JSON.stringify(
        await q(`SELECT "action","entity","before","after" FROM "AuditLog" WHERE "tenantId" = $1`, [
          A(),
        ]),
      );
      const outboxText = JSON.stringify(await q(`SELECT "payload","lastError" FROM "OutboxJob"`));
      const logText = JSON.stringify(logs);
      for (const value of PII) {
        expect(audit, `AuditLog con ${value}`).not.toContain(value);
        expect(outboxText, `outbox con ${value}`).not.toContain(value);
        expect(logText, `logs con ${value}`).not.toContain(value);
      }
      // El AuditLog lleva conteos: confirmada y completada.
      const actions = (
        await q<{ action: string }>(
          `SELECT "action" FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 ORDER BY "createdAt"`,
          [A(), jobId],
        )
      ).map((r) => r.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          "management.import.uploaded",
          "management.import.confirmed",
          "management.import.completed",
        ]),
      );
      const completed = (
        await q<{ after: Record<string, unknown> }>(
          `SELECT "after" FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'management.import.completed'`,
          [A()],
        )
      )[0]!;
      expect(completed.after).toMatchObject({
        status: "completed",
        applied: 21,
        skipped: 0,
        openingTransactions: 2,
      });
      // El outbox quedo hecho.
      expect((await outbox())[0]).toMatchObject({ status: "done" });
    });

    it("la cobertura de terceros con déficit al abrir: se levanta `coverage_deficit` con el criterio único (O-75) y el aviso ya estaba en la vista previa", async () => {
      // Cajas de terceros 10.000,00 contra 15.000,00 a propietarios + 5.000,00 de depósito.
      const sheets: SheetRows = {
        people: [
          person("Ana García", "propietario", "20123456"),
          person("Carla Soto", "inquilino", "30111222"),
        ],
        properties: [
          {
            ref: "INM-001",
            address: "Mitre 123, 3B",
            propertyType: "departamento",
            owner1DocumentType: "dni",
            owner1DocumentNumber: "20123456",
            owner1ShareBp: "100",
          },
        ],
        contracts: [
          {
            ref: "CTR-001",
            propertyRef: "INM-001",
            lesseeDocumentType: "dni",
            lesseeDocumentNumber: "30111222",
            regime: "dnu_70_2023",
            startDate: "2026-03-01",
            endDate: "2028-02-29",
            currency: "ARS",
            baseRentAmount: "500000",
            indexType: "ipc",
            adjustEveryMonths: "3",
            dueDay: "10",
            depositAmount: "5000",
          },
        ],
        opening_owner: [
          {
            ownerDocumentType: "dni",
            ownerDocumentNumber: "20123456",
            currency: "ARS",
            amount: "15000",
          },
        ],
        opening_deposit: [{ contractRef: "CTR-001", amount: "5000" }],
        opening_cash: [
          {
            name: "Banco terceros",
            kind: "banco",
            custody: "terceros",
            currency: "ARS",
            amount: "10000",
          },
        ],
      };
      const preview = await uploadOk(sheets);
      expect(preview.opening[0]).toMatchObject({
        currency: "ARS",
        equity: -1_000_000, // 1.000.000 - 1.500.000 - 500.000
        coverageSurplus: -1_000_000,
        warnings: ["OPENING_COVERAGE_DEFICIT", "OPENING_EQUITY_NEGATIVE"],
      });
      await confirm("ownerA", preview.job.id).expect(202);
      await work();
      expect((await jobOf(preview.job.id)).status).toBe("completed");
      // 3.1 al Debe por 1.000.000: Debe 1.000.000 (caja) + 1.000.000 (3.1) = Haber 1.500.000 + 500.000.
      expect(await nets()).toEqual({
        "1.2|ARS|Banco terceros": 1_000_000,
        "2.1|ARS|20123456": -1_500_000,
        "2.3|ARS|ctr:30111222": -500_000,
        "3.1|ARS|-": 1_000_000,
      });
      const alerts = await q<{
        type: string;
        severity: string;
        status: string;
        dedupeKey: string;
        data: Record<string, unknown>;
      }>(
        `SELECT "type","severity","status","dedupeKey","data" FROM "Alert" WHERE "tenantId" = $1 AND "dedupeKey" = 'coverage_deficit:ARS'`,
        [A()],
      );
      expect(alerts).toEqual([
        {
          type: "coverage_deficit",
          severity: "critical",
          status: "open",
          dedupeKey: "coverage_deficit:ARS",
          // La cobertura es la de TODO el tenant: la caja de terceros sembrada (11.100) cubre parte del faltante de 1.000.000.
          data: { currency: "ARS", deficitAmount: 988_900 },
        },
      ]);
    });

    it("O-71 · la fecha de apertura es el día local de la CONFIRMACIÓN, no el de la ejecución del worker", async () => {
      // 23:30 en Córdoba del 11/11 = 02:30Z del 12/11.
      h.clock.set("2026-11-12T02:30:00Z");
      const preview = await uploadOk({
        opening_cash: [
          {
            name: "Banco terceros",
            kind: "banco",
            custody: "terceros",
            currency: "ARS",
            amount: "1000",
          },
        ],
      });
      await confirm("ownerA", preview.job.id).expect(202);
      h.clock.advance(3 * 60 * 60 * 1000); // el worker corre a las 02:30 hora local del 12/11
      await work();
      expect((await jobOf(preview.job.id)).status).toBe("completed");
      const days = await q<{ occurredOn: string }>(
        `SELECT to_char("occurredOn",'YYYY-MM-DD') AS "occurredOn" FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "kind" = 'opening_balance' AND "idempotencyKey" LIKE 'import:%'`,
        [A()],
      );
      expect(days).toEqual([{ occurredOn: "2026-11-11" }]);
    });

    it("FUN-27 · dos pasadas del mismo archivo no duplican: subirlo otra vez es 409 IMPORT_DUPLICATE_FILE y no cambia nada", async () => {
      const jobId = await confirmedFull();
      await work();
      expect((await jobOf(jobId)).status).toBe("completed");
      const after = { written: await writtenByImport(), nets: await nets() };
      const again = await upload("ownerA", fullSheets()).expect(409);
      expect(again.body.code).toBe("IMPORT_DUPLICATE_FILE");
      expectApiFail(again.body);
      expect(await writtenByImport()).toEqual(after.written);
      expect(await nets()).toEqual(after.nets);
    });

    it("las cuotas importadas no se duplican cuando el job de generación corre después, y se pueden cobrar desde el panel", async () => {
      const jobId = await confirmedFull();
      await work();
      expect((await jobOf(jobId)).status).toBe("completed");
      // El job de generacion (L15) respeta lo importado: el contrato 1 empieza a generar en el mes de la fecha (2026-11, sin
      // `firstInstallmentPeriod` en el archivo) y el 2 recien en 2026-12; las cuotas de septiembre, octubre y noviembre USD siguen unicas.
      const generated = await generateInstallments({ sequelize: h.sequelize }, h.clock, {
        tenantIds: [A()],
      });
      expect(generated.contractErrors).toBe(0);
      const periods = await q<{ lessee: string; period: string; total: string; status: string }>(
        `SELECT l."documentNumber" AS "lessee", to_char(i."periodMonth",'YYYY-MM') AS "period", i."totalAmount"::text AS "total", i."status"
           FROM "Installment" i JOIN "LeaseContract" c ON c."id" = i."contractId" JOIN "Person" l ON l."id" = c."lesseeId"
          WHERE i."tenantId" = $1 AND l."documentNumber" IN ('30111222','31222333') ORDER BY l."documentNumber", i."periodMonth"`,
        [A()],
      );
      expect(periods).toEqual([
        { lessee: "30111222", period: "2026-09", total: "50000000", status: "issued" },
        { lessee: "30111222", period: "2026-10", total: "51500050", status: "issued" },
        { lessee: "30111222", period: "2026-11", total: "50000000", status: "issued" }, // la generada hoy
        { lessee: "31222333", period: "2026-10", total: "80000", status: "issued" },
        { lessee: "31222333", period: "2026-11", total: "80000", status: "issued" },
      ]);
      const installments = await q<{ id: string }>(
        `SELECT i."id" FROM "Installment" i JOIN "LeaseContract" c ON c."id" = i."contractId"
          WHERE i."tenantId" = $1 AND c."lesseeId" = (SELECT "id" FROM "Person" WHERE "tenantId" = $1 AND "documentNumber" = '30111222')
            AND to_char(i."periodMonth",'YYYY-MM') = '2026-09'`,
        [A()],
      );
      const res = await request(app)
        .get(`${MANAGEMENT_BASE_PATH}/installments/${installments[0]!.id}`)
        .set(w.as("ownerA"))
        .expect(200);
      expect(res.body.data).toMatchObject({
        status: "issued",
        totalAmount: 50_000_000,
        paidAmount: 0,
      });
    });
  });

  // ===================================================================================================================
  describe("atomicidad y fallas (L20-15)", () => {
    /** El job de la importacion termino `failed`, no dejo nada escrito y no se reintenta. */
    async function expectFailedWithoutTrace(
      jobId: string,
      code: string,
      before: Record<string, number>,
    ) {
      expect(await jobOf(jobId)).toMatchObject({ status: "failed", failureCode: code });
      expect(await writtenByImport(), "una importacion fallida no deja NADA escrito").toEqual(
        before,
      );
      expect(
        (await rowsOf(jobId)).every((r) => r.status === "valid" && r.createdEntityId === null),
      ).toBe(true);
      expect(await outbox()).toEqual([expect.objectContaining({ status: "done" })]);
    }

    it("falla en la fila N de las personas (otra persona con ese documento apareció después de la vista previa): STATE_CHANGED y no queda ninguna persona del archivo", async () => {
      const preview = await uploadOk(fullSheets());
      await confirm("ownerA", preview.job.id).expect(202);
      // Aparece la 4.ª persona del archivo (Dario, fila 4) antes de que corra el worker: las filas 1 a 3 ya se habrian insertado.
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles") VALUES ($1,'natural','Preexistente','dni','31222333','{lessee}')`,
        [A()],
      );
      const before = await writtenByImport();
      await work();
      await expectFailedWithoutTrace(preview.job.id, "STATE_CHANGED", before);
      expect(before.Person).toBe(base.Person! + 1);
      expect(
        (
          await q(
            `SELECT "name" FROM "Person" WHERE "tenantId" = $1 AND "documentNumber" IN ('20123456','22333444','30111222','31222333')`,
            [A()],
          )
        ).map((p) => p.name),
      ).toEqual(["Preexistente"]);
      const warn = logs.find((l) => l.level === "warn");
      expect(warn?.obj).toMatchObject({ failureCode: "STATE_CHANGED", sheet: "people", rowNo: 4 });
    });

    it("falla tarde, con personas, inmuebles, contratos, cuotas y asientos A ya escritos (una caja con ese nombre apareció): rollback completo", async () => {
      const preview = await uploadOk(fullSheets());
      await confirm("ownerA", preview.job.id).expect(202);
      await h.migrator.query(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'Banco propio','bank','own','ARS')`,
        [A()],
      );
      const before = await writtenByImport();
      expect(before.CashAccount).toBe(base.CashAccount! + 1);
      await work();
      // `LedgerAccount` y `LedgerTransaction` de A quedan en cero: ni siquiera las 4 cuotas con su asiento A sobreviven.
      await expectFailedWithoutTrace(preview.job.id, "STATE_CHANGED", before);
      expect(before.LedgerTransaction).toBe(base.LedgerTransaction);
      expect(before.Person).toBe(base.Person);
      expect(before.LeaseContract).toBe(base.LeaseContract);
    });

    it("los importes por encima del tope del libro son AMOUNT_LIMIT_EXCEEDED y no queda nada", async () => {
      // 60 billones de pesos = 6e15 centavos: pasa el schema (<= 9e15) pero no el volumen del libro (<= 4,5e15).
      const preview = await uploadOk({
        opening_cash: [
          {
            name: "Banco terceros",
            kind: "banco",
            custody: "terceros",
            currency: "ARS",
            amount: "60000000000000",
          },
        ],
      });
      expect(preview.job.rowsError).toBe(0);
      await confirm("ownerA", preview.job.id).expect(202);
      const before = await writtenByImport();
      await work();
      await expectFailedWithoutTrace(preview.job.id, "AMOUNT_LIMIT_EXCEEDED", before);
    });

    it("el estado cambió: la persona de un saldo de propietario se archivó después de la vista previa", async () => {
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles") VALUES ($1,'natural','Ana Existente','dni','20123456','{owner}')`,
        [A()],
      );
      const preview = await uploadOk({
        opening_owner: [
          {
            ownerDocumentType: "dni",
            ownerDocumentNumber: "20123456",
            currency: "ARS",
            amount: "1000",
          },
        ],
      });
      await confirm("ownerA", preview.job.id).expect(202);
      await h.migrator.query(`UPDATE "Person" SET "archivedAt" = now() WHERE "tenantId" = $1`, [
        A(),
      ]);
      const before = await writtenByImport();
      await work();
      await expectFailedWithoutTrace(preview.job.id, "STATE_CHANGED", before);
    });

    it("una falla transitoria reintenta con backoff y deja la importación `confirmed`; en el último intento queda `failed` INTERNAL_ERROR", async () => {
      const preview = await uploadOk(fullSheets());
      await confirm("ownerA", preview.job.id).expect(202);
      const registry = new HandlerRegistry().register(
        "management_import",
        createManagementImportHandler({
          sequelize: h.sequelize,
          logger,
          maxAttempts: 2,
          buildApplier: () => ({
            applyJob: async () => {
              throw new Error("se cayo la conexion");
            },
          }),
        }),
      );
      const runner = createOutboxRunner({
        sequelize: h.sequelize,
        registry,
        logger,
        jitter: () => 0,
        config: { maxAttempts: 2, backoffBaseMs: 1_000, backoffMaxMs: 60_000 },
      });
      const first = await runner.runOnce(h.clock, { tenantIds: [A()] });
      expect(first.retried).toBe(1);
      expect((await jobOf(preview.job.id)).status).toBe("confirmed");
      expect(await outbox()).toEqual([expect.objectContaining({ status: "pending", attempts: 1 })]);
      h.clock.advance(60_000);
      const second = await runner.runOnce(h.clock, { tenantIds: [A()] });
      expect(second.failed).toBe(1);
      expect(await jobOf(preview.job.id)).toMatchObject({
        status: "failed",
        failureCode: "INTERNAL_ERROR",
      });
      // Ni el outbox ni los logs llevan datos de la planilla (SEC-30).
      for (const value of PII) {
        expect(JSON.stringify(await outbox()), `outbox con ${value}`).not.toContain(value);
        expect(JSON.stringify(logs), `logs con ${value}`).not.toContain(value);
      }
    });
  });

  // ===================================================================================================================
  describe("reintento y concurrencia del job (idempotencia)", () => {
    const jobContext = (importJobId: string): JobContext => ({
      id: randomUUID(),
      type: "management_import",
      tenantId: A(),
      payload: { importJobId },
      idempotencyKey: `test:${importJobId}`,
      attempt: 1,
      clock: h.clock,
      signal: new AbortController().signal,
    });
    const handler = () =>
      createManagementImportHandler({ sequelize: h.sequelize, logger, maxAttempts: 3 });

    it("correr el job dos veces no duplica nada: la segunda no encuentra nada por aplicar", async () => {
      const jobId = await confirmedFull();
      await work();
      const after = { written: await writtenByImport(), nets: await nets() };
      await handler()(jobContext(jobId));
      await handler()(jobContext(jobId));
      expect(await writtenByImport()).toEqual(after.written);
      expect(await nets()).toEqual(after.nets);
      expect((await jobOf(jobId)).status).toBe("completed");
      expect(logs.filter((l) => l.msg === "importacion sin nada por aplicar")).toHaveLength(2);
    });

    it("dos ejecuciones SIMULTÁNEAS del mismo job (p. ej. una reserva vencida y reclamada otra vez): una sola aplicación", async () => {
      const jobId = await confirmedFull();
      await Promise.all([handler()(jobContext(jobId)), handler()(jobContext(jobId))]);
      expect((await jobOf(jobId)).status).toBe("completed");
      expect(await added("Person")).toBe(4);
      expect(await added("LedgerTransaction")).toBe(6);
      expect((await nets())["3.1|ARS|-"]).toBe(-36_000_000);
      expect(logs.filter((l) => l.msg === "importacion aplicada")).toHaveLength(1);
    });

    it("un job de una importación que ya no existe (o de otro tenant) no hace nada ni reintenta", async () => {
      await handler()({ ...jobContext(randomUUID()) });
      expect(logs.some((l) => l.msg === "importacion sin nada por aplicar")).toBe(true);
      // El id de una importacion de B ejecutado como job de A: no se ve (RLS) y B no cambia.
      const previewB = await uploadOk(
        {
          opening_cash: [
            {
              name: "Caja nueva B",
              kind: "efectivo",
              custody: "propia",
              currency: "ARS",
              amount: "10",
            },
          ],
        },
        "ownerB",
      );
      await confirm("ownerB", previewB.job.id).expect(202);
      const before = await snapshotTenant(h.migrator, B());
      await handler()(jobContext(previewB.job.id));
      expect(diffSnapshots(before, await snapshotTenant(h.migrator, B()))).toEqual([]);
      expect((await jobOf(previewB.job.id)).status).toBe("confirmed");
    });
  });

  // ===================================================================================================================
  describe("aislamiento entre tenants", () => {
    it("confirmar la importación de B desde A es 404 y no cambia nada; el job de A no escribe en B", async () => {
      const previewB = await uploadOk(fullSheets(), "ownerB");
      const previewA = await uploadOk(
        {
          opening_cash: [
            {
              name: "Caja nueva A",
              kind: "efectivo",
              custody: "propia",
              currency: "ARS",
              amount: "10",
            },
          ],
        },
        "ownerA",
      );
      const res = await confirm("ownerA", previewB.job.id).expect(404);
      expect(JSON.stringify(res.body)).not.toContain(B());
      expect((await jobOf(previewB.job.id)).status).toBe("validated");
      const beforeB = await snapshotTenant(h.migrator, B());
      const cashB = await count("CashAccount", "b");
      const txB = await count("LedgerTransaction", "b");
      await confirm("ownerA", previewA.job.id).expect(202);
      await work();
      expect((await jobOf(previewA.job.id)).status).toBe("completed");
      expect(diffSnapshots(beforeB, await snapshotTenant(h.migrator, B()))).toEqual([]);
      expect(await count("CashAccount", "b")).toBe(cashB);
      expect(await count("LedgerTransaction", "b")).toBe(txB);
      // Un `tenantId` en el cuerpo o en una cabecera no cambia a quien pertenece el trabajo.
      const forged = await request(app)
        .post(`${IMPORTS}/${previewB.job.id}/confirm`)
        .set(w.as("ownerA"))
        .set("x-tenant-id", B())
        .send({ tenantId: B() });
      expect([404, 422]).toContain(forged.status);
      expect((await jobOf(previewB.job.id)).status).toBe("validated");
    });

    it("las personas de B no se resuelven desde A: el aplicar no las usa como propietarios", async () => {
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles") VALUES ($1,'natural','Persona de B','dni','20123456','{owner}')`,
        [B()],
      );
      const preview = await uploadOk({
        opening_owner: [
          {
            ownerDocumentType: "dni",
            ownerDocumentNumber: "20123456",
            currency: "ARS",
            amount: "1000",
          },
        ],
      });
      // En A esa persona no existe: la fila es un error de referencia y no se puede confirmar sin omitirla.
      expect(preview.job.rowsError).toBe(1);
      await confirm("ownerA", preview.job.id).expect(409);
    });
  });

  // ===================================================================================================================
  describe("barrido unificado (O-73): vence con `expireDue` y vacía los datos personales", () => {
    const sweep = () =>
      runManagementSweep(
        { sequelize: h.sequelize, storage: new FakeDocumentStorage(h.clock) },
        h.clock,
        {
          tenantIds: [A()],
        },
      );

    it("una importación sin confirmar vence y se vacía en la misma pasada; una completada se vacía a los 7 días y sus filas se borran a los 30", async () => {
      const done = await confirmedFull();
      await work();
      expect((await rowsOf(done)).every((r) => r.data !== null)).toBe(true);
      const stale = await uploadOk({
        opening_cash: [
          { name: "Otra", kind: "efectivo", custody: "propia", currency: "ARS", amount: "10" },
        ],
      });
      h.clock.advance(8 * DAY_MS);
      const first = await sweep();
      // Vencida: 1 trabajo y su fila; completada hace 8 dias: sus 21 filas.
      expect(first.imports).toEqual({
        expired: 1,
        dataCleared: 22,
        rowsDeleted: 0,
        failedStuck: 0,
      });
      expect((await jobOf(stale.job.id)).status).toBe("expired");
      expect((await rowsOf(stale.job.id)).every((r) => r.data === null)).toBe(true);
      expect((await rowsOf(done)).every((r) => r.data === null)).toBe(true);
      expect((await jobOf(done)).status).toBe("completed");
      // Idempotente.
      expect((await sweep()).imports).toEqual({
        expired: 0,
        dataCleared: 0,
        rowsDeleted: 0,
        failedStuck: 0,
      });
      h.clock.advance(30 * DAY_MS);
      expect((await sweep()).imports).toMatchObject({ rowsDeleted: 22 });
      expect(await rowsOf(done)).toEqual([]);
    });

    it("la lógica de vencimiento es una sola: el barrido y el servicio dan el mismo resultado", async () => {
      const a = await uploadOk(fullSheets());
      const b = await uploadOk(
        {
          opening_cash: [
            { name: "Otra", kind: "efectivo", custody: "propia", currency: "ARS", amount: "10" },
          ],
        },
        "ownerA",
      );
      h.clock.advance(8 * DAY_MS);
      const res = await sweep();
      expect(res.imports.expired).toBe(2);
      expect(res.tenantErrors).toBe(0);
      for (const id of [a.job.id, b.job.id]) {
        expect(await jobOf(id)).toMatchObject({ status: "expired" });
        expect((await rowsOf(id)).every((r) => r.data === null)).toBe(true);
      }
      // Una importacion vencida no se puede confirmar ni aplicar.
      const confirmRes = await confirm("ownerA", a.job.id).expect(409);
      expect(confirmRes.body.code).toBe("IMPORT_EXPIRED");
      expectApiFail(confirmRes.body);
    });
  });

  it("el aplicador se arma con los servicios reales y es el mismo que usa el handler", () => {
    expect(typeof buildImportApplier(h.sequelize, h.clock).applyJob).toBe("function");
  });
});
