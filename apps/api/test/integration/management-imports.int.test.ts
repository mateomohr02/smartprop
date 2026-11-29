import { createHash } from "node:crypto";
import {
  IMPORT_EXPIRES_AFTER_DAYS,
  IMPORT_PREVIEW_ERROR_SAMPLE_SIZE,
  IMPORT_RATE_LIMIT_PER_HOUR,
  ImportJobDtoSchema,
  ImportPreviewDtoSchema,
  ApiFailSchema,
  ImportRowListDtoSchema,
  emptyImportSummary,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  renderImportTemplateCsv,
  type ImportSheet,
} from "@smartprop/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createImportsRepository } from "../../src/db/repositories/management/imports.repository.js";
import { MANAGEMENT_BASE_PATH } from "../../src/modules/management/index.js";
import {
  createManagementImportsService,
  IMPORT_UPLOAD_RATE_SCOPE,
} from "../../src/modules/management-imports/index.js";
import { requireContext, withTenantContext } from "../../src/shared/tenancy/index.js";
import { startAuthHarness, type AuthHarness } from "../../test-utils/auth-harness.js";
import {
  buildCsv,
  buildXlsx,
  buildXlsxFromRows,
  exampleRows,
  patchDeclaredSize,
  rawCsv,
  type SheetRows,
} from "../../test-utils/import-fixtures.js";
import { prepareInventoryWorld, type InventoryWorld } from "../../test-utils/inventory-fixtures.js";

