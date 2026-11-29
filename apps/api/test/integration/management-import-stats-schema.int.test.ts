import { randomBytes, randomUUID } from "node:crypto";
import {
  IMPORT_FAILURE_CODES,
  IMPORT_ROW_ERROR_CODES,
  IMPORT_SHEETS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  OUTBOX_JOB_TYPES,
  emptyImportSummary,
} from "@smartprop/shared";
import type { Client } from "pg";
import type { Sequelize } from "sequelize";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigrator } from "../../src/db/migrator.js";
import { MODEL_REGISTRY } from "../../src/db/tenant-models.js";
import { connectSequelize, migrationsFrom, revertedDownTo } from "../../test-utils/migrations.js";
import { startPostgres, type TestPostgres } from "../../test-utils/postgres.js";
import { seedTwoTenants, type SeededTenant } from "../../test-utils/seed.js";

const NAME = "069-management-import-stats";
const CHECK = "23514";
const FK = "23503";
const UNIQUE = "23505";
const PRIVILEGE = "42501";

interface PgError {
  code?: string;
  constraint?: string;
  message?: string;
}

/**
 * Migracion 069 (GM6-02, D47, L20, O-69 a O-72): `ImportJob`, `ImportRow` y `ManagementStats` contra un Postgres real con RLS. Cubre sus
 * CHECK y UNIQUE, los disparadores de estado (el rol `app` no se salta la maquina de estados; el `migrator` si, para sembrar), el
 * aislamiento por tenant (FK compuesta y RLS con `FORCE`), la lectura de conteos por el superadmin y nada mas (SEC-19), los privilegios de
 * `app`, el CHECK de `OutboxJob.type` y el `down` / `up`.
 */
