import { randomUUID } from "node:crypto";
import { pino } from "pino";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeEmailSender } from "../../src/integrations/email/index.js";
import type { FakeClock } from "../../src/shared/clock/index.js";
import { createErrorLogService } from "../../src/shared/errorlog/index.js";
import { createOutboxRunner, HandlerRegistry } from "../../src/shared/outbox/index.js";
import { createManagementEmailHandler } from "../../src/worker/handlers/management-email/index.js";
import { createManagementImportHandler } from "../../src/worker/handlers/management-import.handler.js";
import { generateInstallments } from "../../src/worker/jobs/installments-generate.js";
import { runManagementAlerts } from "../../src/worker/jobs/management-alerts.js";
import { startIsolationWorld, type TenantKey } from "../../test-utils/isolation-world.js";
import { buildCsv, exampleRows } from "../../test-utils/import-fixtures.js";
import { MGMT, validCbu } from "../../test-utils/management-iso.js";

/**
 * GESTION · BARRIDO DE DATOS PERSONALES (GM6-09; SEC-30, SEC-08, SEC-38, INV-14). Ningun dato personal del conjunto de prueba puede
 * aparecer en el outbox, el `AuditLog`, el `ErrorLog`, `Alert.data`, el libro (`LedgerTransaction` y `LedgerEntry`), las filas con
 * error de una importacion ni las lineas de log, despues de ejercitar los flujos del modulo con nombres, documentos, CUIT, CBU, alias,
 * emails, telefonos, domicilios y nombres de archivo CENTINELA (ficticios, todos `@example.com` o inventados):
 *
 *   personas (alta, edicion, archivo) -> inmueble y titulares -> contrato (alta, activacion) -> cuotas (job) -> cobro parcial,
 *   reversa y cobro correcto -> gasto del propietario y de la inmobiliaria -> liquidacion (emision con su email al propietario,
 *   pago) -> documento -> alertas (job) con su resumen por email -> importacion con filas con error (vista previa, confirmacion,
 *   aplicacion) -> un error forzado con datos personales en su mensaje.
 *
 * Las tablas de DATOS (`Person`, `Document`, `ImportRow.data`...) guardan lo que tienen que guardar y NO se barren: solo los sumideros
 * que el diseno prohibe. Cada sumidero se verifica ademas como NO VACUO (los flujos dejaron filas) y el barrido tiene su propio
 * control positivo (un centinela plantado a proposito SI se detecta).
 */
const world = await startIsolationWorld();
const { seed, migrator } = world;

afterAll(async () => {
  await world.stop();
});

/** Centinelas: todos ASCII y unicos, para que un `includes` no tenga falsos positivos ni se escape por la codificacion. */
const S = {
  owner1: "Zaphod Centinela Quimbay",
  owner2: "Ford Centinela Prefect",
  lessee: "Arthur Centinela Dent",
  guarantor: "Trillian Centinela Astra",
  supplier: "Marvin Centinela Paranoid",
  imported: "Slartibartfast Centinela Fiordo",
  importedInvalid: "Eddie Centinela Computadora",
  ownerDoc: "97531246",
  cuit: "20975312462",
  lesseeDoc: "86420975",
  importedDoc: "75319846",
  badDoc: "sin-numero-Centinela",
  ownerEmail: "zaphod.centinela@example.com",
  importedEmail: "slarti.centinela@example.com",
  badEmail: "eddie.centinela.sin-arroba",
  ownerPhone: "+54 9 351 555-0166",
  ownerPhoneDigits: "5493515550166",
  ownerAddress: "Calle Centinela Quimbay 7777",
  importedAddress: "Fiordo Centinela 4242",
  alias: "zaphod.centi.alias",
  cbu: validCbu("7770001112223"),
  fileName: "dni-zaphod-centinela.pdf",
  expenseText: "Reparacion caldera Centinela Marvin",
  reference: "Transferencia Centinela Zaphod",
  forcedError: "fallo forzado con zaphod.centinela@example.com",
};
const SENTINELS: string[] = [
  S.owner1,
  S.owner2,
  S.lessee,
  S.guarantor,
  S.supplier,
  S.imported,
  S.importedInvalid,
  S.ownerDoc,
  S.cuit,
  S.lesseeDoc,
  S.importedDoc,
  S.badDoc,
  S.ownerEmail,
  S.importedEmail,
  S.badEmail,
  S.ownerPhone,
  S.ownerPhoneDigits,
  S.ownerAddress,
  S.importedAddress,
  S.alias,
  S.cbu,
  S.fileName,
  S.expenseText,
  S.reference,
  "Centinela",
];
/** Apellidos y nombres sueltos: un nombre partido tambien delata a la persona. */
const NAME_PARTS = [
  "Zaphod",
  "Quimbay",
  "Prefect",
  "Trillian",
  "Slartibartfast",
  "Fiordo",
  "Marvin",
];