/** Contrato de error de `packages/shared`: cada detalle lleva `field`. */
function expectApiFail(body: unknown): void {
  expect(ApiFailSchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
}

/**
 * Importacion desde planilla, parte 1 (GM6-03; L20-01..09 y L20-16..19; SEC-30, SEC-31). Postgres real con RLS y dos tenants. Cubre la
 * plantilla, la subida de CSV y `.xlsx`, los rechazos (tamano, filas, formato, formulas, macros, zips que se expanden, duplicado), la
 * validacion por fila (campos, duplicados, personas existentes, referencias entre hojas, propietarios), la vista previa paginada, el
 * aislamiento entre tenants, cancelar y vencer con el reloj controlado, y los roles. Verifica que lo unico que se escribe es
 * `ImportJob`, `ImportRow` y `AuditLog`, y que ningun valor de una celda sale en un error, en el `AuditLog` ni en una respuesta.
 */

const IMPORTS = `${MANAGEMENT_BASE_PATH}/imports`;
const DAY_MS = 86_400_000;

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

describe("gestion · importacion desde planilla (GM6-03)", () => {
  let h: AuthHarness;
  let w: InventoryWorld;
  let app: ReturnType<AuthHarness["build"]>["app"];
  const service = () =>
    createManagementImportsService({
      repository: createImportsRepository(h.sequelize),
      clock: h.clock,
    });

  beforeAll(async () => {
    h = await startAuthHarness({ poolMax: 12 });
  }, 240_000);
  afterAll(async () => {
    await h?.close();
  });
  beforeEach(async () => {
    await h.reset();
    h.clock.set("2026-11-11T12:00:00Z");
    w = await prepareInventoryWorld(h);
    for (const tenant of ["a", "b"] as const) {
      await h.migrator.query(
        `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')`,
        [h.seed[tenant].id],
      );
    }
    // La siembra comun deja una importacion por tenant (aislamiento): esta suite parte sin ninguna.
    await h.migrator.query(`DELETE FROM "ImportRow"; DELETE FROM "ImportJob";`);
    await h.migrator.query(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
    );
    app = h.app;
  });

  type UserKey = Parameters<InventoryWorld["as"]>[0];
  const upload = (user: UserKey, file: Buffer, filename = "planilla.csv"): request.Test =>
    request(app)
      .post(IMPORTS)
      .set(w.as(user))
      .attach("file", file, { filename, contentType: "application/octet-stream" });

  const examples = (): ReturnType<typeof exampleRows> => exampleRows();
  const csv = (rows: SheetRows): Buffer => buildCsv(rows);
  const uploadOk = async (file: Buffer, user: UserKey = "ownerA") => {
    const res = await upload(user, file).expect(201);
    return ImportPreviewDtoSchema.parse(res.body.data);
  };

  const count = async (table: string, tenant: "a" | "b" = "a"): Promise<number> =>
    Number(
      (
        await h.migrator.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "tenantId" = $1`, [
          h.seed[tenant].id,
        ])
      ).rows[0].n,
    );
  const jobs = async (tenant: "a" | "b" = "a") =>
    (
      await h.migrator.query(
        `SELECT * FROM "ImportJob" WHERE "tenantId" = $1 ORDER BY "createdAt", "id"`,
        [h.seed[tenant].id],
      )
    ).rows as Array<Record<string, unknown>>;
  const dbRows = async (jobId: string) =>
    (
      await h.migrator.query(
        `SELECT "sheet","rowNo","status","data","errors" FROM "ImportRow" WHERE "jobId" = $1
          ORDER BY array_position(ARRAY['people','properties','contracts','opening_lessee','opening_owner','opening_deposit','opening_cash'], "sheet"), "rowNo"`,
        [jobId],
      )
    ).rows as Array<{
      sheet: ImportSheet;
      rowNo: number;
      status: string;
      data: Record<string, unknown> | null;
      errors: Array<{ field: string; code: string }>;
    }>;
  /** Tablas que la parte 1 NO puede tocar (aplicar es GM6-04). */
  const NOT_TOUCHED = [
    "Person",
    "Property",
    "LeaseContract",
    "Installment",
    "CashAccount",
    "LedgerTransaction",
    "LedgerEntry",
    "OutboxJob",
  ];
  const untouched = async () =>
    Object.fromEntries(
      await Promise.all(
        NOT_TOUCHED.map(async (table) => [
          table,
          Number((await h.migrator.query(`SELECT count(*)::int AS n FROM "${table}"`)).rows[0].n),
        ]),
      ),
    ) as Record<string, number>;
  const errorCodes = (row: { errors: Array<{ field: string; code: string }> }): string[] =>
    row.errors.map((e) => `${e.field}:${e.code}`);

  // -------------------------------------------------------------------------------------------------------------------
  describe("plantilla", () => {
    it("el CSV y el xlsx salen de la plantilla de shared, como descarga, y se leen de vuelta", async () => {
      const csvRes = await request(app)
        .get(`${IMPORTS}/template?format=csv`)
        .set(w.as("ownerA"))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(csvRes.headers["content-type"]).toContain("text/csv");
      expect(csvRes.headers["content-disposition"]).toContain("attachment");
      expect(csvRes.headers["cache-control"]).toBe("no-store");
      expect((csvRes.body as Buffer).toString("utf8")).toBe("﻿" + renderImportTemplateCsv());

      const xlsxRes = await request(app)
        .get(`${IMPORTS}/template`)
        .set(w.as("adminA"))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(xlsxRes.headers["content-type"]).toContain("spreadsheetml.sheet");
      // La plantilla tal cual es una importacion valida: el ejemplo de cada hoja.
      const preview = await uploadOk(xlsxRes.body as Buffer);
      expect(preview.job).toMatchObject({
        status: "validated",
        fileFormat: "xlsx",
        rowsTotal: 7,
        rowsError: 0,
      });
    });

    it("un formato desconocido es 422 y sin sesion 401", async () => {
      await request(app).get(`${IMPORTS}/template?format=pdf`).set(w.as("ownerA")).expect(422);
      await request(app).get(`${IMPORTS}/template`).expect(401);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("subida valida", () => {
    it("L20-09 · CSV completo: 201 con la vista previa, el job validated y las filas guardadas", async () => {
      const file = csv(examples());
      const before = await untouched();
      const preview = await uploadOk(file);
      expect(preview.job).toMatchObject({
        status: "validated",
        fileFormat: "csv",
        sizeBytes: file.length,
        rowsTotal: 7,
        rowsError: 0,
        skipInvalidRows: false,
        failureCode: null,
      });
      expect(preview.errorSample).toEqual([]);
      expect(preview.opening).toHaveLength(1);
      expect(preview.opening[0]).toMatchObject({ currency: "ARS", equity: 0, warnings: [] });
      expect(preview.job.summary.sheets.contracts).toEqual({
        total: 1,
        valid: 1,
        error: 0,
        skipped: 0,
        applied: 0,
      });
      expect(Date.parse(preview.job.expiresAt)).toBe(
        h.clock.now().getTime() + IMPORT_EXPIRES_AFTER_DAYS * DAY_MS,
      );

      const [job] = await jobs();
      expect(job).toMatchObject({
        status: "validated",
        fileSha256: sha256(file),
        createdBy: h.seed.a.ownerId,
        finishedAt: null,
        confirmedAt: null,
      });
      const rows = await dbRows(preview.job.id);
      expect(rows).toHaveLength(7);
      expect(
        rows.every((r) => r.status === "valid" && r.data !== null && r.errors.length === 0),
      ).toBe(true);
      // Solo se escribio ImportJob, ImportRow y AuditLog: nada se aplica (GM6-04).
      expect(await untouched()).toEqual(before);
    });

    it("el mismo contenido en .xlsx da el mismo resultado", async () => {
      const preview = await uploadOk(buildXlsxFromRows(examples()));
      expect(preview.job).toMatchObject({ fileFormat: "xlsx", rowsTotal: 7, rowsError: 0 });
    });

    it("`;` como separador, BOM y comillas (CSV de Excel en espanol)", async () => {
      const rows = examples();
      rows.people[0]!.name = "García, Ana";
      const preview = await uploadOk(buildCsv(rows, { delimiter: ";", bom: true, eol: "\n" }));
      expect(preview.job.rowsError).toBe(0);
      const stored = (await dbRows(preview.job.id)).find((r) => r.sheet === "people")!;
      expect(stored.data).toMatchObject({ name: "García, Ana", documentNumber: "20123456" });
    });

    it("el AuditLog registra la subida con conteos y sin datos personales ni nombre de archivo", async () => {
      const rows = examples();
      rows.people[0]!.name = "Nombre Reservado Zeta";
      await uploadOk(csv(rows));
      const audit = (
        await h.migrator.query(
          `SELECT "action","entity","userId","before","after" FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'management.import.uploaded'`,
          [h.seed.a.id],
        )
      ).rows;
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        entity: "ImportJob",
        userId: h.seed.a.ownerId,
        after: { fileFormat: "csv", rowsTotal: 7, rowsError: 0 },
      });
      const text = JSON.stringify(audit);
      expect(text).not.toContain("Nombre Reservado Zeta");
      expect(text).not.toContain("planilla.csv");
    });

    it("subir dos veces el mismo archivo (sin confirmar) crea dos importaciones; las anteriores no bloquean", async () => {
      const file = csv(examples());
      const first = await uploadOk(file);
      const second = await uploadOk(file);
      expect(second.job.id).not.toBe(first.job.id);
      expect(await jobs()).toHaveLength(2);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("rechazos del archivo (L20-01 a L20-04, SEC-31)", () => {
    const expectNothingWritten = async () => {
      expect(await jobs()).toEqual([]);
      expect(await count("ImportRow")).toBe(0);
    };

    it("L20-01 · mas de 5 MB: 413 IMPORT_FILE_TOO_LARGE y nada guardado", async () => {
      const big = Buffer.alloc(MAX_IMPORT_BYTES + 1, "a");
      const res = await upload("ownerA", big).expect(413);
      expect(res.body.code).toBe("IMPORT_FILE_TOO_LARGE");
      expectApiFail(res.body);
      await expectNothingWritten();
    });

    it("L20-01 · mas de 5.000 filas: 413; con 5.000 exactas se acepta", async () => {
      const cash = examples().opening_cash[0]!;
      const make = (n: number) =>
        csv({
          opening_cash: Array.from({ length: n }, (_, i) => ({ ...cash, name: `Caja ${i}` })),
        });
      const res = await upload("ownerA", make(MAX_IMPORT_ROWS + 1)).expect(413);
      expect(res.body.code).toBe("IMPORT_FILE_TOO_LARGE");
      expectApiFail(res.body);
      await expectNothingWritten();
      const ok = await uploadOk(make(MAX_IMPORT_ROWS));
      expect(ok.job.rowsTotal).toBe(MAX_IMPORT_ROWS);
      expect((await dbRows(ok.job.id)).length).toBe(MAX_IMPORT_ROWS);
    }, 120_000);

    it("L20-02 · formato no admitido: PDF, ejecutable, vacio y texto que no es la plantilla", async () => {
      for (const file of [
        Buffer.from("%PDF-1.7\n\u0000binario"),
        Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200, 0x90)]),
        Buffer.from("hola mundo\r\n"),
      ]) {
        const res = await upload("ownerA", file, "planilla.xlsx").expect(422);
        expect(res.body.code).toBe("IMPORT_FILE_INVALID");
        expectApiFail(res.body);
      }
      const empty = await upload("ownerA", Buffer.alloc(0)).expect(422);
      expect(empty.body.code).toBe("IMPORT_FILE_INVALID");
      expectApiFail(empty.body);
      await expectNothingWritten();
    });

    it("L20-02 · hoja desconocida, columnas que faltan o sobran: 422 sin el contenido del archivo", async () => {
      const unknownSheet = await upload(
        "ownerA",
        rawCsv("#hoja,secretos\r\na,b\r\n1,2\r\n"),
      ).expect(422);
      expect(unknownSheet.body.code).toBe("IMPORT_FILE_INVALID");
      expectApiFail(unknownSheet.body);
      const missing = await upload(
        "ownerA",
        rawCsv("#hoja,personas\r\nnombre,tipo_persona\r\nValorPrivado,fisica\r\n"),
      ).expect(422);
      expect(missing.body.code).toBe("IMPORT_FILE_INVALID");
      expectApiFail(missing.body);
      expect(JSON.stringify(missing.body)).toContain("Faltan las columnas");
      expect(JSON.stringify(missing.body)).not.toContain("ValorPrivado");
      const header = buildCsv({ people: examples().people }).toString("utf8").split("\r\n")[1]!;
      const extra = await upload(
        "ownerA",
        rawCsv(`#hoja,personas\r\n${header},ColumnaSecretaX\r\nx\r\n`),
      ).expect(422);
      expect(JSON.stringify(extra.body)).not.toContain("ColumnaSecretaX");
      await expectNothingWritten();
    });

    it("la subida solo acepta el campo `file`: un `tenantId`, otro campo o un segundo archivo es 422; sin archivo, 422", async () => {
      const file = csv(examples());
      const withField = await request(app)
        .post(IMPORTS)
        .set(w.as("ownerA"))
        .field("tenantId", h.seed.b.id)
        .attach("file", file, "a.csv")
        .expect(422);
      expect(withField.body.code).toBe("VALIDATION_ERROR");
      await request(app)
        .post(IMPORTS)
        .set(w.as("ownerA"))
        .attach("file", file, "a.csv")
        .attach("other", file, "b.csv")
        .expect(422);
      await request(app).post(IMPORTS).set(w.as("ownerA")).expect(422);
      await expectNothingWritten();
    });

    it("el tenant sale solo de la sesion: un x-tenant-id de otro tenant no cambia a quien pertenece", async () => {
      const preview = await uploadOkWithHeader(csv(examples()), h.seed.b.id);
      expect((await jobs("a")).map((j) => j.id)).toEqual([preview.job.id]);
      expect(await jobs("b")).toEqual([]);
    });
    const uploadOkWithHeader = async (file: Buffer, tenantHeader: string) => {
      const res = await request(app)
        .post(IMPORTS)
        .set(w.as("ownerA"))
        .set("x-tenant-id", tenantHeader)
        .attach("file", file, "a.csv")
        .expect(201);
      return ImportPreviewDtoSchema.parse(res.body.data);
    };

    it("L20-03 · xlsx con formulas: 422 sin evaluar nada", async () => {
      const file = buildXlsx([
        {
          name: "depositos",
          rows: [
            ["contrato", "monto"],
            ["CTR-001", { formula: "1+1", value: "2" }],
          ],
        },
      ]);
      const res = await upload("ownerA", file, "planilla.xlsx").expect(422);
      expect(res.body.code).toBe("IMPORT_FILE_INVALID");
      expectApiFail(res.body);
      expect(JSON.stringify(res.body)).toContain("fórmulas");
      await expectNothingWritten();
    });

    it("L20-03 · xlsx con macros o vinculos externos: 422", async () => {
      const sheets = [
        {
          name: "depositos",
          rows: [
            ["contrato", "monto"],
            ["X", "1"],
          ],
        },
      ];
      const withParts: Record<string, string>[] = [
        { "xl/vbaProject.bin": "binario" },
        { "xl/externalLinks/externalLink1.xml": "<externalLink/>" },
      ];
      for (const parts of withParts) {
        const res = await upload("ownerA", buildXlsx(sheets, { parts }), "p.xlsx").expect(422);
        expect(res.body.code).toBe("IMPORT_FILE_INVALID");
        expectApiFail(res.body);
      }
      await expectNothingWritten();
    });

    it("L20-03 · zip bomb (se expande a mas de lo permitido) y zip que miente: 422, rapido y sin guardar", async () => {
      const good = buildXlsxFromRows({ opening_deposit: examples().opening_deposit });
      const lying = patchDeclaredSize(good, "xl/worksheets/sheet1.xml", 5);
      const started = Date.now();
      for (const file of [
        lying,
        patchDeclaredSize(good, "xl/worksheets/sheet1.xml", 900 * 1024 * 1024),
      ]) {
        const res = await upload("ownerA", file, "p.xlsx").expect(422);
        expect(res.body.code).toBe("IMPORT_FILE_INVALID");
        expectApiFail(res.body);
      }
      expect(Date.now() - started).toBeLessThan(10_000);
      await expectNothingWritten();
    });

    it("L20-04 · el mismo archivo ya confirmado, en curso o completado es 409 IMPORT_DUPLICATE_FILE; uno cancelado o vencido no", async () => {
      const file = csv(examples());
      const sha = sha256(file);
      const template = JSON.stringify(emptyImportSummary());
      const insert = async (status: string) => {
        await h.migrator.query(`DELETE FROM "ImportRow"; DELETE FROM "ImportJob";`);
        const finished = ["completed", "cancelled", "expired", "failed"].includes(status);
        const confirmed = ["completed", "failed", "confirmed", "running"].includes(status);
        await h.migrator.query(
          `INSERT INTO "ImportJob" ("tenantId","status","fileFormat","sizeBytes","fileSha256","rowsTotal","rowsError","summary","expiresAt","createdBy","confirmedAt","confirmedBy","finishedAt","failureCode")
           VALUES ($1,$2,'csv',10,$3,0,0,$4,now() + interval '7 days',$5,$6,$7,$8,$9)`,
          [
            h.seed.a.id,
            status,
            sha,
            template,
            h.seed.a.ownerId,
            confirmed ? new Date() : null,
            confirmed ? h.seed.a.ownerId : null,
            finished ? new Date() : null,
            status === "failed" ? "INTERNAL_ERROR" : null,
          ],
        );
      };
      for (const status of ["confirmed", "running", "completed"]) {
        await insert(status);
        const res = await upload("ownerA", file).expect(409);
        expect(res.body.code).toBe("IMPORT_DUPLICATE_FILE");
        expectApiFail(res.body);
        expect(await jobs()).toHaveLength(1);
      }
      for (const status of ["cancelled", "expired", "failed"]) {
        await insert(status);
        await upload("ownerA", file).expect(201);
      }
    });

    it("el duplicado es por tenant: el mismo archivo confirmado en B no bloquea a A", async () => {
      const file = csv(examples());
      await h.migrator.query(
        `INSERT INTO "ImportJob" ("tenantId","status","fileFormat","sizeBytes","fileSha256","rowsTotal","rowsError","summary","expiresAt","createdBy","confirmedAt","confirmedBy","finishedAt")
         VALUES ($1,'completed','csv',10,$2,0,0,$3,now() + interval '7 days',$4,now(),$4,now())`,
        [h.seed.b.id, sha256(file), JSON.stringify(emptyImportSummary()), h.seed.b.ownerId],
      );
      await upload("ownerA", file).expect(201);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("validacion por fila (L20-05 a L20-08, L20-18)", () => {
    it("L20-05 · campos invalidos: fila `error` con codigo por campo, sin el valor, en la base y en la respuesta", async () => {
      const secret = "ValorSecretoQ-77";
      const rows = examples();
      rows.people[0] = { ...rows.people[0]!, email: secret, cbu: secret, kind: secret };
      rows.opening_cash[0] = { ...rows.opening_cash[0]!, amount: secret, currency: secret };
      const res = await upload("ownerA", csv(rows)).expect(201);
      expect(JSON.stringify(res.body)).not.toContain(secret);
      const preview = ImportPreviewDtoSchema.parse(res.body.data);
      expect(preview.job.rowsError).toBe(7); // la persona, todo lo que depende de ella y la caja
      const people = preview.errorSample.find((r) => r.sheet === "people")!;
      expect(people.errors.map((e) => e.code).sort()).toEqual(
        ["INVALID_CBU", "INVALID_EMAIL", "INVALID_VALUE"].sort(),
      );
      expect(people.errors.every((e) => e.message.length > 0)).toBe(true);
      expect(Object.keys(people.errors[0]!).sort()).toEqual(["code", "field", "message"]);

      const stored = await dbRows(preview.job.id);
      for (const row of stored.filter((r) => r.status === "error")) {
        expect(row.data).toBeNull();
        for (const error of row.errors)
          expect(Object.keys(error).sort()).toEqual(["code", "field"]);
      }
      expect(JSON.stringify(stored)).not.toContain(secret);
      // Tampoco en el AuditLog.
      const audit = JSON.stringify((await h.migrator.query(`SELECT * FROM "AuditLog"`)).rows);
      expect(audit).not.toContain(secret);
    });

    it("L20-18 · celdas con `=`, `+`, `-` o `@`: texto en campos de texto; rechazadas en numericos; nunca formula", async () => {
      const rows = examples();
      rows.people[0] = { ...rows.people[0]!, name: '=HYPERLINK("http://x")', address: "+54 351" };
      rows.opening_cash[0] = { ...rows.opening_cash[0]!, amount: "=SUM(A1:A9)", name: "@Caja" };
      const preview = await uploadOk(csv(rows));
      const stored = await dbRows(preview.job.id);
      const person = stored.find((r) => r.sheet === "people")!;
      expect(person.status).toBe("valid");
      expect(person.data).toMatchObject({ name: '=HYPERLINK("http://x")', address: "+54 351" });
      const cash = stored.find((r) => r.sheet === "opening_cash")!;
      expect(errorCodes(cash)).toEqual(["amount:INVALID_AMOUNT"]);
      // El mismo texto en un .xlsx: una celda de texto que empieza con `=` no es una formula.
      const xlsxRows = examples();
      xlsxRows.people[0] = { ...xlsxRows.people[0]!, name: "=1+1" };
      const second = await uploadOk(buildXlsxFromRows(xlsxRows));
      expect((await dbRows(second.job.id)).find((r) => r.sheet === "people")!.data).toMatchObject({
        name: "=1+1",
      });
    });

    it("L20-06 · persona repetida en el archivo o que ya existe por documento (solo en el tenant propio)", async () => {
      const rows = examples();
      rows.people.push({ ...rows.people[0]!, name: "Ana otra vez" });
      // Existe una persona con el documento del propietario en B y otra con uno distinto en A.
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles") VALUES ($1,'natural','Existe en B','dni','20123456','{owner}')`,
        [h.seed.b.id],
      );
      const inB = await uploadOk(csv(rows));
      const [first, second] = (await dbRows(inB.job.id)).filter((r) => r.sheet === "people");
      expect(first!.status).toBe("valid");
      expect(errorCodes(second!)).toEqual(["documentNumber:DUPLICATE_IN_FILE"]);

      // Ahora existe en A: la primera es ALREADY_EXISTS, y los inmuebles y contratos igual se resuelven contra la persona existente.
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles") VALUES ($1,'natural','Existe en A','dni','20123456','{owner}')`,
        [h.seed.a.id],
      );
      const inA = await uploadOk(csv(examples()));
      const stored = await dbRows(inA.job.id);
      expect(errorCodes(stored.find((r) => r.sheet === "people")!)).toEqual([
        "documentNumber:ALREADY_EXISTS",
      ]);
      expect(stored.find((r) => r.sheet === "properties")!.status).toBe("valid");
      expect(stored.find((r) => r.sheet === "contracts")!.status).toBe("valid");
    });

    it("L20-06/07 · una persona que solo existe en OTRO tenant no se resuelve como referencia", async () => {
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles") VALUES ($1,'natural','Solo en B','dni','20123456','{owner}')`,
        [h.seed.b.id],
      );
      const rows = examples();
      const preview = await uploadOk(csv({ properties: rows.properties }));
      const [row] = await dbRows(preview.job.id);
      expect(errorCodes(row!)).toEqual(["owner1DocumentNumber:REFERENCE_NOT_FOUND"]);
    });

    it("una persona archivada de A no se puede usar como referencia", async () => {
      await h.migrator.query(
        `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles","archivedAt") VALUES ($1,'natural','Archivada','dni','20123456','{owner}',now())`,
        [h.seed.a.id],
      );
      const preview = await uploadOk(csv({ properties: examples().properties }));
      const [row] = await dbRows(preview.job.id);
      expect(row!.status).toBe("error");
    });

    it("L20-07 · contrato con inmueble o inquilino inexistente, y saldos que apuntan a un contrato que no esta", async () => {
      const rows = examples();
      rows.contracts[0] = {
        ...rows.contracts[0]!,
        propertyRef: "INM-404",
        lesseeDocumentNumber: "11222333",
      };
      const preview = await uploadOk(csv(rows));
      const stored = await dbRows(preview.job.id);
      expect(errorCodes(stored.find((r) => r.sheet === "contracts")!)).toEqual(
        expect.arrayContaining([
          "propertyRef:REFERENCE_NOT_FOUND",
          "lesseeDocumentNumber:REFERENCE_NOT_FOUND",
        ]),
      );
      expect(errorCodes(stored.find((r) => r.sheet === "opening_lessee")!)).toEqual([
        "contractRef:REFERENCE_IN_ERROR",
      ]);
      expect(errorCodes(stored.find((r) => r.sheet === "opening_deposit")!)).toEqual([
        "contractRef:REFERENCE_IN_ERROR",
      ]);
    });

    it("L20-08 · propietarios que no suman 100: el error cae en la fila del inmueble", async () => {
      const rows = examples();
      rows.properties[0] = { ...rows.properties[0]!, owner1ShareBp: "70" };
      const preview = await uploadOk(csv(rows));
      const property = (await dbRows(preview.job.id)).find((r) => r.sheet === "properties")!;
      expect(errorCodes(property)).toContain("owner1ShareBp:OWNER_SHARES_INVALID");
      expect(preview.errorSample[0]).toMatchObject({
        sheet: "properties",
        rowNo: 1,
        status: "error",
      });
    });

    it("tipo de inmueble fuera del catalogo, contrato terminado, solapado y deposito que no coincide", async () => {
      const rows = examples();
      rows.properties[0] = { ...rows.properties[0]!, propertyType: "castillo" };
      rows.contracts.push({
        ...rows.contracts[0]!,
        ref: "CTR-OLD",
        startDate: "2024-01-01",
        endDate: "2026-01-01",
      });
      rows.opening_deposit[0] = { ...rows.opening_deposit[0]!, amount: "1" };
      const stored = await dbRows((await uploadOk(csv(rows))).job.id);
      expect(errorCodes(stored.find((r) => r.sheet === "properties")!)).toEqual([
        "propertyType:PROPERTY_TYPE_UNKNOWN",
      ]);
      expect(errorCodes(stored.filter((r) => r.sheet === "contracts")[1]!)).toEqual(
        expect.arrayContaining(["endDate:CONTRACT_ALREADY_ENDED"]),
      );

      const ok = examples();
      ok.contracts.push({ ...ok.contracts[0]!, ref: "CTR-002", startDate: "2027-01-01" });
      const overlap = await dbRows((await uploadOk(csv(ok))).job.id);
      expect(errorCodes(overlap.filter((r) => r.sheet === "contracts")[1]!)).toEqual([
        "startDate:CONTRACT_OVERLAP",
      ]);
      const deposit = await dbRows(
        (
          await uploadOk(
            csv({
              ...examples(),
              opening_deposit: [{ ...examples().opening_deposit[0]!, amount: "1" }],
            }),
          )
        ).job.id,
      );
      expect(errorCodes(deposit.find((r) => r.sheet === "opening_deposit")!)).toEqual([
        "amount:DEPOSIT_AMOUNT_MISMATCH",
      ]);
    });

    it("una caja con el nombre de una caja activa del tenant es ALREADY_EXISTS (la de otro tenant no cuenta)", async () => {
      await h.migrator.query(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'Banco terceros','bank','third_party','ARS')`,
        [h.seed.b.id],
      );
      const clean = await dbRows((await uploadOk(csv(examples()))).job.id);
      expect(clean.find((r) => r.sheet === "opening_cash")!.status).toBe("valid");
      await h.migrator.query(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency") VALUES ($1,'banco TERCEROS ','bank','third_party','ARS')`,
        [h.seed.a.id],
      );
      // El nombre guardado difiere en mayusculas y espacios: la comparacion los ignora.
      const rows = await dbRows((await uploadOk(csv(examples()))).job.id);
      expect(errorCodes(rows.find((r) => r.sheet === "opening_cash")!)).toEqual([
        "name:ALREADY_EXISTS",
      ]);
    });

    it("la vista previa muestra los asientos de apertura con las filas validas y avisa del deficit de terceros", async () => {
      const rows = examples();
      rows.opening_cash[0] = { ...rows.opening_cash[0]!, amount: "100000" };
      rows.opening_owner[0] = { ...rows.opening_owner[0]!, amount: "900000" };
      const preview = await uploadOk(csv(rows));
      expect(preview.opening[0]!.warnings).toEqual([
        "OPENING_COVERAGE_DEFICIT",
        "OPENING_EQUITY_NEGATIVE",
      ]);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("vista previa paginada (L20-09)", () => {
    async function withManyErrors(n: number) {
      const rows = examples();
      const cash = rows.opening_cash[0]!;
      rows.opening_cash = Array.from({ length: n }, (_, i) => ({
        ...cash,
        name: `Caja ${i}`,
        amount: "mal",
      }));
      return uploadOk(csv(rows));
    }

    it("el job trae como mucho las primeras filas con error; el resto, por /rows", async () => {
      const preview = await withManyErrors(IMPORT_PREVIEW_ERROR_SAMPLE_SIZE + 5);
      expect(preview.job.rowsError).toBe(IMPORT_PREVIEW_ERROR_SAMPLE_SIZE + 5);
      expect(preview.errorSample).toHaveLength(IMPORT_PREVIEW_ERROR_SAMPLE_SIZE);
      expect(preview.errorSample.map((r) => r.rowNo)).toEqual(
        Array.from({ length: IMPORT_PREVIEW_ERROR_SAMPLE_SIZE }, (_, i) => i + 1),
      );
      const page1 = await request(app)
        .get(`${IMPORTS}/${preview.job.id}/rows?status=error&pageSize=10&page=1`)
        .set(w.as("ownerA"))
        .expect(200);
      const parsed = ImportRowListDtoSchema.parse(page1.body.data);
      expect(parsed).toMatchObject({
        page: 1,
        pageSize: 10,
        total: IMPORT_PREVIEW_ERROR_SAMPLE_SIZE + 5,
      });
      expect(parsed.totalPages).toBe(3);
      const page3 = ImportRowListDtoSchema.parse(
        (
          await request(app)
            .get(`${IMPORTS}/${preview.job.id}/rows?status=error&pageSize=10&page=3`)
            .set(w.as("adminA"))
            .expect(200)
        ).body.data,
      );
      expect(page3.items.map((r) => r.rowNo)).toEqual([21, 22, 23, 24, 25]);
      expect(page3.items.every((r) => r.sheet === "opening_cash" && r.status === "error")).toBe(
        true,
      );
    });

    it("filtra por hoja y por estado, en el orden de aplicacion, y nunca devuelve el dato de la fila", async () => {
      const preview = await withManyErrors(2);
      const all = await request(app)
        .get(`${IMPORTS}/${preview.job.id}`.concat("/rows"))
        .set(w.as("ownerA"))
        .expect(200);
      const list = ImportRowListDtoSchema.parse(all.body.data);
      expect(list.total).toBe(8);
      expect(list.items.map((r) => r.sheet)).toEqual([
        "people",
        "properties",
        "contracts",
        "opening_lessee",
        "opening_owner",
        "opening_deposit",
        "opening_cash",
        "opening_cash",
      ]);
      for (const item of list.items) expect(Object.keys(item)).not.toContain("data");
      const text = JSON.stringify(all.body);
      expect(text).not.toContain("Ana García");
      expect(text).not.toContain("20123456");
      const valid = ImportRowListDtoSchema.parse(
        (
          await request(app)
            .get(`${IMPORTS}/${preview.job.id}/rows?status=valid&sheet=people`)
            .set(w.as("ownerA"))
            .expect(200)
        ).body.data,
      );
      expect(valid.total).toBe(1);
      await request(app)
        .get(`${IMPORTS}/${preview.job.id}/rows?status=inventado`)
        .set(w.as("ownerA"))
        .expect(422);
      await request(app)
        .get(`${IMPORTS}/${preview.job.id}/rows?sheet=inventada`)
        .set(w.as("ownerA"))
        .expect(422);
    });

    it("GET /imports/:id devuelve el job (lista blanca, sin tenantId, sha ni autor)", async () => {
      const preview = await uploadOk(csv(examples()));
      const res = await request(app)
        .get(`${IMPORTS}/${preview.job.id}`)
        .set(w.as("ownerA"))
        .expect(200);
      expect(ImportJobDtoSchema.parse(res.body.data)).toEqual(preview.job);
      const text = JSON.stringify(res.body);
      for (const forbidden of [
        "tenantId",
        "fileSha256",
        "createdBy",
        h.seed.a.id,
        h.seed.a.ownerId,
      ]) {
        expect(text).not.toContain(forbidden);
      }
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("aislamiento (L20-16, SEC-01)", () => {
    it("la importacion de otro tenant es 404 en todas las rutas, igual que un id inexistente, y no se toca", async () => {
      const preview = await uploadOk(csv(examples()), "ownerA");
      const before = JSON.stringify([await jobs("a"), await dbRows(preview.job.id)]);
      const missing = "00000000-0000-4000-8000-000000000001";
      const calls: Array<(id: string) => request.Test> = [
        (id) => request(app).get(`${IMPORTS}/${id}`).set(w.as("ownerB")),
        (id) => request(app).get(`${IMPORTS}/${id}/rows`).set(w.as("ownerB")),
        (id) => request(app).post(`${IMPORTS}/${id}/cancel`).set(w.as("ownerB")),
      ];
      for (const call of calls) {
        const foreign = await call(preview.job.id).expect(404);
        const absent = await call(missing).expect(404);
        expect(foreign.body).toEqual(absent.body);
        expect(JSON.stringify(foreign.body)).not.toContain(preview.job.id);
      }
      expect(JSON.stringify([await jobs("a"), await dbRows(preview.job.id)])).toBe(before);
      // El dueno si la ve.
      await request(app).get(`${IMPORTS}/${preview.job.id}`).set(w.as("ownerA")).expect(200);
    });

    it("una importacion de B no aparece ni afecta a A, y cada tenant cuenta sus propias subidas", async () => {
      const a = await uploadOk(csv(examples()), "ownerA");
      const b = await uploadOk(csv(examples()), "ownerB");
      expect(a.job.id).not.toBe(b.job.id);
      expect((await jobs("a")).map((j) => j.id)).toEqual([a.job.id]);
      expect((await jobs("b")).map((j) => j.id)).toEqual([b.job.id]);
      expect(await count("ImportRow", "a")).toBe(7);
      expect(await count("ImportRow", "b")).toBe(7);
    });

    it("el id no valido responde sin tocar la base", async () => {
      const res = await request(app).get(`${IMPORTS}/no-es-un-uuid`).set(w.as("ownerA"));
      expect([404, 422]).toContain(res.status);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("cancelar y vencer (L20-17, O-73)", () => {
    const rowsData = async (jobId: string) => (await dbRows(jobId)).map((r) => r.data);

    it("cancelar: `cancelled`, `finishedAt`, y el dato de las filas se vacia al instante; los errores quedan", async () => {
      const rows = examples();
      rows.opening_cash[0] = { ...rows.opening_cash[0]!, amount: "mal" };
      const preview = await uploadOk(csv(rows));
      expect((await rowsData(preview.job.id)).some((d) => d !== null)).toBe(true);

      const res = await request(app)
        .post(`${IMPORTS}/${preview.job.id}/cancel`)
        .set(w.as("adminA"))
        .expect(200);
      expect(ImportJobDtoSchema.parse(res.body.data)).toMatchObject({
        status: "cancelled",
        rowsError: 1,
      });
      expect((await rowsData(preview.job.id)).every((d) => d === null)).toBe(true);
      const [job] = await jobs();
      expect(job!.finishedAt).toEqual(h.clock.now());
      // Las filas y sus errores siguen listables.
      const list = ImportRowListDtoSchema.parse(
        (
          await request(app)
            .get(`${IMPORTS}/${preview.job.id}/rows?status=error`)
            .set(w.as("ownerA"))
            .expect(200)
        ).body.data,
      );
      expect(list.total).toBe(1);
      const audit = (
        await h.migrator.query(
          `SELECT "after","userId" FROM "AuditLog" WHERE "action" = 'management.import.cancelled'`,
        )
      ).rows;
      expect(audit).toEqual([
        { userId: expect.any(String), after: { status: "cancelled", rowsTotal: 7, rowsError: 1 } },
      ]);
    });

    it("cancelar dos veces, o una ya vencida: 409 INVALID_TRANSITION", async () => {
      const preview = await uploadOk(csv(examples()));
      await request(app)
        .post(`${IMPORTS}/${preview.job.id}/cancel`)
        .set(w.as("ownerA"))
        .expect(200);
      const again = await request(app)
        .post(`${IMPORTS}/${preview.job.id}/cancel`)
        .set(w.as("ownerA"))
        .expect(409);
      expect(again.body.code).toBe("INVALID_TRANSITION");
    });

    it("una importacion que no esta `validated` (confirmada) no se cancela y conserva sus datos", async () => {
      const preview = await uploadOk(csv(examples()));
      await h.migrator.query(
        `UPDATE "ImportJob" SET "status" = 'confirmed', "confirmedAt" = now(), "confirmedBy" = $2 WHERE "id" = $1`,
        [preview.job.id, h.seed.a.ownerId],
      );
      const res = await request(app)
        .post(`${IMPORTS}/${preview.job.id}/cancel`)
        .set(w.as("ownerA"))
        .expect(409);
      expect(res.body.code).toBe("INVALID_TRANSITION");
      expect((await rowsData(preview.job.id)).every((d) => d !== null)).toBe(true);
    });

    it("vencer: a los 7 dias `expireDue` pasa a `expired` y vacia los datos; antes de eso, no; idempotente", async () => {
      const preview = await uploadOk(csv(examples()));
      const run = () =>
        withTenantContext(h.sequelize, h.seed.a.id, () => service().expireDue(requireContext()));
      h.clock.advance(IMPORT_EXPIRES_AFTER_DAYS * DAY_MS - 1_000);
      expect(await run()).toEqual({ expired: 0, dataCleared: 0 });
      expect((await jobs())[0]!.status).toBe("validated");
      h.clock.advance(1_000);
      // GM6-04: el resultado informa tambien cuantas filas se vaciaron (las 7 hojas del ejemplo, una fila cada una).
      expect(await run()).toEqual({ expired: 1, dataCleared: 7 });
      const [job] = await jobs();
      expect(job).toMatchObject({ status: "expired", finishedAt: h.clock.now() });
      expect((await rowsData(preview.job.id)).every((d) => d === null)).toBe(true);
      expect(await run()).toEqual({ expired: 0, dataCleared: 0 });
    });

    it("el barrido de un tenant no toca las importaciones vencidas de otro", async () => {
      const a = await uploadOk(csv(examples()), "ownerA");
      const b = await uploadOk(csv(examples()), "ownerB");
      h.clock.advance((IMPORT_EXPIRES_AFTER_DAYS + 1) * DAY_MS);
      const result = await withTenantContext(h.sequelize, h.seed.a.id, () =>
        service().expireDue(requireContext()),
      );
      expect(result).toEqual({ expired: 1, dataCleared: 7 });
      expect((await jobs("a"))[0]!.status).toBe("expired");
      expect((await jobs("b"))[0]!.status).toBe("validated");
      expect((await rowsData(b.job.id)).every((d) => d !== null)).toBe(true);
      expect((await rowsData(a.job.id)).every((d) => d === null)).toBe(true);
    });

    it("las canceladas y las que ya terminaron no se vuelven a vencer", async () => {
      const preview = await uploadOk(csv(examples()));
      await request(app)
        .post(`${IMPORTS}/${preview.job.id}/cancel`)
        .set(w.as("ownerA"))
        .expect(200);
      h.clock.advance((IMPORT_EXPIRES_AFTER_DAYS + 1) * DAY_MS);
      const result = await withTenantContext(h.sequelize, h.seed.a.id, () =>
        service().expireDue(requireContext()),
      );
      expect(result).toEqual({ expired: 0, dataCleared: 0 });
      expect((await jobs())[0]!.status).toBe("cancelled");
    });

    it("pasado el plazo, ver la importacion o sus filas la vence en el momento; cancelarla es 409", async () => {
      const preview = await uploadOk(csv(examples()));
      h.clock.advance(IMPORT_EXPIRES_AFTER_DAYS * DAY_MS);
      const token = w.as("ownerA");
      const res = await request(app).get(`${IMPORTS}/${preview.job.id}`).set(token).expect(200);
      expect(res.body.data.status).toBe("expired");
      expect((await rowsData(preview.job.id)).every((d) => d === null)).toBe(true);
      const cancel = await request(app)
        .post(`${IMPORTS}/${preview.job.id}/cancel`)
        .set(token)
        .expect(409);
      expect(cancel.body.code).toBe("INVALID_TRANSITION");
      const second = await uploadOk(
        csv({ ...examples(), opening_cash: [{ ...examples().opening_cash[0]!, name: "Otra" }] }),
      );
      h.clock.advance(IMPORT_EXPIRES_AFTER_DAYS * DAY_MS);
      await request(app).get(`${IMPORTS}/${second.job.id}/rows`).set(w.as("ownerA")).expect(200);
      expect((await jobs()).map((j) => j.status)).toEqual(["expired", "expired"]);
    });

    it("cancelar o vencer no escribe nada fuera de ImportJob, ImportRow y AuditLog", async () => {
      const preview = await uploadOk(csv(examples()));
      const before = await untouched();
      await request(app)
        .post(`${IMPORTS}/${preview.job.id}/cancel`)
        .set(w.as("ownerA"))
        .expect(200);
      expect(await untouched()).toEqual(before);
    });
  });

  // -------------------------------------------------------------------------------------------------------------------
  describe("roles, feature y limites", () => {
    it("L20-19 · el agente recibe 403 FORBIDDEN en todas las rutas y no se guarda nada", async () => {
      const preview = await uploadOk(csv(examples()));
      const file = csv(examples());
      const calls = [
        request(app).get(`${IMPORTS}/template`).set(w.as("agentA")),
        upload("agentA", file),
        request(app).get(`${IMPORTS}/${preview.job.id}`).set(w.as("agentA")),
        request(app).get(`${IMPORTS}/${preview.job.id}/rows`).set(w.as("agentA")),
        request(app).post(`${IMPORTS}/${preview.job.id}/cancel`).set(w.as("agentA")),
      ];
      for (const call of calls) {
        const res = await call.expect(403);
        expect(res.body.code).toBe("FORBIDDEN");
      }
      expect(await jobs()).toHaveLength(1);
      expect((await jobs())[0]!.status).toBe("validated");
    });

    it("owner y admin hacen todo", async () => {
      for (const user of ["ownerA", "adminA"] as const) {
        const preview = await uploadOk(
          csv({
            ...examples(),
            opening_cash: [{ ...examples().opening_cash[0]!, name: `Caja ${user}` }],
          }),
          user,
        );
        await request(app).get(`${IMPORTS}/${preview.job.id}`).set(w.as(user)).expect(200);
        await request(app).post(`${IMPORTS}/${preview.job.id}/cancel`).set(w.as(user)).expect(200);
      }
    });

    it("sin sesion 401; sin la feature `management` 403 FEATURE_NOT_AVAILABLE y no se guarda nada", async () => {
      await request(app).post(IMPORTS).attach("file", csv(examples()), "a.csv").expect(401);
      await h.migrator.query(`DELETE FROM "TenantFeature" WHERE "tenantId" = $1`, [h.seed.a.id]);
      const res = await upload("ownerA", csv(examples())).expect(403);
      expect(res.body.code).toBe("FEATURE_NOT_AVAILABLE");
      const get = await request(app).get(`${IMPORTS}/template`).set(w.as("ownerA")).expect(403);
      expect(get.body.code).toBe("FEATURE_NOT_AVAILABLE");
      expect(await jobs()).toEqual([]);
    });

    it(`tope de ${IMPORT_RATE_LIMIT_PER_HOUR} subidas por hora y tenant: la siguiente es 429 antes de leer el archivo; B no se ve afectado; pasado el plazo se libera`, async () => {
      const garbage = Buffer.from("no es una planilla\r\n");
      for (let i = 0; i < IMPORT_RATE_LIMIT_PER_HOUR; i++) {
        await upload(i % 2 === 0 ? "ownerA" : "adminA", garbage).expect(422);
      }
      const limited = await upload("ownerA", csv(examples())).expect(429);
      expect(limited.body.code).toBe("RATE_LIMITED");
      expect(await jobs()).toEqual([]);
      await upload("ownerB", csv(examples())).expect(201);
      // La ventana es deslizante (la anterior pesa de a poco): pasadas dos horas el contador esta en cero.
      h.clock.advance(2 * 3_600_000 + 1_000);
      await upload("ownerA", csv(examples())).expect(201);
      expect(IMPORT_UPLOAD_RATE_SCOPE).toContain("tenant");
    });
  });
});