describe("migracion 069 · importacion y conteos de gestion (Postgres real)", () => {
  let pg: TestPostgres;
  let migrator: Client;
  let app: Client;
  let sequelize: Sequelize;
  let a: SeededTenant;
  let b: SeededTenant;

  const failure = async (operation: Promise<unknown>): Promise<PgError | null> => {
    try {
      await operation;
      return null;
    } catch (error) {
      return error as PgError;
    }
  };
  async function expectFails(operation: Promise<unknown>, code: string, constraint?: string) {
    const error = await failure(operation);
    expect(error, `se esperaba el error ${code}`).not.toBeNull();
    expect(error?.code, error?.message).toBe(code);
    if (constraint) expect(error?.constraint, error?.message).toBe(constraint);
  }

  /** Transaccion real de `app` con el tenant (y el rol) dados: RLS activo. */
  async function inContext<T>(
    context: { tenantId?: string; role?: string },
    fn: (client: Client) => Promise<T>,
  ): Promise<T> {
    await app.query("BEGIN");
    try {
      await app.query(
        `SELECT set_config('app.tenant_id', $1, true), set_config('app.role', $2, true)`,
        [context.tenantId ?? "", context.role ?? ""],
      );
      const result = await fn(app);
      await app.query("COMMIT");
      return result;
    } catch (error) {
      await app.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
  const asTenant = <T>(tenantId: string, fn: (client: Client) => Promise<T>) =>
    inContext({ tenantId }, fn);

  const sha = () => randomBytes(32).toString("hex");
  const summary = () => JSON.stringify(emptyImportSummary());

  /** Importacion validada (sin confirmar). `over` pisa columnas con SQL parametrizado. */
  async function insertJob(
    client: Client,
    w: SeededTenant,
    over: Partial<Record<string, unknown>> = {},
  ): Promise<string> {
    const columns: Record<string, unknown> = {
      tenantId: w.id,
      fileFormat: "csv",
      sizeBytes: 1024,
      fileSha256: sha(),
      rowsTotal: 0,
      rowsError: 0,
      summary: summary(),
      expiresAt: new Date(Date.now() + 7 * 86_400_000),
      createdBy: w.ownerId,
      ...over,
    };
    const names = Object.keys(columns);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO "ImportJob" (${names.map((n) => `"${n}"`).join(",")})
       VALUES (${names.map((n, i) => (n === "summary" ? `$${i + 1}::jsonb` : `$${i + 1}`)).join(",")}) RETURNING "id"`,
      names.map((n) => columns[n]),
    );
    return rows[0]!.id;
  }

  async function insertRow(
    client: Client,
    w: SeededTenant,
    jobId: string,
    over: Partial<Record<string, unknown>> = {},
  ): Promise<string> {
    const columns: Record<string, unknown> = {
      tenantId: w.id,
      jobId,
      sheet: "people",
      rowNo: Math.floor(Math.random() * 4000) + 1,
      status: "valid",
      data: JSON.stringify({ nombre: "Persona de prueba" }),
      ...over,
    };
    const jsonb = new Set(["data", "errors"]);
    const names = Object.keys(columns);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO "ImportRow" (${names.map((n) => `"${n}"`).join(",")})
       VALUES (${names.map((n, i) => (jsonb.has(n) ? `$${i + 1}::jsonb` : `$${i + 1}`)).join(",")}) RETURNING "id"`,
      names.map((n) => columns[n]),
    );
    return rows[0]!.id;
  }

  const confirm = (client: Client, w: SeededTenant, jobId: string, skip = false) =>
    client.query(
      `UPDATE "ImportJob" SET "status" = 'confirmed', "confirmedAt" = now(), "confirmedBy" = $2, "skipInvalidRows" = $3
        WHERE "id" = $1`,
      [jobId, w.ownerId, skip],
    );

  beforeAll(async () => {
    pg = await startPostgres();
    migrator = await pg.connect("migrator");
    app = await pg.connect("app");
    sequelize = connectSequelize(pg.migratorUri);
    const seed = await seedTwoTenants(migrator);
    a = seed.a;
    b = seed.b;
  }, 240_000);

  afterAll(async () => {
    await sequelize?.close();
    await app?.end();
    await migrator?.end();
    await pg?.stop();
  });

  it("registro: tablas de tenant con RLS y FORCE, politicas y privilegios de `app` como declara MODEL_REGISTRY", async () => {
    for (const table of ["ImportJob", "ImportRow", "ManagementStats"]) {
      expect(MODEL_REGISTRY).toHaveProperty(table);
      const { rows } = await migrator.query<{ rls: boolean; forced: boolean }>(
        `SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE relname = $1 AND relkind = 'r'`,
        [table],
      );
      expect(rows, table).toEqual([{ rls: true, forced: true }]);
    }
    const policies = await migrator.query<{ tablename: string; policyname: string; cmd: string }>(
      `SELECT tablename, policyname, cmd FROM pg_policies
        WHERE tablename IN ('ImportJob','ImportRow','ManagementStats') ORDER BY tablename, policyname`,
    );
    expect(policies.rows).toEqual([
      { tablename: "ImportJob", policyname: "tenant_isolation", cmd: "ALL" },
      { tablename: "ImportRow", policyname: "tenant_isolation", cmd: "ALL" },
      { tablename: "ManagementStats", policyname: "superadmin_read", cmd: "SELECT" },
      { tablename: "ManagementStats", policyname: "tenant_isolation", cmd: "ALL" },
    ]);
    const privileges = async (table: string) =>
      (
        await migrator.query<{ privilege_type: string }>(
          `SELECT privilege_type FROM information_schema.role_table_grants
            WHERE table_name = $1 AND grantee = 'app' ORDER BY privilege_type`,
          [table],
        )
      ).rows.map((row) => row.privilege_type);
    expect(await privileges("ImportJob")).toEqual(["INSERT", "SELECT", "UPDATE"]);
    expect(await privileges("ImportRow")).toEqual(["DELETE", "INSERT", "SELECT", "UPDATE"]);
    expect(await privileges("ManagementStats")).toEqual(["INSERT", "SELECT", "UPDATE"]);
    // Ningun disparador de la 069 es SECURITY DEFINER (D20: solo las cinco funciones de busqueda puntual).
    const secdef = await migrator.query(
      `SELECT 1 FROM pg_proc WHERE proname IN ('import_job_guard','import_row_guard') AND prosecdef`,
    );
    expect(secdef.rowCount).toBe(0);
    const triggers = await migrator.query<{ tgname: string; tgenabled: string }>(
      `SELECT tgname, tgenabled FROM pg_trigger WHERE tgname IN ('ImportJob_guard','ImportRow_guard') ORDER BY tgname`,
    );
    expect(triggers.rows).toEqual([
      { tgname: "ImportJob_guard", tgenabled: "A" },
      { tgname: "ImportRow_guard", tgenabled: "A" },
    ]);
  });

  describe("OutboxJob.type", () => {
    it("admite `management_import` (el mismo conjunto que OUTBOX_JOB_TYPES) y rechaza un tipo desconocido", async () => {
      expect(OUTBOX_JOB_TYPES).toContain("management_import");
      await asTenant(a.id, (client) =>
        client.query(
          `INSERT INTO "OutboxJob" ("tenantId","type","idempotencyKey","payload") VALUES ($1,'management_import',$2,$3::jsonb)`,
          [a.id, `import-${randomUUID()}`, JSON.stringify({ importJobId: a.importJobId })],
        ),
      );
      await expectFails(
        asTenant(a.id, (client) =>
          client.query(
            `INSERT INTO "OutboxJob" ("tenantId","type","idempotencyKey") VALUES ($1,'otro_tipo',$2)`,
            [a.id, `import-${randomUUID()}`],
          ),
        ),
        CHECK,
        "OutboxJob_type_check",
      );
    });
  });

  describe("ImportJob · CHECK y UNIQUE", () => {
    it("formato, tamano, SHA-256 y conteos de filas", async () => {
      await expectFails(
        insertJob(migrator, a, { fileFormat: "pdf" }),
        CHECK,
        "ImportJob_fileFormat_check",
      );
      await expectFails(
        insertJob(migrator, a, { sizeBytes: 0 }),
        CHECK,
        "ImportJob_sizeBytes_check",
      );
      await expectFails(
        insertJob(migrator, a, { sizeBytes: MAX_IMPORT_BYTES + 1 }),
        CHECK,
        "ImportJob_sizeBytes_check",
      );
      await insertJob(migrator, a, { sizeBytes: MAX_IMPORT_BYTES });
      for (const bad of ["abc", "A".repeat(64), "a".repeat(63)]) {
        await expectFails(
          insertJob(migrator, a, { fileSha256: bad }),
          CHECK,
          "ImportJob_fileSha256_check",
        );
      }
      await expectFails(
        insertJob(migrator, a, { rowsTotal: MAX_IMPORT_ROWS + 1 }),
        CHECK,
        "ImportJob_rows_check",
      );
      await expectFails(
        insertJob(migrator, a, { rowsTotal: 3, rowsError: 4 }),
        CHECK,
        "ImportJob_rows_check",
      );
      await insertJob(migrator, a, { rowsTotal: MAX_IMPORT_ROWS, rowsError: MAX_IMPORT_ROWS });
    });

    it("estado, resumen (solo conteos por hoja) y codigo de falla (O-72)", async () => {
      await expectFails(
        insertJob(migrator, a, {
          status: "otro",
          confirmedAt: new Date(),
          confirmedBy: a.ownerId,
        }),
        CHECK,
        "ImportJob_status_check",
      );
      const good = emptyImportSummary();
      const withExtra = JSON.stringify({ ...good, nombre: "Maria" });
      const extraSheet = JSON.stringify({ sheets: { ...good.sheets, hoja_x: good.sheets.people } });
      const missingSheet = JSON.stringify({
        sheets: Object.fromEntries(Object.entries(good.sheets).filter(([k]) => k !== "people")),
      });
      const extraCount = JSON.stringify({
        sheets: { ...good.sheets, people: { ...good.sheets.people, nombre: 1 } },
      });
      const negative = JSON.stringify({
        sheets: { ...good.sheets, people: { ...good.sheets.people, total: -1 } },
      });
      const textual = JSON.stringify({
        sheets: { ...good.sheets, people: { ...good.sheets.people, total: "5" } },
      });
      for (const bad of [
        withExtra,
        extraSheet,
        missingSheet,
        extraCount,
        negative,
        textual,
        "[]",
        "{}",
        '"x"',
      ]) {
        await expectFails(
          insertJob(migrator, a, { summary: bad }),
          CHECK,
          "ImportJob_summary_check",
        );
      }
      await insertJob(migrator, a, { summary: summary() });
      for (const code of IMPORT_FAILURE_CODES) {
        await insertJob(migrator, a, {
          status: "failed",
          failureCode: code,
          confirmedAt: new Date(),
          confirmedBy: a.ownerId,
          finishedAt: new Date(),
        });
      }
      // `failureCode` existe si y solo si el estado es `failed`; y es uno del enum.
      await expectFails(
        insertJob(migrator, a, { failureCode: "INTERNAL_ERROR" }),
        CHECK,
        "ImportJob_failureCode_check",
      );
      await expectFails(
        insertJob(migrator, a, {
          status: "failed",
          confirmedAt: new Date(),
          confirmedBy: a.ownerId,
          finishedAt: new Date(),
        }),
        CHECK,
        "ImportJob_failureCode_check",
      );
      await expectFails(
        insertJob(migrator, a, {
          status: "failed",
          failureCode: "CON_NOMBRE_Maria",
          confirmedAt: new Date(),
          confirmedBy: a.ownerId,
          finishedAt: new Date(),
        }),
        CHECK,
        "ImportJob_failureCode_check",
      );
    });

    it("confirmacion y fin: quien y cuando se confirmo, y `finishedAt` solo en un estado terminal", async () => {
      const now = new Date();
      await expectFails(
        insertJob(migrator, a, { status: "confirmed" }),
        CHECK,
        "ImportJob_confirmed_check",
      );
      await expectFails(
        insertJob(migrator, a, { confirmedAt: now, confirmedBy: a.ownerId }),
        CHECK,
        "ImportJob_confirmed_check",
      );
      await expectFails(
        insertJob(migrator, a, { status: "confirmed", confirmedAt: now }),
        CHECK,
        "ImportJob_confirmed_check",
      );
      await expectFails(
        insertJob(migrator, a, {
          status: "cancelled",
          confirmedAt: now,
          confirmedBy: a.ownerId,
          finishedAt: now,
        }),
        CHECK,
        "ImportJob_confirmed_check",
      );
      await expectFails(
        insertJob(migrator, a, { status: "cancelled" }),
        CHECK,
        "ImportJob_finishedAt_check",
      );
      await expectFails(
        insertJob(migrator, a, { finishedAt: now }),
        CHECK,
        "ImportJob_finishedAt_check",
      );
      await insertJob(migrator, a, { status: "cancelled", finishedAt: now });
      await insertJob(migrator, a, { status: "expired", finishedAt: now });
      await insertJob(migrator, a, {
        status: "completed",
        confirmedAt: now,
        confirmedBy: a.ownerId,
        finishedAt: now,
      });
    });

    it("L20-10: con filas con error, confirmada o completada solo si se omiten", async () => {
      const confirmed = {
        confirmedAt: new Date(),
        confirmedBy: a.ownerId,
      };
      for (const status of ["confirmed", "running", "completed"]) {
        await expectFails(
          insertJob(migrator, a, {
            status,
            rowsTotal: 4,
            rowsError: 1,
            ...confirmed,
            ...(status === "completed" ? { finishedAt: new Date() } : {}),
          }),
          CHECK,
          "ImportJob_skipInvalidRows_check",
        );
      }
      await insertJob(migrator, a, {
        status: "confirmed",
        rowsTotal: 4,
        rowsError: 1,
        skipInvalidRows: true,
        ...confirmed,
      });
      // Validada con errores es lo normal (la vista previa).
      await insertJob(migrator, a, { rowsTotal: 4, rowsError: 1 });
    });

    it("UNIQUE parcial: el mismo archivo no se importa dos veces (confirmada, en curso o completada), pero si tras cancelar o fallar", async () => {
      const hash = sha();
      const confirmedAt = new Date();
      const base = { confirmedAt, confirmedBy: a.ownerId };
      await insertJob(migrator, a, { fileSha256: hash, status: "confirmed", ...base });
      await expectFails(
        insertJob(migrator, a, { fileSha256: hash, status: "running", ...base }),
        UNIQUE,
        "ImportJob_fileSha256_key",
      );
      await expectFails(
        insertJob(migrator, a, {
          fileSha256: hash,
          status: "completed",
          finishedAt: confirmedAt,
          ...base,
        }),
        UNIQUE,
        "ImportJob_fileSha256_key",
      );
      // Validadas (varias subidas del mismo archivo), canceladas, vencidas y falladas no cuentan.
      await insertJob(migrator, a, { fileSha256: hash });
      await insertJob(migrator, a, { fileSha256: hash });
      await insertJob(migrator, a, {
        fileSha256: hash,
        status: "cancelled",
        finishedAt: confirmedAt,
      });
      await insertJob(migrator, a, {
        fileSha256: hash,
        status: "expired",
        finishedAt: confirmedAt,
      });
      await insertJob(migrator, a, {
        fileSha256: hash,
        status: "failed",
        failureCode: "STATE_CHANGED",
        finishedAt: confirmedAt,
        ...base,
      });
      // La unicidad es por tenant.
      await insertJob(migrator, b, {
        fileSha256: hash,
        status: "confirmed",
        confirmedBy: b.ownerId,
        confirmedAt,
      });
    });
  });

  describe("ImportJob · maquina de estados (disparador, rol `app`)", () => {
    it("nace validada; `app` no inserta otro estado", async () => {
      await expectFails(
        asTenant(a.id, (c) =>
          insertJob(c, a, { status: "confirmed", confirmedAt: new Date(), confirmedBy: a.ownerId }),
        ),
        CHECK,
        "ImportJob_status_insert_check",
      );
      await asTenant(a.id, (c) => insertJob(c, a));
    });

    it("recorre validated → confirmed → running → completed y despues no se modifica", async () => {
      const id = await asTenant(a.id, (c) => insertJob(c, a));
      await asTenant(a.id, (c) => confirm(c, a, id));
      await asTenant(a.id, (c) =>
        c.query(`UPDATE "ImportJob" SET "status" = 'running' WHERE "id" = $1`, [id]),
      );
      await asTenant(a.id, (c) =>
        c.query(
          `UPDATE "ImportJob" SET "status" = 'completed', "finishedAt" = now(), "summary" = $2::jsonb WHERE "id" = $1`,
          [id, summary()],
        ),
      );
      for (const status of ["validated", "running", "failed", "cancelled"]) {
        await expectFails(
          asTenant(a.id, (c) =>
            c.query(`UPDATE "ImportJob" SET "status" = $2 WHERE "id" = $1`, [id, status]),
          ),
          CHECK,
          "ImportJob_terminal_immutable_check",
        );
      }
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`UPDATE "ImportJob" SET "summary" = $2::jsonb WHERE "id" = $1`, [id, summary()]),
        ),
        CHECK,
        "ImportJob_terminal_immutable_check",
      );
    });

    it("rechaza saltos de estado y marcha atras", async () => {
      const id = await asTenant(a.id, (c) => insertJob(c, a));
      for (const status of ["running", "completed", "failed"]) {
        await expectFails(
          asTenant(a.id, (c) =>
            c.query(`UPDATE "ImportJob" SET "status" = $2 WHERE "id" = $1`, [id, status]),
          ),
          CHECK,
          "ImportJob_status_transition_check",
        );
      }
      await asTenant(a.id, (c) => confirm(c, a, id));
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(
            `UPDATE "ImportJob" SET "status" = 'validated', "confirmedAt" = NULL, "confirmedBy" = NULL WHERE "id" = $1`,
            [id],
          ),
        ),
        CHECK,
        "ImportJob_status_transition_check",
      );
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(
            `UPDATE "ImportJob" SET "status" = 'cancelled', "finishedAt" = now(), "confirmedAt" = NULL, "confirmedBy" = NULL WHERE "id" = $1`,
            [id],
          ),
        ),
        CHECK,
        "ImportJob_status_transition_check",
      );
      // Confirmada, falla (sin pasar por `running`: el rollback completo de L20-15) con su codigo.
      await asTenant(a.id, (c) =>
        c.query(
          `UPDATE "ImportJob" SET "status" = 'failed', "failureCode" = 'OPENING_UNBALANCED', "finishedAt" = now() WHERE "id" = $1`,
          [id],
        ),
      );
    });

    it("cancela y vence solo desde `validated`", async () => {
      for (const status of ["cancelled", "expired"]) {
        const id = await asTenant(a.id, (c) => insertJob(c, a));
        await asTenant(a.id, (c) =>
          c.query(`UPDATE "ImportJob" SET "status" = $2, "finishedAt" = now() WHERE "id" = $1`, [
            id,
            status,
          ]),
        );
      }
      const confirmedId = await asTenant(a.id, (c) => insertJob(c, a));
      await asTenant(a.id, (c) => confirm(c, a, confirmedId));
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(
            `UPDATE "ImportJob" SET "status" = 'expired', "finishedAt" = now() WHERE "id" = $1`,
            [confirmedId],
          ),
        ),
        CHECK,
        "ImportJob_status_transition_check",
      );
    });

    it("el archivo, los conteos de filas, el vencimiento y el autor no cambian; omitir filas y la confirmacion se deciden al confirmar", async () => {
      const id = await asTenant(a.id, (c) => insertJob(c, a, { rowsTotal: 2, rowsError: 1 }));
      for (const set of [
        `"fileSha256" = '${sha()}'`,
        `"fileFormat" = 'xlsx'`,
        `"sizeBytes" = 5`,
        `"rowsTotal" = 9`,
        `"rowsError" = 0`,
        `"expiresAt" = now()`,
        `"createdBy" = '${a.agentId}'`,
      ]) {
        await expectFails(
          asTenant(a.id, (c) => c.query(`UPDATE "ImportJob" SET ${set} WHERE "id" = $1`, [id])),
          CHECK,
          "ImportJob_immutable_columns_check",
        );
      }
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`UPDATE "ImportJob" SET "skipInvalidRows" = true WHERE "id" = $1`, [id]),
        ),
        CHECK,
        "ImportJob_skipInvalidRows_decision_check",
      );
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(
            `UPDATE "ImportJob" SET "confirmedAt" = now(), "confirmedBy" = $2 WHERE "id" = $1`,
            [id, a.ownerId],
          ),
        ),
        CHECK,
        "ImportJob_confirmation_once_check",
      );
      // Confirmar sin omitir con filas con error: lo frena el CHECK (L20-10); omitiendolas, pasa.
      await expectFails(
        asTenant(a.id, (c) => confirm(c, a, id, false)),
        CHECK,
        "ImportJob_skipInvalidRows_check",
      );
      await asTenant(a.id, (c) => confirm(c, a, id, true));
    });
  });

  describe("ImportRow · CHECK y UNIQUE", () => {
    let jobA: string;
    beforeAll(async () => {
      jobA = await insertJob(migrator, a);
    });
    let n = 0;
    const rowNo = () => 100 + ++n;

    it("hoja, numero de fila, estado y datos", async () => {
      await expectFails(insertRow(migrator, a, jobA, { sheet: "otra", rowNo: rowNo() }), CHECK);
      for (const sheet of IMPORT_SHEETS) {
        await insertRow(migrator, a, jobA, { sheet, rowNo: rowNo() });
      }
      for (const bad of [0, MAX_IMPORT_ROWS + 1]) {
        await expectFails(
          insertRow(migrator, a, jobA, { rowNo: bad }),
          CHECK,
          "ImportRow_rowNo_check",
        );
      }
      await expectFails(
        insertRow(migrator, a, jobA, { status: "otro", rowNo: rowNo() }),
        CHECK,
        "ImportRow_status_check",
      );
      for (const data of ["[]", '"texto"', "5", JSON.stringify({ x: "y".repeat(20_001) })]) {
        await expectFails(
          insertRow(migrator, a, jobA, { data, rowNo: rowNo() }),
          CHECK,
          "ImportRow_data_check",
        );
      }
      // Una fila con los datos vaciados (NULL) es valida.
      await insertRow(migrator, a, jobA, { data: null, rowNo: rowNo() });
    });

    it("UNIQUE: una fila por hoja y numero dentro del trabajo", async () => {
      const no = rowNo();
      await insertRow(migrator, a, jobA, { rowNo: no });
      await expectFails(insertRow(migrator, a, jobA, { rowNo: no }), UNIQUE, "ImportRow_row_key");
      await insertRow(migrator, a, jobA, { rowNo: no, sheet: "properties" });
    });

    it("errors (SEC-30): solo {field, code}, con codigo del enum; nunca el valor", async () => {
      const ok = [{ field: "documento", code: "INVALID_DOCUMENT" }];
      await insertRow(migrator, a, jobA, {
        status: "error",
        errors: JSON.stringify(ok),
        rowNo: rowNo(),
      });
      for (const code of IMPORT_ROW_ERROR_CODES) {
        await insertRow(migrator, a, jobA, {
          status: "error",
          errors: JSON.stringify([{ field: "campo", code }]),
          rowNo: rowNo(),
        });
      }
      const bad: unknown[] = [
        [{ field: "documento", code: "INVALID_DOCUMENT", value: "20-12345678-3" }],
        [{ field: "documento", code: "CODIGO_INVENTADO" }],
        [{ field: "documento" }],
        [{ code: "INVALID_DOCUMENT" }],
        [{ field: "", code: "INVALID_DOCUMENT" }],
        [{ field: "x".repeat(61), code: "INVALID_DOCUMENT" }],
        [{ field: 5, code: "INVALID_DOCUMENT" }],
        ["INVALID_DOCUMENT"],
        { field: "documento", code: "INVALID_DOCUMENT" },
        "INVALID_DOCUMENT",
        Array.from({ length: 51 }, () => ok[0]),
      ];
      for (const errors of bad) {
        await expectFails(
          insertRow(migrator, a, jobA, {
            status: "error",
            errors: JSON.stringify(errors),
            rowNo: rowNo(),
          }),
          CHECK,
          "ImportRow_errors_check",
        );
      }
    });

    it("una fila con error tiene errores; una valida o aplicada, no; una omitida conserva los suyos", async () => {
      await expectFails(
        insertRow(migrator, a, jobA, { status: "error", rowNo: rowNo() }),
        CHECK,
        "ImportRow_errors_status_check",
      );
      await expectFails(
        insertRow(migrator, a, jobA, {
          status: "valid",
          errors: JSON.stringify([{ field: "documento", code: "INVALID_DOCUMENT" }]),
          rowNo: rowNo(),
        }),
        CHECK,
        "ImportRow_errors_status_check",
      );
      await insertRow(migrator, a, jobA, {
        status: "skipped",
        errors: JSON.stringify([{ field: "documento", code: "INVALID_DOCUMENT" }]),
        rowNo: rowNo(),
      });
      await insertRow(migrator, a, jobA, { status: "skipped", rowNo: rowNo() });
    });

    it("entidad creada: tipo e id juntos, solo en `applied`, y la de la hoja (propietarios y depositos no crean una)", async () => {
      const id = randomUUID();
      const entityOf: Record<string, string | null> = {
        people: "person",
        properties: "property",
        contracts: "lease_contract",
        opening_lessee: "installment",
        opening_owner: null,
        opening_deposit: null,
        opening_cash: "cash_account",
      };
      for (const [sheet, entity] of Object.entries(entityOf)) {
        await insertRow(migrator, a, jobA, {
          sheet,
          status: "applied",
          createdEntityType: entity,
          createdEntityId: entity ? id : null,
          rowNo: rowNo(),
        });
        // El tipo de otra hoja no entra.
        const other = entity === "person" ? "property" : "person";
        await expectFails(
          insertRow(migrator, a, jobA, {
            sheet,
            status: "applied",
            createdEntityType: other,
            createdEntityId: id,
            rowNo: rowNo(),
          }),
          CHECK,
          "ImportRow_createdEntity_sheet_check",
        );
      }
      await expectFails(
        insertRow(migrator, a, jobA, {
          status: "applied",
          createdEntityType: "person",
          rowNo: rowNo(),
        }),
        CHECK,
        "ImportRow_createdEntity_check",
      );
      await expectFails(
        insertRow(migrator, a, jobA, {
          status: "valid",
          createdEntityType: "person",
          createdEntityId: id,
          rowNo: rowNo(),
        }),
        CHECK,
        "ImportRow_createdEntity_check",
      );
      await expectFails(
        insertRow(migrator, a, jobA, {
          status: "applied",
          createdEntityType: "persona",
          createdEntityId: id,
          rowNo: rowNo(),
        }),
        CHECK,
        "ImportRow_createdEntityType_check",
      );
    });
  });

  describe("ImportRow · disparador (rol `app`)", () => {
    it("las filas entran con la importacion validada y nacen validas o con error", async () => {
      const id = await asTenant(a.id, (c) => insertJob(c, a));
      await asTenant(a.id, (c) => insertRow(c, a, id, { rowNo: 1 }));
      await expectFails(
        asTenant(a.id, (c) => insertRow(c, a, id, { status: "applied", rowNo: 2 })),
        CHECK,
        "ImportRow_status_insert_check",
      );
      await asTenant(a.id, (c) => confirm(c, a, id));
      await expectFails(
        asTenant(a.id, (c) => insertRow(c, a, id, { rowNo: 3 })),
        CHECK,
        "ImportRow_insert_job_check",
      );
    });

    it("un dato personal se vacia pero no se reescribe; el lugar y los errores no cambian", async () => {
      const jobId = await asTenant(a.id, (c) => insertJob(c, a));
      const rowId = await asTenant(a.id, (c) => insertRow(c, a, jobId, { rowNo: 1 }));
      const errorRowId = await asTenant(a.id, (c) =>
        insertRow(c, a, jobId, {
          rowNo: 2,
          status: "error",
          errors: JSON.stringify([{ field: "documento", code: "INVALID_DOCUMENT" }]),
        }),
      );
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`UPDATE "ImportRow" SET "data" = '{"nombre":"Otro"}'::jsonb WHERE "id" = $1`, [
            rowId,
          ]),
        ),
        CHECK,
        "ImportRow_data_clear_only_check",
      );
      for (const set of [`"rowNo" = 50`, `"sheet" = 'properties'`, `"errors" = '[]'::jsonb`]) {
        await expectFails(
          asTenant(a.id, (c) =>
            c.query(`UPDATE "ImportRow" SET ${set} WHERE "id" = $1`, [errorRowId]),
          ),
          CHECK,
          "ImportRow_immutable_columns_check",
        );
      }
      await asTenant(a.id, (c) =>
        c.query(`UPDATE "ImportRow" SET "data" = NULL WHERE "id" = $1`, [rowId]),
      );
      const { rows } = await migrator.query<{ data: unknown }>(
        `SELECT "data" FROM "ImportRow" WHERE "id" = $1`,
        [rowId],
      );
      expect(rows[0]?.data).toBeNull();
    });

    it("una fila se aplica solo con la importacion confirmada, y una con error solo se omite", async () => {
      const jobId = await asTenant(a.id, (c) => insertJob(c, a, { rowsTotal: 2, rowsError: 1 }));
      const valid = await asTenant(a.id, (c) => insertRow(c, a, jobId, { rowNo: 1 }));
      const invalid = await asTenant(a.id, (c) =>
        insertRow(c, a, jobId, {
          rowNo: 2,
          status: "error",
          errors: JSON.stringify([{ field: "documento", code: "INVALID_DOCUMENT" }]),
        }),
      );
      const apply = (rowId: string) => (c: Client) =>
        c.query(
          `UPDATE "ImportRow" SET "status" = 'applied', "createdEntityType" = 'person', "createdEntityId" = $2 WHERE "id" = $1`,
          [rowId, randomUUID()],
        );
      await expectFails(asTenant(a.id, apply(valid)), CHECK, "ImportRow_apply_job_check");
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`UPDATE "ImportRow" SET "status" = 'skipped' WHERE "id" = $1`, [valid]),
        ),
        CHECK,
        "ImportRow_status_transition_check",
      );
      await asTenant(a.id, (c) => confirm(c, a, jobId, true));
      await expectFails(asTenant(a.id, apply(invalid)), CHECK, "ImportRow_status_transition_check");
      await asTenant(a.id, (c) =>
        c.query(`UPDATE "ImportRow" SET "status" = 'skipped' WHERE "id" = $1`, [invalid]),
      );
      await asTenant(a.id, apply(valid));
      // Aplicada: no vuelve a otro estado ni cambia la entidad.
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`UPDATE "ImportRow" SET "status" = 'valid' WHERE "id" = $1`, [valid]),
        ),
        CHECK,
        "ImportRow_status_transition_check",
      );
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`UPDATE "ImportRow" SET "createdEntityId" = $2 WHERE "id" = $1`, [
            valid,
            randomUUID(),
          ]),
        ),
        CHECK,
        "ImportRow_createdEntity_once_check",
      );
    });

    it("las filas solo se borran con la importacion terminada (el barrido, bajo RLS)", async () => {
      const jobId = await asTenant(a.id, (c) => insertJob(c, a));
      const rowId = await asTenant(a.id, (c) => insertRow(c, a, jobId, { rowNo: 1 }));
      await expectFails(
        asTenant(a.id, (c) => c.query(`DELETE FROM "ImportRow" WHERE "id" = $1`, [rowId])),
        CHECK,
        "ImportRow_delete_job_check",
      );
      await asTenant(a.id, (c) =>
        c.query(
          `UPDATE "ImportJob" SET "status" = 'cancelled', "finishedAt" = now() WHERE "id" = $1`,
          [jobId],
        ),
      );
      const deleted = await asTenant(a.id, (c) =>
        c.query(`DELETE FROM "ImportRow" WHERE "id" = $1`, [rowId]),
      );
      expect(deleted.rowCount).toBe(1);
    });
  });

  describe("aislamiento entre tenants (SEC-19, SEC-20)", () => {
    it("FK compuestas: una fila no apunta al trabajo de otro tenant ni un trabajo al usuario de otro", async () => {
      await expectFails(
        asTenant(a.id, (c) => insertRow(c, a, b.importJobId, { rowNo: 3000 })),
        FK,
        "ImportRow_job_fkey",
      );
      await expectFails(
        asTenant(a.id, (c) => insertJob(c, a, { createdBy: b.ownerId })),
        FK,
        "ImportJob_createdBy_fkey",
      );
      await expectFails(
        asTenant(a.id, (c) => insertJob(c, a, { status: "validated", confirmedBy: b.ownerId })),
        CHECK,
        "ImportJob_confirmed_check",
      );
    });

    it("WITH CHECK: un tenant no escribe filas con el tenantId de otro", async () => {
      await expectFails(
        asTenant(a.id, (c) => insertJob(c, b)),
        PRIVILEGE,
      );
      await expectFails(
        asTenant(a.id, (c) => insertRow(c, b, b.importJobId, { rowNo: 3001 })),
        PRIVILEGE,
      );
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`INSERT INTO "ManagementStats" ("tenantId","refreshedAt") VALUES ($1, now())`, [
            b.id,
          ]),
        ),
        PRIVILEGE,
      );
    });

    it("cada tenant lee solo lo suyo; sin tenant, nada (falla cerrada)", async () => {
      for (const [mine, other] of [
        [a, b],
        [b, a],
      ] as const) {
        await asTenant(mine.id, async (c) => {
          for (const table of ["ImportJob", "ImportRow", "ManagementStats"]) {
            const rows = await c.query<{ tenantId: string }>(
              `SELECT DISTINCT "tenantId" FROM "${table}"`,
            );
            expect(
              rows.rows.map((r) => r.tenantId),
              table,
            ).toEqual([mine.id]);
          }
          const foreign = await c.query(`SELECT 1 FROM "ImportJob" WHERE "id" = $1`, [
            other.importJobId,
          ]);
          expect(foreign.rowCount).toBe(0);
          const touched = await c.query(
            `UPDATE "ImportRow" SET "updatedAt" = now() WHERE "jobId" = $1`,
            [other.importJobId],
          );
          expect(touched.rowCount).toBe(0);
          const removed = await c.query(`DELETE FROM "ImportRow" WHERE "jobId" = $1`, [
            other.importJobId,
          ]);
          expect(removed.rowCount).toBe(0);
        });
      }
      await inContext({}, async (c) => {
        for (const table of ["ImportJob", "ImportRow", "ManagementStats"]) {
          expect((await c.query(`SELECT 1 FROM "${table}"`)).rowCount, table).toBe(0);
        }
      });
    });

    it("`system` y `superadmin` no ven ni escriben `ImportJob` ni `ImportRow`, aunque fijen un tenant (SEC-19, SEC-20)", async () => {
      for (const role of ["superadmin", "system"]) {
        await inContext({ role, tenantId: a.id }, async (c) => {
          for (const table of ["ImportJob", "ImportRow"]) {
            expect((await c.query(`SELECT 1 FROM "${table}"`)).rowCount, `${role} ${table}`).toBe(
              0,
            );
          }
        });
        await expectFails(
          inContext({ role, tenantId: a.id }, (c) => insertJob(c, a)),
          PRIVILEGE,
        );
      }
    });

    it("ManagementStats: el superadmin LEE los conteos de todos los tenants y no escribe; `system` no lee (SEC-19)", async () => {
      await inContext({ role: "superadmin" }, async (c) => {
        const { rows } = await c.query<{ tenantId: string; peopleCount: number }>(
          `SELECT "tenantId", "peopleCount" FROM "ManagementStats" ORDER BY "peopleCount"`,
        );
        const counts = Object.fromEntries(rows.map((r) => [r.tenantId, r.peopleCount]));
        expect(counts[a.id]).toBe(a.managementStatsPeopleCount);
        expect(counts[b.id]).toBe(b.managementStatsPeopleCount);
      });
      await expectFails(
        inContext({ role: "superadmin" }, (c) =>
          c.query(`INSERT INTO "ManagementStats" ("tenantId","refreshedAt") VALUES ($1, now())`, [
            a.id,
          ]),
        ),
        PRIVILEGE,
      );
      await inContext({ role: "superadmin" }, async (c) => {
        const updated = await c.query(`UPDATE "ManagementStats" SET "peopleCount" = 0`);
        expect(updated.rowCount).toBe(0);
      });
      await expectFails(
        inContext({ role: "superadmin" }, (c) => c.query(`DELETE FROM "ManagementStats"`)),
        PRIVILEGE,
      );
      await inContext({ role: "system" }, async (c) => {
        expect((await c.query(`SELECT 1 FROM "ManagementStats"`)).rowCount).toBe(0);
      });
      const { rows } = await migrator.query<{ peopleCount: number }>(
        `SELECT "peopleCount" FROM "ManagementStats" WHERE "tenantId" = $1`,
        [a.id],
      );
      expect(rows[0]?.peopleCount).toBe(a.managementStatsPeopleCount);
    });

    it("ManagementStats: una fila por tenant, solo conteos >= 0; el job del tenant la actualiza", async () => {
      await expectFails(
        asTenant(a.id, (c) =>
          c.query(`INSERT INTO "ManagementStats" ("tenantId","refreshedAt") VALUES ($1, now())`, [
            a.id,
          ]),
        ),
        UNIQUE,
        "ManagementStats_pkey",
      );
      await expectFails(
        asTenant(a.id, (c) => c.query(`UPDATE "ManagementStats" SET "documentsCount" = -1`)),
        CHECK,
        "ManagementStats_counts_check",
      );
      await asTenant(a.id, (c) =>
        c.query(`UPDATE "ManagementStats" SET "documentsCount" = 6, "refreshedAt" = now()`),
      );
      await asTenant(a.id, (c) =>
        c.query(`UPDATE "ManagementStats" SET "documentsCount" = 5, "refreshedAt" = now()`),
      );
      // Solo conteos: la tabla no tiene una columna de nombres, montos ni ids de nada.
      const columns = await migrator.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'ManagementStats' ORDER BY column_name`,
      );
      expect(columns.rows.map((r) => r.column_name)).toEqual([
        "activeContractsCount",
        "createdAt",
        "documentsCount",
        "lastLedgerActivityAt",
        "ledgerTransactionsCount",
        "managedPropertiesCount",
        "peopleCount",
        "refreshedAt",
        "tenantId",
        "updatedAt",
      ]);
    });
  });

  it("down quita las tablas y las funciones y restaura el CHECK de OutboxJob; up las vuelve a crear (up/down/up)", async () => {
    const api = createMigrator(sequelize);
    const toRevert = revertedDownTo(NAME);
    expect(toRevert).toEqual([NAME]);
    const tablesOf = async () =>
      (
        await migrator.query<{ relname: string }>(
          `SELECT relname FROM pg_class WHERE relkind = 'r'
             AND relname IN ('ImportJob','ImportRow','ManagementStats') ORDER BY relname`,
        )
      ).rows.map((r) => r.relname);
    const functionsOf = async () =>
      (
        await migrator.query<{ proname: string }>(
          `SELECT proname FROM pg_proc WHERE proname IN ('import_job_guard','import_row_guard') ORDER BY proname`,
        )
      ).rows.map((r) => r.proname);
    expect(await tablesOf()).toEqual(["ImportJob", "ImportRow", "ManagementStats"]);
    expect(await functionsOf()).toEqual(["import_job_guard", "import_row_guard"]);
    // Un job `management_import` en la cola se retira con el `down` (el CHECK anterior no lo admite).
    await migrator.query(
      `INSERT INTO "OutboxJob" ("tenantId","type","idempotencyKey") VALUES ($1,'management_import',$2)`,
      [a.id, `down-${randomUUID()}`],
    );

    const reverted = await api.down({ step: toRevert.length });
    expect(reverted.map((m) => m.name)).toEqual(toRevert);
    expect(await tablesOf()).toEqual([]);
    expect(await functionsOf()).toEqual([]);
    await expectFails(
      migrator.query(
        `INSERT INTO "OutboxJob" ("tenantId","type","idempotencyKey") VALUES ($1,'management_import',$2)`,
        [a.id, `down-${randomUUID()}`],
      ),
      CHECK,
      "OutboxJob_type_check",
    );
    const checkDef = await migrator.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'OutboxJob_type_check'`,
    );
    for (const type of OUTBOX_JOB_TYPES.filter((t) => t !== "management_import")) {
      expect(checkDef.rows[0]?.def).toContain(`'${type}'`);
    }

    const applied = await api.up();
    expect(applied.map((m) => m.name)).toEqual(migrationsFrom(NAME));
    expect(await tablesOf()).toEqual(["ImportJob", "ImportRow", "ManagementStats"]);
    expect(await functionsOf()).toEqual(["import_job_guard", "import_row_guard"]);
    const back = await migrator.query<{ relname: string; rls: boolean; forced: boolean }>(
      `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class
        WHERE relname IN ('ImportJob','ImportRow','ManagementStats') AND relkind = 'r' ORDER BY relname`,
    );
    expect(back.rows).toEqual(
      ["ImportJob", "ImportRow", "ManagementStats"].map((relname) => ({
        relname,
        rls: true,
        forced: true,
      })),
    );
    // Vuelve a aceptar el tipo y la tabla funciona.
    await migrator.query(
      `INSERT INTO "OutboxJob" ("tenantId","type","idempotencyKey") VALUES ($1,'management_import',$2)`,
      [a.id, `up-${randomUUID()}`],
    );
    await insertJob(migrator, a);
  });
});