// --- captura de logs ------------------------------------------------------------------------------------------------------
const logLines: string[] = [];
const logger = pino({ level: "trace" }, { write: (line: string) => void logLines.push(line) });
const recording: Promise<unknown>[] = [];
const errorService = createErrorLogService({ sequelize: world.sequelize, logger });
const errorLog = {
  recordError: (input: Parameters<typeof errorService.recordError>[0]) => {
    const pending = errorService.recordError(input);
    recording.push(pending);
    return pending;
  },
};
const { app } = world.buildApp(
  (registry) => {
    // Ruta de sondeo del error forzado: un 500 con datos personales en su mensaje, dentro de la transaccion del tenant.
    registry.defineRoute({
      method: "post",
      path: "/api/v1/pii-probe",
      surface: "panel",
      handler: () => {
        // El filtro de `ErrorLog` quita emails, telefonos y numeros largos (CBU, CUIT, DNI); un nombre propio en texto libre no lo
        // reconoce: por eso el codigo nunca arma un mensaje con uno (limite documentado en `management-documents.iso`).
        throw new Error(`${S.forcedError} CBU ${S.cbu} CUIT ${S.cuit} tel ${S.ownerPhone}`);
      },
    });
  },
  { errorLog, logger },
);

const asOwner = (key: TenantKey = "a") => ({
  Authorization: `Bearer ${world.panelToken(key, "owner")}`,
});
const idem = (): Record<string, string> => ({ "Idempotency-Key": `pii-${randomUUID()}` });
async function api(
  method: "get" | "post" | "put" | "delete",
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<request.Response> {
  const agent = request(app);
  const req = agent[method](path).set({ ...asOwner(), ...headers });
  return body === undefined ? req : req.send(body as object);
}
const ok = (res: request.Response, status: number | number[], label: string): request.Response => {
  expect([status].flat(), `${label}: ${String(res.status)} ${res.text}`).toContain(res.status);
  return res;
};

const START = "2026-11-11T12:00:00.000Z";
const LATER = "2026-12-12T12:00:00.000Z";
const clock = world.clock as FakeClock;
const sender = new FakeEmailSender();
const emailHandler = createManagementEmailHandler({
  sequelize: world.sequelize,
  sender,
  logger,
  fallbackFromAddress: "avisos@smartprop.example.com",
  documentStorage: world.documentStorage,
});
const importHandler = createManagementImportHandler({
  sequelize: world.sequelize,
  logger,
  maxAttempts: 3,
});
const runOutbox = () =>
  createOutboxRunner({
    sequelize: world.sequelize,
    registry: new HandlerRegistry()
      .register("email", emailHandler)
      .register("management_import", importHandler),
    logger,
    jitter: () => 0,
    config: { backoffBaseMs: 1_000, backoffMaxMs: 60_000, maxAttempts: 3 },
  }).runOnce(clock, { tenantIds: [seed.a.id] });

interface Flow {
  contractId: string;
  ownerId: string;
  paymentIds: string[];
  settlementId: string;
  importJobId: string;
}
const flow = {} as Flow;
/** Filas de los sumideros previas a los flujos (la siembra comun trae las suyas, sin centinelas). */
const known = { audit: new Set<string>(), error: new Set<string>(), outbox: new Set<string>() };
const B_TABLES = ["LeasePayment", "OwnerSettlement", "Expense", "Alert", "ImportJob", "Person"];
const bBaseline: Record<string, number> = {};
const countB = async (table: string): Promise<number> =>
  Number(
    (
      await migrator.query<{ n: string }>(
        `SELECT count(*) AS n FROM "${table}" WHERE "tenantId" = $1`,
        [seed.b.id],
      )
    ).rows[0]!.n,
  );

beforeAll(async () => {
  for (const [table, set] of [
    ["AuditLog", known.audit],
    ["ErrorLog", known.error],
    ["OutboxJob", known.outbox],
  ] as const) {
    for (const row of (await migrator.query<{ id: string }>(`SELECT "id" FROM "${table}"`)).rows) {
      set.add(row.id);
    }
  }
  for (const table of B_TABLES) bBaseline[table] = await countB(table);
  for (const key of ["a", "b"] as const) {
    await migrator.query(
      `INSERT INTO "TenantFeature" ("tenantId","featureKey","enabled","source") VALUES ($1,'management',true,'addon')
       ON CONFLICT DO NOTHING`,
      [seed[key].id],
    );
  }
  await migrator.query(
    `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
  );
  clock.set(START);

  // ---- personas -------------------------------------------------------------------------------------------------------
  const owner1 = ok(
    await api("post", `${MGMT}/people`, {
      kind: "natural",
      name: S.owner1,
      roles: ["owner"],
      documentType: "cuit",
      documentNumber: S.cuit,
      email: S.ownerEmail,
      phone: S.ownerPhone,
      address: S.ownerAddress,
      cbu: S.cbu,
      cbuAlias: S.alias,
    }),
    201,
    "alta propietario 1",
  ).body.data.id as string;
  flow.ownerId = owner1;
  ok(
    await api("put", `${MGMT}/people/${owner1}`, {
      address: `${S.ownerAddress} bis`,
      email: S.ownerEmail,
    }),
    200,
    "edicion",
  );
  const owner2 = ok(
    await api("post", `${MGMT}/people`, {
      kind: "natural",
      name: S.owner2,
      roles: ["owner"],
      documentType: "dni",
      documentNumber: S.ownerDoc,
    }),
    201,
    "alta propietario 2",
  ).body.data.id as string;
  const lessee = ok(
    await api("post", `${MGMT}/people`, {
      kind: "natural",
      name: S.lessee,
      roles: ["lessee"],
      documentType: "dni",
      documentNumber: S.lesseeDoc,
    }),
    201,
    "alta inquilino",
  ).body.data.id as string;
  const guarantor = ok(
    await api("post", `${MGMT}/people`, {
      kind: "natural",
      name: S.guarantor,
      roles: ["guarantor"],
    }),
    201,
    "alta garante",
  ).body.data.id as string;
  ok(await api("post", `${MGMT}/people/${guarantor}/archive`), 200, "archivar");
  ok(await api("post", `${MGMT}/people/${guarantor}/unarchive`), 200, "desarchivar");
  const supplier = ok(
    await api("post", `${MGMT}/people`, { kind: "natural", name: S.supplier, roles: ["supplier"] }),
    201,
    "alta proveedor",
  ).body.data.id as string;

  // ---- inmueble, titulares y contrato ----------------------------------------------------------------------------------
  const { rows: type } = await migrator.query<{ id: string }>(
    `SELECT "id" FROM "PropertyType" WHERE "slug" = 'departamento'`,
  );
  const property = (
    await migrator.query<{ id: string }>(
      `INSERT INTO "Property" ("tenantId","propertyTypeId","address","lat","lng","coveredM2","totalM2","bedrooms")
       VALUES ($1,$2,$3,-32.03,-60.31,80,120,3) RETURNING "id"`,
      [seed.a.id, type[0]!.id, S.ownerAddress],
    )
  ).rows[0]!.id;
  ok(
    await api("put", `${MGMT}/properties/${property}/owners`, {
      owners: [
        { personId: owner1, shareBp: 6_000 },
        { personId: owner2, shareBp: 4_000 },
      ],
    }),
    200,
    "titulares",
  );
  const contract = ok(
    await api("post", `${MGMT}/contracts`, {
      propertyId: property,
      lesseeId: lessee,
      regime: "dnu70_2023",
      indexType: "none",
      startDate: "2026-11-01",
      endDate: "2028-10-31",
      currency: "ARS",
      baseRentAmount: 50_000_000,
      dueDay: 10,
      lateFeeDailyBp: 10,
      lateFeeDestination: "owner",
      adminFeeBp: 600,
      adminFeeBase: "rent",
      guarantorIds: [guarantor],
    }),
    201,
    "alta contrato",
  ).body.data.id as string;
  flow.contractId = contract;
  ok(await api("post", `${MGMT}/contracts/${contract}/activate`, {}), 200, "activacion");
  expect(
    (await generateInstallments({ sequelize: world.sequelize }, clock, { tenantIds: [seed.a.id] }))
      .issued,
    "el job de cuotas emitio la de noviembre",
  ).toBeGreaterThanOrEqual(1);

  // ---- documento con nombre de archivo centinela ------------------------------------------------------------------------
  ok(
    await request(app)
      .post(`${MGMT}/documents`)
      .set(asOwner())
      .field("kind", "contract")
      .field("ownerType", "lease_contract")
      .field("ownerId", contract)
      .attach("file", Buffer.from("%PDF-1.4\n%centinela\n"), {
        filename: S.fileName,
        contentType: "application/pdf",
      }),
    201,
    "subir documento",
  );

  // ---- cajas, cobros y reversa ------------------------------------------------------------------------------------------
  const bank = ok(
    await api("post", `${MGMT}/cash-accounts`, {
      kind: "bank",
      custody: "third_party",
      currency: "ARS",
      name: "Banco de terceros PII",
    }),
    201,
    "caja de terceros",
  ).body.data.id as string;
  const own = ok(
    await api("post", `${MGMT}/cash-accounts`, {
      kind: "cash",
      custody: "own",
      currency: "ARS",
      name: "Caja propia PII",
    }),
    201,
    "caja propia",
  ).body.data.id as string;
  const pay = async (amount: number): Promise<string> =>
    ok(
      await api(
        "post",
        `${MGMT}/payments`,
        {
          contractId: contract,
          cashAccountId: bank,
          amount,
          receivedOn: "2026-11-11",
          method: "bank_transfer",
        },
        idem(),
      ),
      201,
      "cobro",
    ).body.data.id as string;
  const wrong = await pay(20_000_000);
  ok(
    await api("post", `${MGMT}/payments/${wrong}/reverse`, { reasonCode: "entered_in_error" }),
    200,
    "reversa",
  );
  const right = await pay(30_000_000);
  flow.paymentIds = [wrong, right];

  // ---- gastos ------------------------------------------------------------------------------------------------------------
  ok(
    await api(
      "post",
      `${MGMT}/expenses`,
      {
        chargedTo: "owner",
        propertyId: property,
        supplierId: supplier,
        category: "repair",
        description: S.expenseText,
        amount: 1_000_000,
        currency: "ARS",
        incurredOn: "2026-11-11",
        payNow: { cashAccountId: bank, paidOn: "2026-11-11" },
      },
      idem(),
    ),
    [200, 201],
    "gasto del propietario",
  );
  ok(
    await api(
      "post",
      `${MGMT}/expenses`,
      {
        chargedTo: "agency",
        supplierId: supplier,
        category: "other",
        description: `${S.expenseText} (inmobiliaria)`,
        amount: 100_000,
        currency: "ARS",
        incurredOn: "2026-11-11",
      },
      idem(),
    ),
    [200, 201],
    "gasto de la inmobiliaria",
  );
  void own;

  // ---- liquidacion con su email y su pago --------------------------------------------------------------------------------
  const settlement = ok(
    await api("post", `${MGMT}/settlements`, {
      ownerPersonId: owner1,
      currency: "ARS",
      cutoffDate: "2026-11-11",
    }),
    [200, 201],
    "liquidacion",
  ).body.data.id as string;
  flow.settlementId = settlement;
  ok(await api("post", `${MGMT}/settlements/${settlement}/issue`, {}), 200, "emitir liquidacion");
  await runOutbox();
  const paid = await api(
    "post",
    `${MGMT}/settlements/${settlement}/pay`,
    { cashAccountId: bank, paidOn: "2026-11-11", reference: "Transferencia 0001" },
    idem(),
  );
  ok(paid, 200, "pago de la liquidacion");
  ok(
    await api("post", `${MGMT}/settlements/${settlement}/resend-email`, {}),
    [200, 201, 202],
    "reenviar el email",
  );
  await runOutbox();

  // ---- un mes despues: nueva cuota, mora y su resumen por email ---------------------------------------------------------
  clock.set(LATER);
  await generateInstallments({ sequelize: world.sequelize }, clock, { tenantIds: [seed.a.id] });
  const alerts = await runManagementAlerts(
    { sequelize: world.sequelize, errorLog, logger },
    clock,
    {
      tenantIds: [seed.a.id],
    },
  );
  expect(alerts.tenantErrors).toBe(0);
  await runOutbox();

  // ---- importacion con filas con error ------------------------------------------------------------------------------------
  const rows = exampleRows();
  rows.people = [
    rows.people[0]!,
    {
      ...rows.people[0]!,
      name: S.imported,
      documentType: "dni",
      documentNumber: S.importedDoc,
      email: S.importedEmail,
      address: S.importedAddress,
      roles: "propietario",
    },
    // Filas con errores (los codigos NO llevan valores): email invalido en una y documento invalido en otra (zod no corre las
    // reglas cruzadas del documento si un campo base ya fallo, asi que van separados).
    {
      ...rows.people[0]!,
      name: S.importedInvalid,
      documentType: "dni",
      documentNumber: "64209753",
      email: S.badEmail,
      roles: "propietario",
    },
    {
      ...rows.people[0]!,
      name: `${S.importedInvalid} bis`,
      documentType: "dni",
      documentNumber: S.badDoc,
      roles: "propietario",
    },
  ];
  const uploaded = ok(
    await request(app)
      .post(`${MGMT}/imports`)
      .set(asOwner())
      .attach("file", buildCsv(rows), { filename: "planilla-Centinela.csv" }),
    201,
    "subir planilla",
  );
  flow.importJobId = uploaded.body.data.job.id as string;
  ok(
    await api("post", `${MGMT}/imports/${flow.importJobId}/confirm`, { skipInvalidRows: true }),
    200,
    "confirmar planilla",
  );
  await runOutbox();

  // ---- error forzado ------------------------------------------------------------------------------------------------------
  ok(await api("post", "/api/v1/pii-probe", {}), 500, "error forzado");
  await Promise.all(recording);
}, 240_000);

// ---------------------------------------------------------------------------------------------------------------------------
const leaks = (text: string): string[] => [
  ...SENTINELS.filter((value) => text.includes(value)),
  ...NAME_PARTS.filter((value) => text.includes(value)),
];

/** Filas de una tabla creadas por los flujos, como texto (todas las columnas). */
async function sinkRows(table: string, knownIds?: Set<string>): Promise<string[]> {
  const { rows } = await migrator.query<{ id: string | null; row: string }>(
    `SELECT t."id"::text AS id, to_jsonb(t)::text AS row FROM "${table}" t`,
  );
  return rows.filter((row) => !knownIds || !knownIds.has(String(row.id))).map((row) => row.row);
}

describe("SEC-30 · los flujos de gestion corrieron de verdad (los sumideros no estan vacios por casualidad)", () => {
  it("dejaron auditoria, outbox, un error, alertas, asientos, y una importacion con filas omitidas, todo en A y nada en B", async () => {
    const audit = await migrator.query<{ action: string; tenantId: string | null }>(
      `SELECT "action","tenantId" FROM "AuditLog" WHERE "id" <> ALL($1::uuid[])`,
      [[...known.audit]],
    );
    const actions = audit.rows.map((row) => row.action);
    for (const action of [
      "management.person.created",
      "management.person.updated",
      "management.lease.activated",
      "management.import.uploaded",
      "management.import.confirmed",
      "management.import.completed",
    ]) {
      expect(actions, `AuditLog sin ${action}`).toContain(action);
    }
    expect(audit.rows.every((row) => row.tenantId === seed.a.id)).toBe(true);
    const outbox = await migrator.query<{ type: string; status: string; tenantId: string }>(
      `SELECT "type","status","tenantId" FROM "OutboxJob" WHERE "id" <> ALL($1::uuid[])`,
      [[...known.outbox]],
    );
    expect(outbox.rows.some((row) => row.type === "email")).toBe(true);
    expect(outbox.rows.some((row) => row.type === "management_import")).toBe(true);
    // Nada de lo ejercitado en A se encolo en B (un aviso global al operador, sin tenant, es legitimo).
    expect(outbox.rows.some((row) => row.tenantId === seed.b.id)).toBe(false);
    expect((await sinkRows("ErrorLog", known.error)).length, "el error forzado dejo su fila").toBe(
      1,
    );
    expect(
      (await sinkRows("Alert")).filter((row) => row.includes(seed.a.id)).length,
      "alertas de A",
    ).toBeGreaterThan(1);
    expect(
      sender.sent.length,
      "se enviaron emails de gestion (liquidacion y resumen)",
    ).toBeGreaterThanOrEqual(2);
    expect(
      sender.sent.some((mail) => mail.to.includes(S.ownerEmail)),
      "el email de la liquidacion llego al propietario",
    ).toBe(true);
    const job = await migrator.query<{ status: string; rowsError: number }>(
      `SELECT "status","rowsError" FROM "ImportJob" WHERE "id" = $1`,
      [flow.importJobId],
    );
    expect(job.rows[0]).toMatchObject({ status: "completed", rowsError: 2 });
    expect(logLines.length, "se capturaron logs").toBeGreaterThan(10);
    // Nada de lo ejercitado cayo en B: ni personas, ni contratos, ni cobros, ni liquidaciones, ni gastos con los centinelas.
    expect(
      Number(
        (
          await migrator.query<{ n: string }>(
            `SELECT count(*) AS n FROM "Person" WHERE "tenantId" = $1 AND "name" LIKE '%Centinela%'`,
            [seed.b.id],
          )
        ).rows[0]!.n,
      ),
    ).toBe(0);
    for (const table of B_TABLES) {
      expect(await countB(table), `${table} de B cambio por los flujos de A`).toBe(
        bBaseline[table],
      );
    }
  });

  it("control positivo: el barrido detecta un centinela plantado a proposito", () => {
    expect(leaks(`algo ${S.cbu} algo`)).toEqual([S.cbu]);
    expect(leaks("algo Quimbay algo")).toEqual(["Quimbay"]);
    expect(leaks("sin datos personales")).toEqual([]);
  });
});

describe("SEC-30 · ningun sumidero contiene datos personales", () => {
  it("OutboxJob: payload, clave de idempotencia y ultimo error llevan solo ids y etiquetas (los emails de gestion y la importacion incluidos)", async () => {
    const rows = await sinkRows("OutboxJob", known.outbox);
    expect(rows.length).toBeGreaterThan(2);
    expect(leaks(rows.join("\n"))).toEqual([]);
    // Y ademas la FORMA: el payload de un job de gestion es un id o una etiqueta, nunca texto libre.
    const { rows: payloads } = await migrator.query<{
      type: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT "type","payload" FROM "OutboxJob" WHERE "id" <> ALL($1::uuid[]) AND "type" IN ('email','management_import')`,
      [[...known.outbox]],
    );
    expect(payloads.length).toBeGreaterThan(2);
    for (const { payload } of payloads) {
      for (const [name, value] of Object.entries(payload)) {
        expect(
          name === "template" || /Id$/.test(name),
          `clave de payload no permitida: ${name}`,
        ).toBe(true);
        expect(typeof value, `payload.${name}`).toBe("string");
      }
    }
  });

  it("AuditLog: ni el antes ni el despues; las ediciones de Person solo llevan los NOMBRES de los campos", async () => {
    const rows = await sinkRows("AuditLog", known.audit);
    expect(rows.length).toBeGreaterThan(10);
    expect(leaks(rows.join("\n"))).toEqual([]);
    const edited = await migrator.query<{ after: { fields: string[] } | null; before: unknown }>(
      `SELECT "after","before" FROM "AuditLog" WHERE "action" = 'management.person.updated' AND "entityId" = $1`,
      [flow.ownerId],
    );
    expect(edited.rows).toHaveLength(1);
    expect(edited.rows[0]!.before).toBeNull();
    expect(Object.keys(edited.rows[0]!.after ?? {})).toEqual(["fields"]);
  });

  it("ErrorLog: el error forzado con datos personales en su mensaje no los guarda (ni el CBU, ni el email, ni el nombre)", async () => {
    const rows = await sinkRows("ErrorLog", known.error);
    expect(rows).toHaveLength(1);
    expect(leaks(rows.join("\n"))).toEqual([]);
  });

  it("Alert.data (y el resto de la fila de cada alerta): solo ids, conteos y codigos", async () => {
    const rows = await sinkRows("Alert");
    expect(rows.length).toBeGreaterThan(1);
    expect(leaks(rows.join("\n"))).toEqual([]);
    const { rows: data } = await migrator.query<{ type: string; data: Record<string, unknown> }>(
      `SELECT "type","data" FROM "Alert" WHERE "tenantId" = $1`,
      [seed.a.id],
    );
    for (const alert of data) {
      for (const [name, value] of Object.entries(alert.data)) {
        expect(
          ["string", "number", "boolean"].includes(typeof value) || value === null,
          `Alert.data.${name} de ${alert.type} no es un valor simple`,
        ).toBe(true);
      }
    }
  });

  it("libro: ni LedgerTransaction ni LedgerEntry (ninguna columna) guardan nombres, documentos ni textos de las personas", async () => {
    const transactions = await sinkRows("LedgerTransaction");
    const entries = await sinkRows("LedgerEntry");
    expect(transactions.length).toBeGreaterThan(5);
    expect(entries.length).toBeGreaterThan(10);
    expect(leaks(transactions.join("\n"))).toEqual([]);
    expect(leaks(entries.join("\n"))).toEqual([]);
  });

  it("importacion (SEC-30 / SEC-31): `ImportRow.errors` guarda solo {field, code} y ni errors, ni el trabajo, ni su resumen llevan valores", async () => {
    const { rows } = await migrator.query<{ status: string; errors: unknown }>(
      `SELECT "status","errors" FROM "ImportRow" WHERE "jobId" = $1`,
      [flow.importJobId],
    );
    const withErrors = rows.filter((row) => row.status === "skipped");
    expect(
      withErrors.length,
      "la fila invalida quedo omitida con sus errores",
    ).toBeGreaterThanOrEqual(1);
    for (const row of rows) {
      expect(leaks(JSON.stringify(row.errors ?? null)), "errors con valores").toEqual([]);
      for (const error of (row.errors ?? []) as Record<string, unknown>[]) {
        expect(Object.keys(error).sort()).toEqual(["code", "field"]);
      }
    }
    const fields = rows.flatMap((row) =>
      ((row.errors ?? []) as { field: string }[]).map((error) => error.field),
    );
    expect(fields, "campos con error de la fila invalida").toEqual(
      expect.arrayContaining(["documentNumber", "email"]),
    );
    const job = await sinkRows("ImportJob");
    expect(leaks(job.join("\n")), "ImportJob").toEqual([]);
  });

  it("logs: ninguna linea (la API, los jobs, el outbox y los handlers) lleva nombres, documentos, CBU, emails, telefonos, domicilios ni nombres de archivo", () => {
    expect(logLines.length).toBeGreaterThan(10);
    const text = logLines.join("\n");
    expect(leaks(text)).toEqual([]);
    for (const line of logLines) {
      // Ningun email ni telefono con forma de dato real (los `@example.com` de la prueba ya estan en los centinelas).
      expect(line, "email en un log").not.toMatch(/[\w.+-]+@example\.com/);
    }
  });

  it("los emails de gestion llevan al propietario en el DESTINATARIO (donde corresponde) pero su clave de idempotencia y el outbox no", async () => {
    const toOwner = sender.sent.filter((mail) => mail.to.includes(S.ownerEmail));
    expect(toOwner.length).toBeGreaterThanOrEqual(1);
    for (const mail of sender.sent) expect(mail.idempotencyKey).not.toContain("@");
    const resumen = sender.sent.find((mail) => /resumen/i.test(mail.subject));
    if (resumen) {
      // El resumen diario lleva conteos y un enlace, sin nombres (FUN-28).
      expect(leaks(`${resumen.subject}\n${resumen.text ?? ""}\n${resumen.html ?? ""}`)).toEqual([]);
    }
  });
});
