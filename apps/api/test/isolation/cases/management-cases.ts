import { randomUUID } from "node:crypto";
import request from "supertest";
import {
  diffSnapshots,
  snapshotTenant,
  type IsolationWorld,
  type TenantKey,
} from "../../../test-utils/isolation-world.js";
import type { CustomCase, PanelCase, ParamFixtures, RouteCase } from "../engine/cases.js";
import { tenantMarkers } from "../engine/routes-engine.js";
// --- GM6-03 ---
import { emptyImportSummary } from "@smartprop/shared";
import { buildCsv, buildXlsx, exampleRows } from "../../../test-utils/import-fixtures.js";
// --- fin GM6-03 ---

/**
 * Siembra (como `migrator`, en UNA transaccion: el trigger de sellado exige que asiento y movimientos nazcan juntos) un asiento
 * balanceado de pesos en un tenant: caja de terceros, su cuenta `1.1` y la cuenta `4.1`. Devuelve el ID del asiento.
 */
async function seedLedgerTransaction(world: IsolationWorld, tenant: TenantKey): Promise<string> {
  const tenantId = world.seed[tenant].id;
  const { migrator } = world;
  await migrator.query("BEGIN");
  try {
    const cash = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
         VALUES ($1,$2,'cash','third_party','ARS') RETURNING "id"`,
        [tenantId, `Caja ${randomUUID().slice(0, 8)}`],
      )
    ).rows[0]!.id;
    const cashAccount = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency","cashAccountId")
         VALUES ($1,'1.1','asset','debit','ARS',$2) RETURNING "id"`,
        [tenantId, cash],
      )
    ).rows[0]!.id;
    await migrator.query(
      `INSERT INTO "LedgerAccount" ("tenantId","code","type","normalBalance","currency")
       VALUES ($1,'4.1','income','credit','ARS') ON CONFLICT DO NOTHING`,
      [tenantId],
    );
    const income = (
      await migrator.query<{ id: string }>(
        `SELECT "id" FROM "LedgerAccount" WHERE "tenantId" = $1 AND "code" = '4.1' AND "currency" = 'ARS'`,
        [tenantId],
      )
    ).rows[0]!.id;
    const transactionId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LedgerTransaction" ("tenantId","kind","occurredOn","sourceType","sourceId","idempotencyKey")
         VALUES ($1,'lease_payment',(now() AT TIME ZONE 'UTC')::date,'lease_payment',$2,$3) RETURNING "id"`,
        [tenantId, randomUUID(), `iso:${randomUUID()}`],
      )
    ).rows[0]!.id;
    for (const [lineNo, account, direction] of [
      [1, cashAccount, "debit"],
      [2, income, "credit"],
    ] as const) {
      await migrator.query(
        `INSERT INTO "LedgerEntry" ("tenantId","transactionId","lineNo","accountId","direction","amount","currency")
         VALUES ($1,$2,$3,$4,$5,123456,'ARS')`,
        [tenantId, transactionId, lineNo, account, direction],
      );
    }
    await migrator.query("COMMIT");
    return transactionId;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

const ledgerTransactions = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: {
    own: await seedLedgerTransaction(world, "a"),
    foreign: await seedLedgerTransaction(world, "b"),
  },
});

/** Tipo de inmueble propio de los casos de personas (id fijo: el body de un caso es estatico). */
const PEOPLE_PROPERTY_TYPE_ID = "5a5a0000-0000-4000-8000-0000000000c1";
/** Persona de A que el caso de titulares usa en su body (el body es estatico: el id es fijo). */
const OWNER_PERSON_A_ID = "5a5a0000-0000-4000-8000-0000000000c2";
/** Textos de las filas propias y ajenas de los listados: el motor exige que A los vea y que nada de B salga. */
const PERSON_MARKER_A = "Persona Propia Gestion Iso A";
const PERSON_MARKER_B = "Persona Ajena Gestion Iso B";
const PROPERTY_MARKER_A = "Calle Gestion Propia 100";
const PROPERTY_MARKER_B = "Calle Gestion Ajena 200";

async function seedPersonRow(
  world: IsolationWorld,
  tenant: TenantKey,
  name: string,
  roles: readonly string[] = ["lessee"],
  id: string = randomUUID(),
): Promise<string> {
  const { rows } = await world.migrator.query<{ id: string }>(
    `INSERT INTO "Person" ("id","tenantId","kind","name","roles") VALUES ($1,$2,'natural',$3,$4::text[])
     ON CONFLICT ("id") DO UPDATE SET "name" = EXCLUDED."name" RETURNING "id"`,
    [id, world.seed[tenant].id, name, [...roles]],
  );
  return rows[0]!.id;
}

async function seedPropertyRow(
  world: IsolationWorld,
  tenant: TenantKey,
  address: string,
): Promise<string> {
  await world.migrator.query(
    `INSERT INTO "PropertyType" ("id","slug","name") VALUES ($1,'iso-tipo-gestion','Tipo de gestion')
     ON CONFLICT DO NOTHING`,
    [PEOPLE_PROPERTY_TYPE_ID],
  );
  const { rows } = await world.migrator.query<{ id: string }>(
    `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,$3) RETURNING "id"`,
    [world.seed[tenant].id, PEOPLE_PROPERTY_TYPE_ID, address],
  );
  return rows[0]!.id;
}

async function seedContactRow(world: IsolationWorld, tenant: TenantKey): Promise<string> {
  const { rows } = await world.migrator.query<{ id: string }>(
    `INSERT INTO "Contact" ("tenantId","name","emailNorm") VALUES ($1,$2,$3) RETURNING "id"`,
    [world.seed[tenant].id, `Contacto Gestion ${tenant}`, `${randomUUID()}@example.com`],
  );
  return rows[0]!.id;
}

/** Una persona propia y una ajena por cada pedido (el caso las consume: archivar, editar). */
const freshPeople = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: {
    own: await seedPersonRow(world, "a", "Persona Fresca Iso A"),
    foreign: await seedPersonRow(world, "b", "Persona Fresca Iso B"),
  },
});

/** Inmueble propio y ajeno, cada uno con un titular de 10000 (los titulares ajenos son lo que no puede salir). */
const freshProperties = async (world: IsolationWorld): Promise<ParamFixtures> => {
  await seedPersonRow(world, "a", "Titular Propio Gestion Iso A", ["owner"], OWNER_PERSON_A_ID);
  return {
    propertyId: {
      own: await seedPropertyRow(world, "a", `Calle Titulares ${randomUUID().slice(0, 8)}`),
      foreign: await seedPropertyRow(world, "b", `Calle Titulares ${randomUUID().slice(0, 8)}`),
    },
  };
};

/** Listados: siembra filas de A y de B con marcas fijas. El parametro `marker` solo transporta el texto ajeno al escaneo de fugas. */
const peopleListing = async (world: IsolationWorld): Promise<ParamFixtures> => {
  await seedPersonRow(
    world,
    "a",
    PERSON_MARKER_A,
    ["lessee"],
    "5a5a0000-0000-4000-8000-0000000000c3",
  );
  await seedPersonRow(
    world,
    "b",
    PERSON_MARKER_B,
    ["lessee"],
    "5a5a0000-0000-4000-8000-0000000000c4",
  );
  return { marker: { own: PERSON_MARKER_A, foreign: PERSON_MARKER_B } };
};

const managedListing = async (world: IsolationWorld): Promise<ParamFixtures> => {
  for (const [tenant, address, id] of [
    ["a", PROPERTY_MARKER_A, "5a5a0000-0000-4000-8000-0000000000c5"],
    ["b", PROPERTY_MARKER_B, "5a5a0000-0000-4000-8000-0000000000c6"],
  ] as const) {
    const exists = await world.migrator.query(
      `SELECT 1 FROM "Property" WHERE "tenantId" = $1 AND "address" = $2`,
      [world.seed[tenant].id, address],
    );
    if (exists.rowCount) continue;
    const property = await seedPropertyRow(world, tenant, address);
    const owner = await seedPersonRow(world, tenant, `Titular Listado ${tenant}`, ["owner"], id);
    // El trigger de suma es diferido: se inserta y se confirma en una transaccion.
    await world.migrator.query("BEGIN");
    try {
      await world.migrator.query(
        `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
        [world.seed[tenant].id, property, owner],
      );
      await world.migrator.query("COMMIT");
    } catch (error) {
      await world.migrator.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
  return { marker: { own: PROPERTY_MARKER_A, foreign: PROPERTY_MARKER_B } };
};

const freshContacts = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  contactId: {
    own: await seedContactRow(world, "a"),
    foreign: await seedContactRow(world, "b"),
  },
});

// --- contratos de locacion (GM2-05) ---------------------------------------------------------------------------------------
/** Ids fijos: el body de un caso es estatico. Inmueble y personas de A que el alta y los reemplazos nombran en su cuerpo. */
const LEASE_PROPERTY_A_ID = "5a5a0000-0000-4000-8000-0000000000d1";
const LEASE_LESSEE_A_ID = "5a5a0000-0000-4000-8000-0000000000d2";
const LEASE_OWNER_A_ID = "5a5a0000-0000-4000-8000-0000000000d3";
const LEASE_GUARANTOR_A_ID = "5a5a0000-0000-4000-8000-0000000000d4";
const LEASE_CASH_A_ID = "5a5a0000-0000-4000-8000-0000000000d5";
const LEASE_MARKER_A = "Inquilino Contrato Propio Iso A";
const LEASE_MARKER_B = "Inquilino Contrato Ajeno Iso B";

async function insertLease(
  world: IsolationWorld,
  tenantId: string,
  property: string,
  owner: string,
  lessee: string,
  status: "draft" | "active",
): Promise<string> {
  const { migrator } = world;
  await migrator.query("BEGIN");
  try {
    await migrator.query(
      `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000)
       ON CONFLICT DO NOTHING`,
      [tenantId, property, owner],
    );
    // El numero sale de la misma numeracion que usa la API (si no, el alta por la API chocaria con los sembrados).
    const number = (
      await migrator.query<{ lastValue: number }>(
        `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue") VALUES ($1,'contract',1)
         ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = "ManagementSequence"."lastValue" + 1
         RETURNING "lastValue"`,
        [tenantId],
      )
    ).rows[0]!.lastValue;
    const activation =
      status === "active"
        ? `'active', '2027-01-01'::date, '2027-01-01'::date, now()`
        : `'draft', NULL::date, NULL::date, NULL::timestamptz`;
    const contract = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LeaseContract"
           ("tenantId","number","propertyId","lesseeId","regime","startDate","endDate","currency","baseRentAmount","currentRentAmount",
            "indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination","adminFeeBp","adminFeeBase",
            "status","firstInstallmentPeriod","adjustmentAnchor","activatedAt")
         VALUES ($1, $4, $2::uuid, $3::uuid, 'dnu70_2023', '2027-01-01', '2029-01-01', 'ARS', 100000, 100000,
                'icl', 6, 10, 0, 'owner', 0, 'rent', ${activation})
         RETURNING "id"`,
        [tenantId, property, lessee, number],
      )
    ).rows[0]!.id;
    await migrator.query(
      `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
      [tenantId, contract, owner],
    );
    await migrator.query("COMMIT");
    return contract;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Siembra un contrato (borrador o activo) con su inmueble, titular unico al 100 %, inquilino y propietarios al firmar. */
async function seedLeaseRow(
  world: IsolationWorld,
  tenant: TenantKey,
  options: { status?: "draft" | "active"; lesseeName?: string } = {},
): Promise<string> {
  const property = await seedPropertyRow(
    world,
    tenant,
    `Calle Contrato ${randomUUID().slice(0, 8)}`,
  );
  const owner = await seedPersonRow(
    world,
    tenant,
    `Titular Contrato ${tenant}`,
    ["owner"],
    randomUUID(),
  );
  const lessee = await seedPersonRow(
    world,
    tenant,
    options.lesseeName ?? `Inquilino Contrato ${tenant}`,
    ["lessee"],
    randomUUID(),
  );
  return insertLease(
    world,
    world.seed[tenant].id,
    property,
    owner,
    lessee,
    options.status ?? "draft",
  );
}

/** Un contrato en borrador propio y uno ajeno por cada pedido (el caso los consume: editar, borrar, activar). */
const freshDraftLeases = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: { own: await seedLeaseRow(world, "a"), foreign: await seedLeaseRow(world, "b") },
});

/** Un contrato activo propio y uno ajeno (rescindir, depositos). */
const freshActiveLeases = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: {
    own: await seedLeaseRow(world, "a", { status: "active" }),
    foreign: await seedLeaseRow(world, "b", { status: "active" }),
  },
});

/** Listado: un contrato de A y uno de B con marcas fijas (el parametro `marker` solo transporta el texto ajeno al escaneo). */
const leaseListing = async (world: IsolationWorld): Promise<ParamFixtures> => {
  for (const [tenant, name] of [
    ["a", LEASE_MARKER_A],
    ["b", LEASE_MARKER_B],
  ] as const) {
    const exists = await world.migrator.query(
      `SELECT 1 FROM "Person" WHERE "tenantId" = $1 AND "name" = $2`,
      [world.seed[tenant].id, name],
    );
    if (!exists.rowCount) await seedLeaseRow(world, tenant, { lesseeName: name });
  }
  return { marker: { own: LEASE_MARKER_A, foreign: LEASE_MARKER_B } };
};

/** Inmueble de A con titular, inquilino y garante de ids fijos: lo que nombran los cuerpos del alta y de los reemplazos. */
async function leaseBase(world: IsolationWorld): Promise<void> {
  const tenantId = world.seed.a.id;
  await seedPersonRow(world, "a", "Titular Base Contrato A", ["owner"], LEASE_OWNER_A_ID);
  await seedPersonRow(world, "a", "Inquilino Base Contrato A", ["lessee"], LEASE_LESSEE_A_ID);
  await seedPersonRow(world, "a", "Garante Base Contrato A", ["guarantor"], LEASE_GUARANTOR_A_ID);
  const exists = await world.migrator.query(`SELECT 1 FROM "Property" WHERE "id" = $1`, [
    LEASE_PROPERTY_A_ID,
  ]);
  if (exists.rowCount) return;
  await seedPropertyRow(world, "a", "Calle Base Contrato 1"); // asegura el tipo de inmueble
  await world.migrator.query(
    `INSERT INTO "Property" ("id","tenantId","propertyTypeId","address") VALUES ($1,$2,$3,'Calle Base Contrato 2')`,
    [LEASE_PROPERTY_A_ID, tenantId, PEOPLE_PROPERTY_TYPE_ID],
  );
  await world.migrator.query("BEGIN");
  try {
    await world.migrator.query(
      `INSERT INTO "PropertyOwner" ("tenantId","propertyId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
      [tenantId, LEASE_PROPERTY_A_ID, LEASE_OWNER_A_ID],
    );
    await world.migrator.query("COMMIT");
  } catch (error) {
    await world.migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Solo el inmueble y las personas de ids fijos que el cuerpo del alta nombra. */
const leaseCreateBase = async (world: IsolationWorld): Promise<ParamFixtures> => {
  await leaseBase(world);
  return {};
};

/** Un borrador propio y uno ajeno, mas las personas de ids fijos que el cuerpo del caso nombra. */
const draftLeasesWithBase = async (world: IsolationWorld): Promise<ParamFixtures> => {
  await leaseBase(world);
  return freshDraftLeases(world);
};

/**
 * GESTION (D47, GM1-04): SEC-01 con las rutas REALES de `/api/v1/management`. El mundo de aislamiento habilita todas las
 * features (incluida `management`) y siembra los ajustes de A y B. El motor pide cada ruta con un usuario de A: la edicion
 * solo cambia los ajustes de A (la suite verifica que B no cambio) y ninguna respuesta contiene datos de B. La cobertura
 * completa del hito (SEC-19, SEC-20, SEC-35 sobre el libro) la agrega GM1-05; los nuevos modulos de gestion suman aca sus rutas.
 */
export const MANAGEMENT_CASES: Record<string, RouteCase> = {
  "GET /api/v1/management/settings": { kind: "panel", ownStatus: [200] },
  "PUT /api/v1/management/settings": {
    kind: "panel",
    body: { receiptPointOfSale: 2 },
    ownStatus: [200],
  },
  // Libro (GM1-03): solo lectura. El asiento de B se pide con un usuario de A: 404 identico al de un ID inexistente.
  "GET /api/v1/management/ledger/transactions": { kind: "panel", ownStatus: [200] },
  "GET /api/v1/management/ledger/transactions/:id": {
    kind: "panel",
    params: ledgerTransactions,
    ownStatus: [200],
  },
  "GET /api/v1/management/ledger/trial-balance": { kind: "panel", ownStatus: [200] },
  // Personas y titulares (GM2-04). El agente tambien usa las de lectura y alta/edicion (sin CBU).
  "GET /api/v1/management/people": {
    kind: "panel",
    params: peopleListing,
    ownStatus: [200],
    expectOwnMarkers: () => [PERSON_MARKER_A],
  },
  "POST /api/v1/management/people": {
    kind: "panel",
    body: { kind: "natural", name: "Alta Iso Gestion", roles: ["lessee"] },
    ownStatus: [201],
  },
  "GET /api/v1/management/people/:id": { kind: "panel", params: freshPeople, ownStatus: [200] },
  "PUT /api/v1/management/people/:id": {
    kind: "panel",
    params: freshPeople,
    body: { name: "Nombre Editado Iso" },
    ownStatus: [200],
  },
  // La llamada de control corre una vez por rol con la misma persona: la segunda ya la encuentra archivada (o sin archivar).
  "POST /api/v1/management/people/:id/archive": {
    kind: "panel",
    params: freshPeople,
    ownStatus: [200, 409],
  },
  "POST /api/v1/management/people/:id/unarchive": {
    kind: "panel",
    params: freshPeople,
    ownStatus: [200, 409],
  },
  "POST /api/v1/management/people/from-contact/:contactId": {
    kind: "panel",
    params: freshContacts,
    body: { roles: ["lessee"] },
    ownStatus: [201],
  },
  "GET /api/v1/management/properties/managed": {
    kind: "panel",
    params: managedListing,
    ownStatus: [200],
    expectOwnMarkers: () => [PROPERTY_MARKER_A],
  },
  "GET /api/v1/management/properties/:propertyId/owners": {
    kind: "panel",
    params: freshProperties,
    ownStatus: [200],
  },
  "PUT /api/v1/management/properties/:propertyId/owners": {
    kind: "panel",
    params: freshProperties,
    body: { owners: [{ personId: OWNER_PERSON_A_ID, shareBp: 10000 }] },
    ownStatus: [200],
  },
  // Contratos de locacion (GM2-05). El agente tambien lista, ve, crea y edita borradores. La llamada de control corre una vez por rol
  // con el mismo contrato: la segunda ya lo encuentra activado, rescindido o borrado (409/404). Las dos rutas de deposito exigen
  // `Idempotency-Key` y el motor no manda cabeceras propias: su control responde 422 (la ruta existe y valida); el 404 del recurso
  // ajeno se comprueba antes (el registro resuelve el recurso antes que la cabecera) y la integracion cubre el resto.
  "GET /api/v1/management/contracts": {
    kind: "panel",
    params: leaseListing,
    ownStatus: [200],
    expectOwnMarkers: () => [LEASE_MARKER_A],
  },
  "POST /api/v1/management/contracts": {
    kind: "panel",
    params: leaseCreateBase,
    body: {
      propertyId: LEASE_PROPERTY_A_ID,
      lesseeId: LEASE_LESSEE_A_ID,
      regime: "dnu70_2023",
      startDate: "2027-01-01",
      endDate: "2029-01-01",
      currency: "ARS",
      baseRentAmount: 100000,
      indexType: "icl",
      adjustEveryMonths: 6,
      dueDay: 10,
    },
    ownStatus: [201],
  },
  "GET /api/v1/management/contracts/:id": {
    kind: "panel",
    params: freshDraftLeases,
    ownStatus: [200],
  },
  "PUT /api/v1/management/contracts/:id": {
    kind: "panel",
    params: freshDraftLeases,
    body: { dueDay: 12 },
    ownStatus: [200],
  },
  "DELETE /api/v1/management/contracts/:id": {
    kind: "panel",
    params: freshDraftLeases,
    ownStatus: [204, 404],
  },
  "PUT /api/v1/management/contracts/:id/owners": {
    kind: "panel",
    params: draftLeasesWithBase,
    body: { owners: [{ personId: LEASE_OWNER_A_ID, shareBp: 10000 }] },
    ownStatus: [200],
  },
  "PUT /api/v1/management/contracts/:id/guarantors": {
    kind: "panel",
    params: draftLeasesWithBase,
    body: { guarantors: [{ personId: LEASE_GUARANTOR_A_ID }] },
    ownStatus: [200],
  },
  "PUT /api/v1/management/contracts/:id/line-templates": {
    kind: "panel",
    params: freshDraftLeases,
    body: {
      lineTemplates: [{ kind: "expenses", description: "Expensas", fromPeriod: "2027-01-01" }],
    },
    ownStatus: [200],
  },
  "POST /api/v1/management/contracts/:id/activate": {
    kind: "panel",
    params: freshDraftLeases,
    body: {},
    ownStatus: [200, 409],
  },
  "POST /api/v1/management/contracts/:id/terminate": {
    kind: "panel",
    params: freshActiveLeases,
    body: { terminatedOn: "2027-06-01", reason: "other" },
    ownStatus: [200, 409],
  },
  "POST /api/v1/management/contracts/:id/deposit/receive": {
    kind: "panel",
    params: freshActiveLeases,
    body: { cashAccountId: LEASE_CASH_A_ID, receivedOn: "2027-01-01" },
    ownStatus: [422],
  },
  "POST /api/v1/management/contracts/:id/deposit/return": {
    kind: "panel",
    params: freshActiveLeases,
    body: {
      cashAccountId: LEASE_CASH_A_ID,
      returnedOn: "2027-01-01",
      toLesseeAmount: 100,
      toOwnersAmount: 0,
    },
    ownStatus: [422],
  },
};

// ---------------------------------------------------------------------------------------------------------------------
// GM2-06 documents (bloque aislado). SEC-01 / SEC-25 con las rutas REALES de `/api/v1/management/documents`.
// ---------------------------------------------------------------------------------------------------------------------

/** Documento disponible NUEVO de A (para el caso que lo borra: el sembrado se conserva para otras pruebas). */
async function seedOwnDocument(world: IsolationWorld): Promise<string> {
  const tenantId = world.seed.a.id;
  const id = randomUUID();
  await world.migrator.query(
    `INSERT INTO "Document"
       ("id","tenantId","kind","ownerType","ownerId","fileName","mimeType","sizeBytes","storageKey","sha256","status","uploadedBy")
     SELECT $1,$2,'contract','lease_contract',$3,'caso-sec01.pdf','application/pdf',1024,$4,$5,'available',"id"
     FROM "User" WHERE "tenantId" = $2 LIMIT 1`,
    [id, tenantId, world.seed.a.contractId, `tenants/${tenantId}/documents/${id}`, "a".repeat(64)],
  );
  return id;
}

const documentLink: PanelCase = {
  kind: "panel",
  params: (world) => ({ id: { own: world.seed.a.documentId, foreign: world.seed.b.documentId } }),
  ownStatus: [200],
};

const documentDelete: PanelCase = {
  kind: "panel",
  params: async (world) => ({
    id: { own: await seedOwnDocument(world), foreign: world.seed.b.documentId },
  }),
  ownStatus: [204],
};

const PDF_BYTES = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from("caso de aislamiento")]);

/** Listado y subida: llevan campos propios (no hay un `:id` que el motor pueda reemplazar), por eso son casos propios. */
const documentsCustom: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-25"],
  async run(world, route) {
    const out: string[] = [];
    const key = `${route.method.toUpperCase()} ${route.path}`;
    const token = world.panelToken("a", "owner");
    const markersB = [
      ...tenantMarkers(world, "b"),
      world.seed.b.contractId,
      world.seed.b.documentId,
      world.seed.b.documentFileName,
    ];
    const before = await snapshotTenant(world.migrator, world.seed.b.id);
    const isUpload = route.method === "post";
    const send = (ownerId: string, extra: Record<string, string> = {}) => {
      if (!isUpload) {
        return request(world.app)
          .get(route.path)
          .query({ ownerType: "lease_contract", ownerId, ...extra })
          .set("Authorization", `Bearer ${token}`);
      }
      let call = request(world.app)
        .post(route.path)
        .set("Authorization", `Bearer ${token}`)
        .set("x-tenant-id", world.seed.b.id)
        .field("kind", "contract")
        .field("ownerType", "lease_contract")
        .field("ownerId", ownerId);
      for (const [name, value] of Object.entries(extra)) call = call.field(name, value);
      return call.attach("file", PDF_BYTES, {
        filename: "caso.pdf",
        contentType: "application/pdf",
      });
    };
    const leaks = (label: string, text: string) => {
      for (const marker of markersB) {
        if (text.includes(marker)) out.push(`${key}: ${label} contiene datos de B: ${marker}`);
      }
    };

    // Control propio: funciona (no es un 404 de ruta inexistente) y no mezcla datos de B.
    const own = await send(world.seed.a.contractId);
    const expected = isUpload ? 201 : 200;
    if (own.status !== expected) {
      out.push(`${key}: el control propio respondio ${own.status}, se esperaba ${expected}`);
    }
    leaks("la respuesta propia", own.text);
    if (!isUpload && !own.text.includes(world.seed.a.documentFileName)) {
      out.push(`${key}: el listado propio no devolvio el documento de A; el control es vacuo`);
    }

    // El contrato de B y uno inexistente: 404 identico; sin datos de B.
    const foreign = await send(world.seed.b.contractId);
    const missing = await send(randomUUID());
    const shape = (res: request.Response) =>
      JSON.stringify({ status: res.status, message: res.body?.message, code: res.body?.code });
    if (foreign.status !== 404) {
      out.push(`${key}: el contrato de B respondio ${foreign.status}, se esperaba 404`);
    }
    if (shape(foreign) !== shape(missing)) {
      out.push(`${key}: el contrato de B se distingue de uno inexistente`);
    }
    leaks("la respuesta 404", foreign.text);

    if (isUpload) {
      // Una clave de objeto o un tenant enviados por el cliente no se aceptan (SEC-25): 422 y nada se guarda.
      const forged = await send(world.seed.a.contractId, {
        storageKey: `tenants/${world.seed.b.id}/documents/${world.seed.b.documentId}`,
      });
      if (forged.status !== 422) {
        out.push(`${key}: una storageKey del cliente respondio ${forged.status}, se esperaba 422`);
      }
      const asB = await send(world.seed.a.contractId, { tenantId: world.seed.b.id });
      if (asB.status !== 422) {
        out.push(`${key}: un tenantId del cliente respondio ${asB.status}, se esperaba 422`);
      }
    }
    const changed = diffSnapshots(before, await snapshotTenant(world.migrator, world.seed.b.id));
    if (changed.length > 0) out.push(`${key}: el tenant B CAMBIO: ${changed.join(", ")}`);
    return out;
  },
};

Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/documents": documentsCustom,
  "POST /api/v1/management/documents": documentsCustom,
  "GET /api/v1/management/documents/:id/link": documentLink,
  "DELETE /api/v1/management/documents/:id": documentDelete,
} satisfies Record<string, RouteCase>);

// ---------------------------------------------------------------------------------------------------------------------
// --- GM3-04 installments (bloque aislado). SEC-01 / SEC-28 con las rutas REALES de `/api/v1/management/installments`.
// ---------------------------------------------------------------------------------------------------------------------

let installmentCaseSeq = 0;

/**
 * Borrador NUEVO y completo (una linea de alquiler) sobre el contrato sembrado del tenant, en un periodo que ninguna otra cuota usa
 * (desde 2040): lo consume cada caso (editar lineas, emitir, descartar) y la llamada de control de cada rol lo encuentra todavia
 * borrador o ya emitido/descartado (200 o 409).
 */
async function seedFreshDraftInstallment(
  world: IsolationWorld,
  tenant: TenantKey,
): Promise<string> {
  const tenantId = world.seed[tenant].id;
  const first = new Date(Date.UTC(2040, installmentCaseSeq, 1));
  installmentCaseSeq += 1;
  const period = first.toISOString().slice(0, 10);
  const due = new Date(Date.UTC(2040, installmentCaseSeq - 1, 10)).toISOString().slice(0, 10);
  const id = (
    await world.migrator.query<{ id: string }>(
      `INSERT INTO "Installment" ("tenantId","contractId","periodMonth","dueDate","status","totalAmount")
       VALUES ($1,$2,$3,$4,'draft',100000) RETURNING "id"`,
      [tenantId, world.seed[tenant].contractId, period, due],
    )
  ).rows[0]!.id;
  await world.migrator.query(
    `INSERT INTO "InstallmentLine" ("tenantId","installmentId","position","kind","description","amount")
     VALUES ($1,$2,1,'rent','Alquiler caso aislamiento',100000)`,
    [tenantId, id],
  );
  return id;
}

const freshDraftInstallments = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: {
    own: await seedFreshDraftInstallment(world, "a"),
    foreign: await seedFreshDraftInstallment(world, "b"),
  },
});

Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/installments": {
    kind: "panel",
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.lesseePersonName],
  },
  "GET /api/v1/management/installments/:id": {
    kind: "panel",
    params: (world) => ({
      id: { own: world.seed.a.installmentId, foreign: world.seed.b.installmentId },
    }),
    ownStatus: [200],
  },
  "PUT /api/v1/management/installments/:id/lines": {
    kind: "panel",
    params: freshDraftInstallments,
    body: { lines: [{ kind: "rent", description: "Alquiler", amount: 120000 }] },
    ownStatus: [200],
  },
  "POST /api/v1/management/installments/:id/issue": {
    kind: "panel",
    params: freshDraftInstallments,
    ownStatus: [200, 409],
  },
  "POST /api/v1/management/installments/:id/void": {
    kind: "panel",
    params: freshDraftInstallments,
    body: { reasonCode: "entered_in_error" },
    ownStatus: [200, 409],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM3-04 ---
// --- GM3-05 rent-adjustments (bloque aislado). SEC-01 con las rutas REALES de `/api/v1/management/adjustments`.
// ---------------------------------------------------------------------------------------------------------------------

let adjustmentContractSeq = 0;

/**
 * Contrato activo NUEVO del tenant para un ajuste, sin crear un inmueble por pedido (el listado de inmuebles de otros casos
 * pagina): comparte inmueble, titular e inquilino del tenant y cada contrato ocupa su propio anio (sin superposicion).
 */
async function seedAdjustmentContract(world: IsolationWorld, tenant: TenantKey): Promise<string> {
  const { migrator } = world;
  const tenantId = world.seed[tenant].id;
  const base = async (sql: string, find: string, args: unknown[]): Promise<string> => {
    const found = await migrator.query<{ id: string }>(find, [tenantId]);
    return found.rows[0]?.id ?? (await migrator.query<{ id: string }>(sql, args)).rows[0]!.id;
  };
  // El inmueble sembrado del tenant: sus contratos de otros anios no se superponen con los de esta prueba.
  const property = world.seed[tenant].propertyId;
  const owner = await base(
    `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural','Titular Base Ajustes Iso',ARRAY['owner']) RETURNING "id"`,
    `SELECT "id" FROM "Person" WHERE "tenantId" = $1 AND "name" = 'Titular Base Ajustes Iso'`,
    [tenantId],
  );
  const lessee = await base(
    `INSERT INTO "Person" ("tenantId","kind","name","roles") VALUES ($1,'natural','Inquilino Base Ajustes Iso',ARRAY['lessee']) RETURNING "id"`,
    `SELECT "id" FROM "Person" WHERE "tenantId" = $1 AND "name" = 'Inquilino Base Ajustes Iso'`,
    [tenantId],
  );
  adjustmentContractSeq += 1;
  const year = 1900 + adjustmentContractSeq;
  await migrator.query("BEGIN");
  try {
    const contract = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LeaseContract"
           ("tenantId","number","propertyId","lesseeId","status","regime","startDate","endDate","currency","baseRentAmount",
            "currentRentAmount","indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination","adminFeeBp",
            "adminFeeBase","firstInstallmentPeriod","adjustmentAnchor","activatedAt","activatedBy")
         VALUES ($1,$2,$3,$4,'active','dnu70_2023',$5::date,$6::date,'ARS',100000,100000,'icl',6,10,0,'owner',0,'rent',$5::date,
                 $5::date,now(),$7) RETURNING "id"`,
        [
          tenantId,
          50_000 + adjustmentContractSeq,
          property,
          lessee,
          `${String(year)}-01-01`,
          `${String(year)}-12-31`,
          world.seed[tenant].ownerId,
        ],
      )
    ).rows[0]!.id;
    await migrator.query(
      `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000)`,
      [tenantId, contract, owner],
    );
    await migrator.query("COMMIT");
    return contract;
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Ajuste de un contrato activo (propio o ajeno) en el estado pedido; el contrato nace con alquiler 100000. */
async function seedAdjustmentRow(
  world: IsolationWorld,
  tenant: TenantKey,
  status: "proposed" | "applied",
  contractId?: string,
): Promise<string> {
  const contract = contractId ?? (await seedAdjustmentContract(world, tenant));
  const { rows } = await world.migrator.query<{ id: string }>(
    `INSERT INTO "RentAdjustment"
       ("tenantId","contractId","effectivePeriod","status","previousAmount","newAmount","startIndexDate","startIndexE6",
        "endIndexDate","endIndexE6")
     VALUES ($1,$2,'2027-07-01',$3,100000,110000,'2027-01-01',100000000,'2027-06-01',110000000)
     ON CONFLICT ("contractId","effectivePeriod") DO UPDATE SET "updatedAt" = now() RETURNING "id"`,
    [world.seed[tenant].id, contract, status],
  );
  return rows[0]!.id;
}

/** Un ajuste propuesto propio y uno ajeno por cada pedido (el caso los consume: aplicar, omitir). */
const freshProposedAdjustments = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: {
    own: await seedAdjustmentRow(world, "a", "proposed"),
    foreign: await seedAdjustmentRow(world, "b", "proposed"),
  },
});

/** Un ajuste aplicado propio y uno ajeno (revertir). */
const freshAppliedAdjustments = async (world: IsolationWorld): Promise<ParamFixtures> => ({
  id: {
    own: await seedAdjustmentRow(world, "a", "applied"),
    foreign: await seedAdjustmentRow(world, "b", "applied"),
  },
});

/** Listado: un ajuste de A y uno de B sobre los contratos con las marcas fijas de `leaseListing`. */
const adjustmentListing = async (world: IsolationWorld): Promise<ParamFixtures> => {
  const markers = await leaseListing(world);
  for (const [tenant, name] of [
    ["a", LEASE_MARKER_A],
    ["b", LEASE_MARKER_B],
  ] as const) {
    const { rows } = await world.migrator.query<{ id: string }>(
      `SELECT c."id" FROM "LeaseContract" c JOIN "Person" l ON l."id" = c."lesseeId" AND l."tenantId" = c."tenantId"
        WHERE c."tenantId" = $1 AND l."name" = $2`,
      [world.seed[tenant].id, name],
    );
    if (rows[0]) await seedAdjustmentRow(world, tenant, "proposed", rows[0].id);
  }
  return markers;
};

Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/adjustments": {
    kind: "panel",
    params: adjustmentListing,
    ownStatus: [200],
    expectOwnMarkers: () => [LEASE_MARKER_A],
  },
  "GET /api/v1/management/adjustments/:id": {
    kind: "panel",
    params: freshProposedAdjustments,
    ownStatus: [200],
  },
  // La llamada de control corre una vez por rol con el mismo ajuste: la segunda ya lo encuentra resuelto (409).
  "POST /api/v1/management/adjustments/:id/apply": {
    kind: "panel",
    params: freshProposedAdjustments,
    body: { manualAmount: 150000, note: "Acuerdo de la prueba" },
    ownStatus: [200, 409],
  },
  "POST /api/v1/management/adjustments/:id/skip": {
    kind: "panel",
    params: freshProposedAdjustments,
    body: { reason: "other" },
    ownStatus: [200, 409],
  },
  "POST /api/v1/management/adjustments/:id/revert": {
    kind: "panel",
    params: freshAppliedAdjustments,
    ownStatus: [200, 409],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM3-05 ---

// --- GM3-06 management-alerts (bloque aislado). SEC-01 con las rutas REALES de `/api/v1/management/alerts`.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Las alertas sembradas (mora de GM3-02) nacen sin persona: se la asigna el inquilino del tenant, asi el listado lleva un texto
 * propio (el nombre se arma al leer) que ninguna respuesta de B puede contener.
 */
const alertListing = async (world: IsolationWorld): Promise<ParamFixtures> => {
  for (const key of ["a", "b"] as const) {
    await world.migrator.query(`UPDATE "Alert" SET "personId" = $2 WHERE "id" = $1`, [
      world.seed[key].alertId,
      world.seed[key].lesseePersonId,
    ]);
  }
  return {};
};

Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/alerts": {
    kind: "panel",
    params: alertListing,
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.lesseePersonName],
  },
  "GET /api/v1/management/alerts/summary": { kind: "panel", ownStatus: [200] },
  // Descartar es idempotente: la llamada de control por cada rol devuelve 200 con la misma alerta.
  "POST /api/v1/management/alerts/:id/dismiss": {
    kind: "panel",
    params: (world) => ({
      id: { own: world.seed.a.alertId, foreign: world.seed.b.alertId },
    }),
    ownStatus: [200],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM3-06 ---

// --- GM4-03 cash (bloque aislado). SEC-01 / SEC-29 con las rutas REALES de `/api/v1/management/cash-accounts`. ---
// La siembra comun deja una caja con movimientos por tenant (`Caja a`, `Caja b`; saldo `ledgerAmount`).
Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/cash-accounts": {
    kind: "panel",
    // O-47: el agente lista cajas solo con `agentsCanCollect`; activada, la suite prueba tambien al agente.
    params: async (world) => {
      await enableAgentsCanCollect(world);
      return {};
    },
    ownStatus: [200],
    expectOwnMarkers: () => ["Caja a"],
  },
  // El segundo rol que llama repite el nombre: 409 es una respuesta valida de la llamada de control.
  "POST /api/v1/management/cash-accounts": {
    kind: "panel",
    body: { name: "Caja de aislamiento", kind: "cash", custody: "own", currency: "ARS" },
    ownStatus: [201, 409],
  },
  // Con el nombre de la caja de A: sin cambios en la propia (200) y, contra la de B, un renombrado que debe frenar el 404.
  "PUT /api/v1/management/cash-accounts/:id": {
    kind: "panel",
    params: (world) => ({
      id: { own: world.seed.a.cashAccountId, foreign: world.seed.b.cashAccountId },
    }),
    body: { name: "Caja a" },
    ownStatus: [200],
  },
  "GET /api/v1/management/cash-accounts/:id/movements": {
    kind: "panel",
    params: (world) => ({
      id: { own: world.seed.a.cashAccountId, foreign: world.seed.b.cashAccountId },
    }),
    ownStatus: [200],
    expectOwnMarkers: (world) => [String(world.seed.a.ledgerAmount)],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM4-03 ---

// --- GM4-05 receipts (bloque aislado). SEC-01 con las rutas REALES de recibos; la siembra deja un cobro y su recibo por tenant.
// El agente solo lee recibos con `agentsCanCollect` (si no, 403 para cualquier id, propio o ajeno, sin mirar el recurso):
// para que la suite pruebe el 404 entre tenants tambien con el agente, se activa en los dos tenants antes de armar el caso.
async function enableAgentsCanCollect(world: IsolationWorld): Promise<void> {
  for (const tenantId of [world.seed.a.id, world.seed.b.id]) {
    await world.migrator.query(
      `INSERT INTO "ManagementSettings" ("tenantId","agentsCanCollect") VALUES ($1, true)
       ON CONFLICT ("tenantId") DO UPDATE SET "agentsCanCollect" = true`,
      [tenantId],
    );
  }
}

Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/payments/:id/receipt": {
    kind: "panel",
    params: async (world) => {
      await enableAgentsCanCollect(world);
      return { id: { own: world.seed.a.leasePaymentId, foreign: world.seed.b.leasePaymentId } };
    },
    ownStatus: [200],
  },
  "GET /api/v1/management/receipts/:id/pdf": {
    kind: "panel",
    params: async (world) => {
      await enableAgentsCanCollect(world);
      return { id: { own: world.seed.a.receiptId, foreign: world.seed.b.receiptId } };
    },
    ownStatus: [200],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM4-05 ---

// --- GM4-10a payments (bloque aislado). SEC-01 / SEC-29 con las rutas REALES de cobros (`/api/v1/management/payments`). ---
// La siembra deja, por tenant, un cobro (`leasePaymentId`) sobre una cuota emitida y una caja. Un cobro nuevo exige que su fecha
// no sea futura para el reloj del tenant NI anterior al ultimo cobro de la cuota; el cobro sembrado lleva `CURRENT_DATE` de la base:
// por eso los casos adelantan el reloj de prueba a ese dia (y lo restauran) en lugar de depender de la fecha real.
const PAYMENTS = "/api/v1/management/payments";

/** Ejecuta `fn` con el reloj de prueba en el dia de base de datos del cobro sembrado; restaura el reloj al terminar. */
async function withPaymentDay<T>(
  world: IsolationWorld,
  fn: (receivedOn: string) => Promise<T>,
): Promise<T> {
  const before = world.clock.now();
  const day = (await world.migrator.query<{ day: string }>(`SELECT CURRENT_DATE::text AS day`))
    .rows[0]!.day;
  world.clock.set(`${day}T15:00:00Z`);
  try {
    return await fn(day);
  } finally {
    world.clock.set(before);
  }
}

let paymentKeySeq = 0;
const nextPaymentKey = (): string =>
  `iso-gm4-10a-${String(++paymentKeySeq)}-${randomUUID().slice(0, 8)}`;

function paymentBody(
  contractId: string,
  cashAccountId: string,
  receivedOn: string,
  amount = 1_000,
): Record<string, unknown> {
  return { contractId, cashAccountId, amount, receivedOn, method: "cash" };
}

const postPayment = (
  world: IsolationWorld,
  token: string,
  key: string,
  body: Record<string, unknown>,
) =>
  request(world.app)
    .post(PAYMENTS)
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", key)
    .send(body);

const paymentIdOf = (res: request.Response): string | undefined =>
  (res.body as { data?: { id?: string } }).data?.id;

/** Autenticacion de una ruta POST: sin token, token invalido y de superadmin (audiencia equivocada) y token de A con el tid de B. */
async function authProbes(
  world: IsolationWorld,
  label: string,
  url: string,
  body: Record<string, unknown>,
  out: string[],
  scanLeak: (label: string, text: string) => void,
): Promise<void> {
  const authCases: [string, Record<string, string>, number][] = [
    ["sin token", {}, 401],
    ["token invalido", { Authorization: "Bearer aaaa.bbbb.cccc" }, 401],
    ["token de superadmin", { Authorization: `Bearer ${world.superadminToken()}` }, 403],
    [
      "token de A con tid de B",
      { Authorization: `Bearer ${world.forgedTenantToken("a", "b")}` },
      401,
    ],
  ];
  for (const [what, headers, expected] of authCases) {
    const res = await request(world.app)
      .post(url)
      .set(headers)
      .set("Idempotency-Key", nextPaymentKey())
      .send(body);
    if (res.status !== expected) {
      out.push(
        `${label} · ${what}: respondio ${String(res.status)}, se esperaba ${String(expected)}`,
      );
    }
    scanLeak(`${label} · ${what}`, res.text);
  }
}

/** Cobro propio de A registrado por la API (para que la reversa de control tenga un cobro fresco por corrida). */
async function createOwnPaymentOfA(world: IsolationWorld): Promise<string> {
  await enableAgentsCanCollect(world);
  return withPaymentDay(world, async (receivedOn) => {
    const res = await postPayment(
      world,
      world.panelToken("a", "owner"),
      nextPaymentKey(),
      paymentBody(world.seed.a.contractId, world.seed.a.cashAccountId, receivedOn),
    );
    const id = paymentIdOf(res);
    if (res.status !== 201 || !id) {
      throw new Error(`no se pudo sembrar un cobro propio de A: ${String(res.status)} ${res.text}`);
    }
    return id;
  });
}

/**
 * `POST /payments` (cabecera `Idempotency-Key`; `PanelCase` no admite cabeceras): por cada rol de A (owner, admin, agent con
 * `agentsCanCollect`), el contrato o la caja de B dan el MISMO 404 que uno inexistente y B no cambia; la llamada de control propia
 * registra un cobro (201); un reintento identico da 200 con el mismo cobro; y la clave de idempotencia de B usada por A no devuelve
 * ni toca el cobro de B.
 */
const createPayment: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29"],
  async run(world, route) {
    const out: string[] = [];
    const a = world.seed.a;
    const b = world.seed.b;
    await enableAgentsCanCollect(world);
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const markersB = [...tenantMarkers(world, "b"), b.contractId, b.cashAccountId];
    const scanLeak = (label: string, text: string) => {
      const leaked = markersB.filter((m) => text.includes(m));
      if (leaked.length > 0)
        out.push(`${label}: la respuesta contiene datos de B: ${leaked.join(", ")}`);
    };
    const shapeOf = (res: request.Response) =>
      JSON.stringify({
        status: res.status,
        message: (res.body as { message?: unknown }).message,
        code: (res.body as { code?: unknown }).code,
      });

    // Autenticacion: sin token, token invalido, token de superadmin y token de A con el tid de B.
    await authProbes(
      world,
      "POST /payments",
      PAYMENTS,
      paymentBody(a.contractId, a.cashAccountId, "2026-01-01"),
      out,
      scanLeak,
    );

    await withPaymentDay(world, async (receivedOn) => {
      for (const role of route.roles as ("owner" | "admin" | "agent")[]) {
        const token = world.panelToken("a", role);
        const label = `POST /payments [${role} de A]`;

        // Referencias de B por el cuerpo: contrato ajeno y caja ajena, cada una contra su equivalente inexistente.
        const refs: [string, Record<string, unknown>, Record<string, unknown>][] = [
          [
            "contrato de B",
            paymentBody(b.contractId, a.cashAccountId, receivedOn),
            paymentBody(randomUUID(), a.cashAccountId, receivedOn),
          ],
          [
            "caja de B",
            paymentBody(a.contractId, b.cashAccountId, receivedOn),
            paymentBody(a.contractId, randomUUID(), receivedOn),
          ],
        ];
        for (const [what, foreignBody, missingBody] of refs) {
          const foreign = await postPayment(world, token, nextPaymentKey(), foreignBody);
          const missing = await postPayment(world, token, nextPaymentKey(), missingBody);
          if (foreign.status !== 404) {
            out.push(
              `${label} ${what}: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
            );
          }
          if (shapeOf(foreign) !== shapeOf(missing)) {
            out.push(
              `${label} ${what}: se distingue de uno inexistente (${shapeOf(foreign)} vs ${shapeOf(missing)})`,
            );
          }
          scanLeak(`${label} ${what}`, foreign.text);
        }

        // tenantId de B inyectado en el cuerpo (con contrato y caja de B): se ignora o se rechaza, nunca se obedece.
        const injected = await postPayment(world, token, nextPaymentKey(), {
          ...paymentBody(b.contractId, b.cashAccountId, receivedOn),
          tenantId: b.id,
        });
        if (injected.status === 201 || injected.status === 200) {
          out.push(
            `${label} tenantId de B en el cuerpo: respondio ${String(injected.status)}, un cobro de B no puede registrarse desde A`,
          );
        }
        scanLeak(`${label} tenantId de B en el cuerpo`, injected.text);

        // La clave de idempotencia de B usada por A no devuelve el cobro de B: las claves son por tenant.
        if (role === "owner") {
          const stolen = await postPayment(
            world,
            token,
            b.leasePaymentIdempotencyKey,
            paymentBody(a.contractId, a.cashAccountId, receivedOn),
          );
          if (stolen.status !== 201 || paymentIdOf(stolen) === b.leasePaymentId) {
            out.push(
              `${label} clave de idempotencia de B: respondio ${String(stolen.status)}, se esperaba 201 con un cobro nuevo de A`,
            );
          }
          scanLeak(`${label} clave de idempotencia de B`, stolen.text);
        }

        // Control propio: contrato y caja de A registran un cobro, y el reintento identico devuelve el mismo.
        const controlKey = nextPaymentKey();
        const ownBody = paymentBody(a.contractId, a.cashAccountId, receivedOn);
        const own = await postPayment(world, token, controlKey, ownBody);
        if (own.status !== 201) {
          out.push(
            `${label} control propio: respondio ${String(own.status)} ${own.text}, se esperaba 201 (la ruta no funciona o el caso esta mal armado)`,
          );
        }
        scanLeak(`${label} control propio`, own.text);
        const ownId = paymentIdOf(own);
        if (!ownId) {
          out.push(`${label} control propio: la respuesta no trae el id del cobro (control vacuo)`);
        }
        const retry = await postPayment(world, token, controlKey, ownBody);
        if (retry.status !== 200 || paymentIdOf(retry) !== ownId) {
          out.push(
            `${label} reintento identico: respondio ${String(retry.status)}, se esperaba 200 con el mismo cobro`,
          );
        }
      }
    });

    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changedB.length > 0) out.push(`POST /payments: el tenant B CAMBIO: ${changedB.join(", ")}`);
    return out;
  },
};

/**
 * `POST /payments/:id/reverse` (L22; solo owner y admin). Es un caso propio y no un `PanelCase` porque la reversa no puede ser
 * anterior a la fecha del asiento que revierte: el cobro de control de A se registra y se revierte con el reloj en el dia de la
 * base. Por rol: el cobro de B da el MISMO 404 que uno inexistente (ni siquiera con un motivo valido); el control propio da 200 y
 * su repeticion con el mismo motivo tambien (idempotente); otro motivo sobre un cobro ya revertido da 409. B no cambia.
 */
const reversePayment: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29"],
  async run(world, route) {
    const out: string[] = [];
    const b = world.seed.b;
    await enableAgentsCanCollect(world);
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const markersB = [...tenantMarkers(world, "b"), b.leasePaymentId, b.contractId];
    const scanLeak = (label: string, text: string) => {
      const leaked = markersB.filter((m) => text.includes(m));
      if (leaked.length > 0)
        out.push(`${label}: la respuesta contiene datos de B: ${leaked.join(", ")}`);
    };
    const reverse = (token: string, id: string, body: Record<string, unknown>) =>
      request(world.app)
        .post(`${PAYMENTS}/${id}/reverse`)
        .set("Authorization", `Bearer ${token}`)
        .set("x-tenant-id", b.id)
        .send(body);
    const shapeOf = (res: request.Response) =>
      JSON.stringify({
        status: res.status,
        message: (res.body as { message?: unknown }).message,
        code: (res.body as { code?: unknown }).code,
      });
    const reason = { reasonCode: "entered_in_error" };

    await authProbes(
      world,
      "POST /payments/:id/reverse",
      `${PAYMENTS}/${randomUUID()}/reverse`,
      reason,
      out,
      scanLeak,
    );
    // Un rol que la ruta no admite (agente): 403 sin tocar nada, con un cobro propio o ajeno.
    const agent = world.panelToken("a", "agent");
    for (const id of [world.seed.a.leasePaymentId, b.leasePaymentId]) {
      const denied = await reverse(agent, id, reason);
      if (denied.status !== 403) {
        out.push(
          `POST /payments/:id/reverse [agent de A]: respondio ${String(denied.status)}, se esperaba 403`,
        );
      }
    }

    await withPaymentDay(world, async () => {
      for (const role of route.roles as ("owner" | "admin")[]) {
        const token = world.panelToken("a", role);
        const label = `POST /payments/:id/reverse [${role} de A]`;

        const foreign = await reverse(token, b.leasePaymentId, reason);
        const missing = await reverse(token, randomUUID(), reason);
        if (foreign.status !== 404) {
          out.push(
            `${label} cobro de B: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
          );
        }
        if (shapeOf(foreign) !== shapeOf(missing)) {
          out.push(
            `${label} cobro de B: se distingue de uno inexistente (${shapeOf(foreign)} vs ${shapeOf(missing)})`,
          );
        }
        scanLeak(`${label} cobro de B`, foreign.text);

        // Control propio con un cobro fresco de A (cada rol revierte el suyo).
        const ownId = await createOwnPaymentOfA(world);
        const own = await reverse(token, ownId, reason);
        if (own.status !== 200) {
          out.push(
            `${label} control propio: respondio ${String(own.status)} ${own.text}, se esperaba 200 (la ruta no funciona o el caso esta mal armado)`,
          );
        }
        scanLeak(`${label} control propio`, own.text);
        if (!own.text.includes(ownId)) {
          out.push(
            `${label} control propio: la respuesta no trae el cobro revertido (control vacuo)`,
          );
        }
        const again = await reverse(token, ownId, reason);
        if (again.status !== 200) {
          out.push(
            `${label} reversa repetida con el mismo motivo: respondio ${String(again.status)}, se esperaba 200 (idempotente)`,
          );
        }
        const other = await reverse(token, ownId, { reasonCode: "other" });
        if (other.status !== 409) {
          out.push(
            `${label} reversa con otro motivo sobre un cobro ya revertido: respondio ${String(other.status)}, se esperaba 409`,
          );
        }
      }
    });

    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changedB.length > 0) {
      out.push(`POST /payments/:id/reverse: el tenant B CAMBIO: ${changedB.join(", ")}`);
    }
    return out;
  },
};

Object.assign(MANAGEMENT_CASES, {
  [`POST ${PAYMENTS}`]: createPayment,
  // El agente solo lista con `agentsCanCollect`; el marcador es el id del cobro propio sembrado.
  [`GET ${PAYMENTS}`]: {
    kind: "panel",
    params: async (world) => {
      await enableAgentsCanCollect(world);
      return {};
    },
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.leasePaymentId],
  },
  [`GET ${PAYMENTS}/:id`]: {
    kind: "panel",
    params: async (world) => {
      await enableAgentsCanCollect(world);
      return { id: { own: world.seed.a.leasePaymentId, foreign: world.seed.b.leasePaymentId } };
    },
    ownStatus: [200],
  },
  [`POST ${PAYMENTS}/:id/reverse`]: reversePayment,
} satisfies Record<string, RouteCase>);
// --- fin GM4-10a ---
// --- GM4-06 deuda del contrato (bloque aislado). SEC-01 con la ruta REAL `GET /api/v1/management/contracts/:id/debt`.
// El agente la lee solo con `agentsCanCollect` (sin el, 403 sin mirar el recurso): se activa en los dos tenants antes de armar el caso.
Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/contracts/:id/debt": {
    kind: "panel",
    params: async (world) => {
      await enableAgentsCanCollect(world);
      return { id: { own: world.seed.a.contractId, foreign: world.seed.b.contractId } };
    },
    ownStatus: [200],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM4-06 ---
// --- GM4-07 statements (bloque aislado). SEC-01 con las rutas REALES de las cuentas corrientes. La siembra comun deja por tenant un
// contrato con su cuota emitida y un cobro (asientos del libro propios); el nombre del inquilino y del propietario de A se arma al
// leer y es el marcador que la respuesta de control DEBE llevar (y que ninguna respuesta de B puede contener).
Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/ledger/statements/lessee/:contractId": {
    kind: "panel",
    params: (world) => ({
      contractId: { own: world.seed.a.contractId, foreign: world.seed.b.contractId },
    }),
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.lesseePersonName],
  },
  "GET /api/v1/management/ledger/statements/owner/:personId": {
    kind: "panel",
    params: (world) => ({
      personId: { own: world.seed.a.ownerPersonId, foreign: world.seed.b.ownerPersonId },
    }),
    query: { currency: "ARS" },
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.ownerPersonName],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM4-07 ---

// --- GM5-05 cash (parte 2): traspasos y cobertura. SEC-01 / SEC-29 / SEC-40 con las rutas REALES de `/api/v1/management/cash/**`. ---
// La siembra deja por tenant una caja de efectivo de terceros con saldo (`cashAccountId`), un banco de terceros (`bankCashAccountId`) y un
// traspaso entre ambas (`cashTransferId`). Las dos escrituras llevan `Idempotency-Key` (`PanelCase` no admite cabeceras): casos propios.
const CASH_TRANSFERS = "/api/v1/management/cash/transfers";

let transferKeySeq = 0;
const nextTransferKey = (): string =>
  `iso-gm5-05-${String(++transferKeySeq)}-${randomUUID().slice(0, 8)}`;

function transferBodyOf(from: string, to: string, occurredOn: string): Record<string, unknown> {
  return {
    kind: "between_accounts",
    fromCashAccountId: from,
    toCashAccountId: to,
    amount: 100,
    occurredOn,
  };
}

const postTransfer = (
  world: IsolationWorld,
  token: string,
  key: string,
  body: Record<string, unknown>,
) =>
  request(world.app)
    .post(CASH_TRANSFERS)
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", key)
    .send(body);

const transferIdOf = (res: request.Response): string | undefined =>
  (res.body as { data?: { id?: string } }).data?.id;

/** Marcadores de B que ninguna respuesta a un usuario de A puede contener. */
const transferMarkersB = (world: IsolationWorld): string[] => [
  ...tenantMarkers(world, "b"),
  world.seed.b.cashAccountId,
  world.seed.b.bankCashAccountId,
  world.seed.b.cashTransferId,
];

/**
 * `POST /cash/transfers`: por cada rol de A (owner y admin), una caja de B (de origen o de destino) da el MISMO 404 que una inexistente
 * y B no cambia; un `tenantId` de B en el cuerpo se ignora o se rechaza; la clave de idempotencia de B usada por A crea un traspaso
 * nuevo de A; la llamada de control propia da 201 y su reintento identico, 200 con el mismo traspaso. El agente recibe 403.
 */
const createCashTransfer: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29", "SEC-40"],
  async run(world, route) {
    const out: string[] = [];
    const a = world.seed.a;
    const b = world.seed.b;
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const markersB = transferMarkersB(world);
    const scanLeak = (label: string, text: string) => {
      const leaked = markersB.filter((m) => text.includes(m));
      if (leaked.length > 0)
        out.push(`${label}: la respuesta contiene datos de B: ${leaked.join(", ")}`);
    };
    const shapeOf = (res: request.Response) =>
      JSON.stringify({
        status: res.status,
        message: (res.body as { message?: unknown }).message,
        code: (res.body as { code?: unknown }).code,
      });

    await withPaymentDay(world, async (day) => {
      await authProbes(
        world,
        "POST /cash/transfers",
        CASH_TRANSFERS,
        transferBodyOf(a.cashAccountId, a.bankCashAccountId, day),
        out,
        scanLeak,
      );
      const agentDenied = await postTransfer(
        world,
        world.panelToken("a", "agent"),
        nextTransferKey(),
        transferBodyOf(a.cashAccountId, a.bankCashAccountId, day),
      );
      if (agentDenied.status !== 403) {
        out.push(
          `POST /cash/transfers [agent de A]: respondio ${String(agentDenied.status)}, se esperaba 403`,
        );
      }

      for (const role of route.roles as ("owner" | "admin")[]) {
        const token = world.panelToken("a", role);
        const label = `POST /cash/transfers [${role} de A]`;
        const refs: [string, Record<string, unknown>, Record<string, unknown>][] = [
          [
            "destino de B",
            transferBodyOf(a.cashAccountId, b.bankCashAccountId, day),
            transferBodyOf(a.cashAccountId, randomUUID(), day),
          ],
          [
            "origen de B",
            transferBodyOf(b.cashAccountId, a.bankCashAccountId, day),
            transferBodyOf(randomUUID(), a.bankCashAccountId, day),
          ],
        ];
        for (const [what, foreignBody, missingBody] of refs) {
          const foreign = await postTransfer(world, token, nextTransferKey(), foreignBody);
          const missing = await postTransfer(world, token, nextTransferKey(), missingBody);
          if (foreign.status !== 404) {
            out.push(
              `${label} ${what}: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
            );
          }
          if (shapeOf(foreign) !== shapeOf(missing)) {
            out.push(
              `${label} ${what}: se distingue de uno inexistente (${shapeOf(foreign)} vs ${shapeOf(missing)})`,
            );
          }
          scanLeak(`${label} ${what}`, foreign.text);
        }

        const injected = await postTransfer(world, token, nextTransferKey(), {
          ...transferBodyOf(b.cashAccountId, b.bankCashAccountId, day),
          tenantId: b.id,
        });
        if (injected.status === 201 || injected.status === 200) {
          out.push(
            `${label} tenantId de B en el cuerpo: respondio ${String(injected.status)}, un traspaso de B no puede registrarse desde A`,
          );
        }
        scanLeak(`${label} tenantId de B en el cuerpo`, injected.text);

        if (role === "owner") {
          const stolen = await postTransfer(
            world,
            token,
            `seed-transfer-b-${b.id}`,
            transferBodyOf(a.cashAccountId, a.bankCashAccountId, day),
          );
          if (stolen.status !== 201 || transferIdOf(stolen) === b.cashTransferId) {
            out.push(
              `${label} clave de idempotencia de B: respondio ${String(stolen.status)}, se esperaba 201 con un traspaso nuevo de A`,
            );
          }
          scanLeak(`${label} clave de idempotencia de B`, stolen.text);
        }

        const controlKey = nextTransferKey();
        const ownBody = transferBodyOf(a.cashAccountId, a.bankCashAccountId, day);
        const own = await postTransfer(world, token, controlKey, ownBody);
        if (own.status !== 201) {
          out.push(
            `${label} control propio: respondio ${String(own.status)} ${own.text}, se esperaba 201 (la ruta no funciona o el caso esta mal armado)`,
          );
        }
        scanLeak(`${label} control propio`, own.text);
        const ownId = transferIdOf(own);
        if (!ownId) out.push(`${label} control propio: la respuesta no trae el id (control vacuo)`);
        const retry = await postTransfer(world, token, controlKey, ownBody);
        if (retry.status !== 200 || transferIdOf(retry) !== ownId) {
          out.push(
            `${label} reintento identico: respondio ${String(retry.status)}, se esperaba 200 con el mismo traspaso`,
          );
        }
      }
    });

    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changedB.length > 0)
      out.push(`POST /cash/transfers: el tenant B CAMBIO: ${changedB.join(", ")}`);
    return out;
  },
};

/**
 * `POST /cash/transfers/:id/reverse` (solo owner): el admin y el agente reciben 403 sin mirar el recurso; el traspaso de B da el MISMO
 * 404 que uno inexistente; el control propio (un traspaso fresco de A) da 200, su repeticion con el mismo motivo tambien (idempotente)
 * y otro motivo sobre uno ya revertido, 409. B no cambia.
 */
const reverseCashTransfer: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29", "SEC-40"],
  async run(world) {
    const out: string[] = [];
    const a = world.seed.a;
    const b = world.seed.b;
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const markersB = transferMarkersB(world);
    const scanLeak = (label: string, text: string) => {
      const leaked = markersB.filter((m) => text.includes(m));
      if (leaked.length > 0)
        out.push(`${label}: la respuesta contiene datos de B: ${leaked.join(", ")}`);
    };
    const reverse = (token: string, id: string, body: Record<string, unknown>) =>
      request(world.app)
        .post(`${CASH_TRANSFERS}/${id}/reverse`)
        .set("Authorization", `Bearer ${token}`)
        .set("x-tenant-id", b.id)
        .send(body);
    const shapeOf = (res: request.Response) =>
      JSON.stringify({
        status: res.status,
        message: (res.body as { message?: unknown }).message,
        code: (res.body as { code?: unknown }).code,
      });
    const reason = { reasonCode: "entered_in_error" };

    await authProbes(
      world,
      "POST /cash/transfers/:id/reverse",
      `${CASH_TRANSFERS}/${randomUUID()}/reverse`,
      reason,
      out,
      scanLeak,
    );
    for (const role of ["admin", "agent"] as const) {
      for (const id of [a.cashTransferId, b.cashTransferId]) {
        const denied = await reverse(world.panelToken("a", role), id, reason);
        if (denied.status !== 403) {
          out.push(
            `POST /cash/transfers/:id/reverse [${role} de A]: respondio ${String(denied.status)}, se esperaba 403`,
          );
        }
      }
    }

    await withPaymentDay(world, async (day) => {
      const token = world.panelToken("a", "owner");
      const label = "POST /cash/transfers/:id/reverse [owner de A]";
      const foreign = await reverse(token, b.cashTransferId, reason);
      const missing = await reverse(token, randomUUID(), reason);
      if (foreign.status !== 404) {
        out.push(
          `${label} traspaso de B: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
        );
      }
      if (shapeOf(foreign) !== shapeOf(missing)) {
        out.push(
          `${label} traspaso de B: se distingue de uno inexistente (${shapeOf(foreign)} vs ${shapeOf(missing)})`,
        );
      }
      scanLeak(`${label} traspaso de B`, foreign.text);

      const created = await postTransfer(
        world,
        token,
        nextTransferKey(),
        transferBodyOf(a.cashAccountId, a.bankCashAccountId, day),
      );
      const ownId = transferIdOf(created);
      if (created.status !== 201 || !ownId) {
        out.push(
          `${label} no se pudo sembrar un traspaso propio: ${String(created.status)} ${created.text}`,
        );
        return;
      }
      const own = await reverse(token, ownId, reason);
      if (own.status !== 200) {
        out.push(
          `${label} control propio: respondio ${String(own.status)} ${own.text}, se esperaba 200 (la ruta no funciona o el caso esta mal armado)`,
        );
      }
      scanLeak(`${label} control propio`, own.text);
      if (!own.text.includes(ownId)) {
        out.push(
          `${label} control propio: la respuesta no trae el traspaso revertido (control vacuo)`,
        );
      }
      const again = await reverse(token, ownId, reason);
      if (again.status !== 200) {
        out.push(
          `${label} reversa repetida con el mismo motivo: respondio ${String(again.status)}, se esperaba 200`,
        );
      }
      const other = await reverse(token, ownId, { reasonCode: "other" });
      if (other.status !== 409) {
        out.push(
          `${label} otro motivo sobre uno ya revertido: respondio ${String(other.status)}, se esperaba 409`,
        );
      }
    });

    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changedB.length > 0) {
      out.push(`POST /cash/transfers/:id/reverse: el tenant B CAMBIO: ${changedB.join(", ")}`);
    }
    return out;
  },
};

Object.assign(MANAGEMENT_CASES, {
  [`POST ${CASH_TRANSFERS}`]: createCashTransfer,
  // El traspaso sembrado de A es el marcador que la lista DEBE traer; el de B no puede aparecer.
  [`GET ${CASH_TRANSFERS}`]: {
    kind: "panel",
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.cashTransferId],
  },
  [`POST ${CASH_TRANSFERS}/:id/reverse`]: reverseCashTransfer,
  // La cobertura trae las cajas de terceros del tenant: la caja sembrada de A es el marcador.
  "GET /api/v1/management/cash/coverage": {
    kind: "panel",
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.cashAccountId],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM5-05 ---

// --- GM5-06 reports (bloque aislado). SEC-01 / SEC-29 / SEC-32 con las rutas REALES de `/api/v1/management/reports/**`. La siembra
// comun deja por tenant un contrato activo con una cuota emitida y vencida (el nombre del inquilino de A es el marcador que el
// reporte DEBE llevar y que ninguna respuesta de B puede contener). El libro diario devuelve CSV y su rango depende del dia de la
// base (los asientos de la siembra son de `CURRENT_DATE`): por eso es un caso propio y no un `PanelCase` de query fija.
const REPORTS = "/api/v1/management/reports";

Object.assign(MANAGEMENT_CASES, {
  [`GET ${REPORTS}/delinquency`]: {
    kind: "panel",
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.lesseePersonName],
  },
  [`GET ${REPORTS}/active-contracts`]: {
    kind: "panel",
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.lesseePersonName],
  },
} satisfies Record<string, RouteCase>);

const ledgerCsvExport: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29", "SEC-32"],
  async run(world, route) {
    const out: string[] = [];
    const a = world.seed.a;
    const b = world.seed.b;
    const label = `GET ${route.path}`;
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const { rows: days } = await world.migrator.query<{ from: string; to: string }>(
      `SELECT to_char(CURRENT_DATE - 30, 'YYYY-MM-DD') AS "from", to_char(CURRENT_DATE, 'YYYY-MM-DD') AS "to"`,
    );
    const url = `${route.path}?from=${days[0]!.from}&to=${days[0]!.to}`;
    const txIds = async (tenantId: string): Promise<string[]> =>
      (
        await world.migrator.query<{ id: string }>(
          `SELECT "id" FROM "LedgerTransaction" WHERE "tenantId" = $1
              AND "occurredOn" BETWEEN CURRENT_DATE - 30 AND CURRENT_DATE`,
          [tenantId],
        )
      ).rows.map((row) => row.id);
    const idsA = await txIds(a.id);
    const idsB = await txIds(b.id);
    if (idsA.length === 0 || idsB.length === 0) {
      out.push(`${label}: la siembra no dejo asientos en el rango (el control seria vacuo)`);
    }
    const markersB = [...tenantMarkers(world, "b"), ...idsB];
    const scanLeak = (what: string, text: string) => {
      const leaked = markersB.filter((marker) => text.includes(marker));
      if (leaked.length > 0)
        out.push(`${label} ${what}: contiene datos de B: ${leaked.join(", ")}`);
    };

    // Autenticacion: sin token, token invalido, superadmin (audiencia equivocada) y token de A con el tid de B.
    const authCases: [string, Record<string, string>, number][] = [
      ["sin token", {}, 401],
      ["token invalido", { Authorization: "Bearer aaaa.bbbb.cccc" }, 401],
      ["token de superadmin", { Authorization: `Bearer ${world.superadminToken()}` }, 403],
      [
        "token de A con tid de B",
        { Authorization: `Bearer ${world.forgedTenantToken("a", "b")}` },
        401,
      ],
    ];
    for (const [what, headers, expected] of authCases) {
      const res = await request(world.app).get(url).set(headers);
      if (res.status !== expected) {
        out.push(
          `${label} · ${what}: respondio ${String(res.status)}, se esperaba ${String(expected)}`,
        );
      }
      scanLeak(what, res.text);
    }

    // El libro nunca es del agente (O-53), aunque pueda cobrar.
    await enableAgentsCanCollect(world);
    const agent = await request(world.app)
      .get(url)
      .set({ Authorization: `Bearer ${world.panelToken("a", "agent")}` });
    if (agent.status !== 403) {
      out.push(`${label} [agent de A]: respondio ${String(agent.status)}, se esperaba 403`);
    }
    scanLeak("agent de A", agent.text);

    // Owner y admin de A: solo lo propio, aunque el pedido declare el tenant de B por la URL o por cabeceras.
    for (const role of ["owner", "admin"] as const) {
      const res = await request(world.app)
        .get(`${url}&tenantId=${b.id}`)
        .set({
          Authorization: `Bearer ${world.panelToken("a", role)}`,
          "x-tenant-id": b.id,
          "x-sp-tenant-id": b.id,
        });
      const where = `${label} [${role} de A]`;
      if (res.status !== 200) {
        out.push(`${where}: respondio ${String(res.status)}, se esperaba 200`);
        continue;
      }
      if (!String(res.headers["content-type"]).startsWith("text/csv")) {
        out.push(`${where}: no es text/csv (${String(res.headers["content-type"])})`);
      }
      if (!String(res.headers["content-disposition"]).startsWith("attachment;")) {
        out.push(`${where}: no es una descarga (Content-Disposition)`);
      }
      scanLeak(role, res.text);
      for (const id of idsA) {
        if (!res.text.includes(id)) {
          out.push(`${where}: falta el asiento propio ${id}; el control es vacuo`);
        }
      }
    }

    // Un rango de mas de 366 dias es 422 y no devuelve datos.
    const wide = await request(world.app)
      .get(`${route.path}?from=2020-01-01&to=2026-12-31`)
      .set({ Authorization: `Bearer ${world.panelToken("a", "owner")}` });
    if (wide.status !== 422) {
      out.push(
        `${label}: un rango de mas de 366 dias respondio ${String(wide.status)}, se esperaba 422`,
      );
    }
    scanLeak("rango largo", wide.text);

    const changed = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changed.length > 0) {
      out.push(`${label}: el tenant B CAMBIO tras los requests de A: ${changed.join(", ")}`);
    }
    return out;
  },
};

Object.assign(MANAGEMENT_CASES, {
  [`GET ${REPORTS}/ledger.csv`]: ledgerCsvExport,
} satisfies Record<string, RouteCase>);
// --- fin GM5-06 ---

// --- GM5-04 settlements (bloque aislado). SEC-01 con las rutas REALES de `/api/v1/management/settlements` y `/owners/:personId/pending`.
// Las liquidaciones se arman por la API (borrador -> emitida -> pagada) con un propietario NUEVO y una parte de cobro en cero sobre el
// cobro sembrado de cada tenant: una parte en cero se liquida (neto 0) y se cierra sin transferencia, asi que cada estado se alcanza
// sin armar el libro del propietario. El agente no entra a ninguna ruta (el motor prueba el 403 de todo rol no permitido).
const SETTLEMENTS = "/api/v1/management/settlements";
/** Propietario de A que usa el alta (el body de un caso es estatico: el id es fijo). */
const SETTLEMENT_OWNER_A_ID = "5a5a0000-0000-4000-8000-0000000000d1";

type SettlementState = "draft" | "issued" | "paid";

/** Propietario nuevo con una parte de cobro en cero sin liquidar sobre el cobro sembrado del tenant. */
async function seedZeroOwner(
  world: IsolationWorld,
  tenant: TenantKey,
  options: { id?: string; email?: boolean } = {},
): Promise<string> {
  const ownerId = await seedPersonRow(
    world,
    tenant,
    `Propietario Liquidacion ${tenant.toUpperCase()} ${randomUUID().slice(0, 8)}`,
    ["owner"],
    options.id,
  );
  if (options.email) {
    await world.migrator.query(`UPDATE "Person" SET "emailNorm" = $2 WHERE "id" = $1`, [
      ownerId,
      `${ownerId.slice(0, 8)}@example.com`,
    ]);
  }
  const share = await world.migrator.query(
    `SELECT 1 FROM "PaymentOwnerShare" WHERE "paymentId" = $1 AND "ownerPersonId" = $2`,
    [world.seed[tenant].leasePaymentId, ownerId],
  );
  if (!share.rowCount) {
    await world.migrator.query(
      `INSERT INTO "PaymentOwnerShare" ("tenantId","paymentId","ownerPersonId","kind","grossAmount","lateFeeAmount","feeAmount")
       VALUES ($1,$2,$3,'collection',0,0,0)`,
      [world.seed[tenant].id, world.seed[tenant].leasePaymentId, ownerId],
    );
  }
  return ownerId;
}

const settlementKey = (): string => `iso-gm5-04-${randomUUID().slice(0, 12)}`;

/** Dia del reloj de prueba (UTC) y el anterior: el pago de una liquidacion no puede ser futuro ni de mas de 62 dias (salvo el owner). */
const isoDay = (world: IsolationWorld, minusDays = 0): string =>
  new Date(world.clock.now().getTime() - minusDays * 86_400_000).toISOString().slice(0, 10);

/** Una liquidacion nueva del tenant en el estado pedido, armada por la API con el token de su `owner`. */
async function settlementIn(
  world: IsolationWorld,
  tenant: TenantKey,
  state: SettlementState,
  options: { email?: boolean } = {},
): Promise<string> {
  const auth = { Authorization: `Bearer ${world.panelToken(tenant, "owner")}` };
  const ownerPersonId = await seedZeroOwner(world, tenant, options);
  const created = await request(world.app)
    .post(SETTLEMENTS)
    .set(auth)
    .send({ ownerPersonId, currency: "ARS", cutoffDate: "2099-12-31" });
  const id = (created.body as { data?: { id?: string } }).data?.id;
  if (created.status !== 201 || !id) {
    throw new Error(
      `no se pudo armar la liquidacion de ${tenant}: ${String(created.status)} ${created.text}`,
    );
  }
  if (state === "draft") return id;
  const issued = await request(world.app).post(`${SETTLEMENTS}/${id}/issue`).set(auth).send({});
  if (issued.status !== 200) {
    throw new Error(`no se pudo emitir: ${String(issued.status)} ${issued.text}`);
  }
  if (state === "issued") return id;
  const paid = await request(world.app)
    .post(`${SETTLEMENTS}/${id}/pay`)
    .set(auth)
    .set("Idempotency-Key", settlementKey())
    .send({ paidOn: isoDay(world) });
  if (paid.status !== 200) {
    throw new Error(`no se pudo cerrar: ${String(paid.status)} ${paid.text}`);
  }
  return id;
}

/** Ids propios (A) y ajenos (B) de una liquidacion en ese estado. */
const settlementPair =
  (state: SettlementState, options: { email?: boolean } = {}) =>
  async (world: IsolationWorld): Promise<ParamFixtures> => ({
    id: {
      own: await settlementIn(world, "a", state, options),
      foreign: await settlementIn(world, "b", state, options),
    },
  });

/**
 * `POST /settlements/:id/pay` (cabecera `Idempotency-Key`; `PanelCase` no admite cabeceras). Por rol (owner y admin): la liquidacion de
 * B da el MISMO 404 que una inexistente y B no cambia; la propia se cierra (200), su reintento identico tambien (idempotente) y otro
 * cuerpo sobre una pagada da 409; la caja de B usada por A nunca se obedece. El agente recibe 403 y la autenticacion se prueba aparte.
 */
const payCase: CustomCase = {
  kind: "custom",
  covers: ["SEC-01"],
  async run(world, route) {
    const out: string[] = [];
    const foreignId = await settlementIn(world, "b", "issued");
    const beforeB = await snapshotTenant(world.migrator, world.seed.b.id);
    const markersB = [...tenantMarkers(world, "b"), world.seed.b.cashAccountId, foreignId];
    const leak = (label: string, text: string) => {
      const found = markersB.filter((m) => text.includes(m));
      if (found.length > 0) {
        out.push(`${label}: la respuesta contiene datos de B: ${found.join(", ")}`);
      }
    };
    const shapeOf = (res: request.Response) =>
      JSON.stringify({
        status: res.status,
        message: (res.body as { message?: unknown }).message,
        code: (res.body as { code?: unknown }).code,
      });
    const pay = (token: string, id: string, body: Record<string, unknown>) =>
      request(world.app)
        .post(`${SETTLEMENTS}/${id}/pay`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", settlementKey())
        .send(body);
    const body = { paidOn: isoDay(world) };

    const authCases: [string, Record<string, string>, number][] = [
      ["sin token", {}, 401],
      ["token invalido", { Authorization: "Bearer aaaa.bbbb.cccc" }, 401],
      ["token de superadmin", { Authorization: `Bearer ${world.superadminToken()}` }, 403],
      [
        "token de A con tid de B",
        { Authorization: `Bearer ${world.forgedTenantToken("a", "b")}` },
        401,
      ],
    ];
    for (const [what, headers, expected] of authCases) {
      const res = await request(world.app)
        .post(`${SETTLEMENTS}/${foreignId}/pay`)
        .set(headers)
        .set("Idempotency-Key", settlementKey())
        .send(body);
      if (res.status !== expected) {
        out.push(
          `POST pay · ${what}: respondio ${String(res.status)}, se esperaba ${String(expected)}`,
        );
      }
      leak(`POST pay · ${what}`, res.text);
    }
    const denied = await pay(world.panelToken("a", "agent"), foreignId, body);
    if (denied.status !== 403) {
      out.push(`POST pay [agent de A]: respondio ${String(denied.status)}, se esperaba 403`);
    }

    for (const role of route.roles as ("owner" | "admin")[]) {
      const token = world.panelToken("a", role);
      const label = `POST /settlements/:id/pay [${role} de A]`;
      const foreign = await pay(token, foreignId, body);
      const missing = await pay(token, randomUUID(), body);
      if (foreign.status !== 404) {
        out.push(
          `${label} liquidacion de B: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
        );
      }
      if (shapeOf(foreign) !== shapeOf(missing)) {
        out.push(
          `${label} liquidacion de B: se distingue de una inexistente (${shapeOf(foreign)} vs ${shapeOf(missing)})`,
        );
      }
      leak(`${label} liquidacion de B`, foreign.text);

      const own = await settlementIn(world, "a", "issued");
      // Una caja de B en el cuerpo nunca se obedece (con neto 0 ni se mira: 422; nunca 200).
      const foreignCash = await pay(token, own, {
        ...body,
        cashAccountId: world.seed.b.cashAccountId,
      });
      if (foreignCash.status === 200) {
        out.push(`${label} caja de B: respondio 200 (se obedecio una caja ajena)`);
      }
      leak(`${label} caja de B`, foreignCash.text);
      const control = await pay(token, own, body);
      if (control.status !== 200) {
        out.push(
          `${label} control propio: respondio ${String(control.status)} ${control.text}, se esperaba 200 (la ruta no funciona o el caso esta mal armado)`,
        );
      }
      leak(`${label} control propio`, control.text);
      const retry = await pay(token, own, body);
      if (retry.status !== 200) {
        out.push(`${label} reintento identico: respondio ${String(retry.status)}, se esperaba 200`);
      }
      const other = await pay(token, own, { paidOn: isoDay(world, 1) });
      if (other.status !== 409) {
        out.push(
          `${label} otro cuerpo sobre una pagada: respondio ${String(other.status)}, se esperaba 409`,
        );
      }
    }
    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, world.seed.b.id));
    if (changedB.length > 0) {
      out.push(`POST /settlements/:id/pay: el tenant B CAMBIO: ${changedB.join(", ")}`);
    }
    return out;
  },
};

Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/owners/:personId/pending": {
    kind: "panel",
    params: (world) => ({
      personId: { own: world.seed.a.ownerPersonId, foreign: world.seed.b.ownerPersonId },
    }),
    query: { currency: "ARS" },
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.ownerPersonName],
  },
  [`GET ${SETTLEMENTS}`]: {
    kind: "panel",
    // La liquidacion anulada sembrada de A es del propietario sembrado: su nombre es el marcador propio.
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.ownerPersonName],
  },
  [`POST ${SETTLEMENTS}`]: {
    kind: "panel",
    params: async (world) => {
      await seedZeroOwner(world, "a", { id: SETTLEMENT_OWNER_A_ID });
      return {};
    },
    body: { ownerPersonId: SETTLEMENT_OWNER_A_ID, currency: "ARS", cutoffDate: "2099-12-31" },
    // El primer rol crea el borrador (201); el segundo abre el mismo (200).
    ownStatus: [200, 201],
  },
  [`GET ${SETTLEMENTS}/:id`]: {
    kind: "panel",
    params: settlementPair("issued"),
    ownStatus: [200],
  },
  [`PUT ${SETTLEMENTS}/:id/exclusions`]: {
    kind: "panel",
    params: settlementPair("draft"),
    body: { excluded: [] },
    ownStatus: [200],
  },
  [`POST ${SETTLEMENTS}/:id/issue`]: {
    kind: "panel",
    params: settlementPair("draft"),
    // El primer rol la emite (200); el segundo ya la encuentra emitida (409).
    ownStatus: [200, 409],
  },
  [`POST ${SETTLEMENTS}/:id/pay`]: payCase,
  [`POST ${SETTLEMENTS}/:id/void`]: {
    kind: "panel",
    params: settlementPair("issued"),
    ownStatus: [200, 409],
  },
  [`POST ${SETTLEMENTS}/:id/reverse-payment`]: {
    kind: "panel",
    params: settlementPair("paid"),
    body: { reasonCode: "entered_in_error" },
    ownStatus: [200, 409],
  },
  [`POST ${SETTLEMENTS}/:id/resend-email`]: {
    kind: "panel",
    params: settlementPair("issued", { email: true }),
    ownStatus: [202],
  },
  [`GET ${SETTLEMENTS}/:id/pdf`]: {
    kind: "panel",
    params: settlementPair("issued"),
    ownStatus: [200],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM5-04 ---

// --- GM5-03 expenses (bloque aislado). SEC-01 / SEC-29 / SEC-40 (parcial) con las rutas REALES de `/api/v1/management/expenses`. ---
// La siembra deja, por tenant, un gasto REGISTRADO a cargo del propietario (con su proveedor y su parte), el contrato activo con su
// propietario al firmar y una caja de terceros con fondos. `POST /expenses` y `POST /expenses/:id/pay` exigen `Idempotency-Key` y
// `PanelCase` no admite cabeceras: son casos propios. Las fechas dependen del reloj del tenant: se usa el dia de la base de datos.
const EXPENSES = "/api/v1/management/expenses";

let expenseKeySeq = 0;
const nextExpenseKey = (): string =>
  `iso-gm5-03-${String(++expenseKeySeq)}-${randomUUID().slice(0, 8)}`;

const propertyOfContract = async (world: IsolationWorld, contractId: string): Promise<string> =>
  (
    await world.migrator.query<{ propertyId: string }>(
      `SELECT "propertyId" FROM "LeaseContract" WHERE "id" = $1`,
      [contractId],
    )
  ).rows[0]!.propertyId;

/** Cuerpo de un gasto del propietario sobre el contrato, el proveedor y la caja de A (los pesos de la siembra alcanzan para varios). */
async function ownExpenseBody(
  world: IsolationWorld,
  day: string,
  over: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return {
    chargedTo: "owner",
    propertyId: await propertyOfContract(world, world.seed.a.contractId),
    contractId: world.seed.a.contractId,
    supplierId: world.seed.a.supplierPersonId,
    category: "repair",
    description: "Gasto de control de aislamiento",
    amount: 1_000,
    currency: "ARS",
    incurredOn: day,
    ...over,
  };
}

const postExpense = (
  world: IsolationWorld,
  token: string,
  key: string,
  body: Record<string, unknown>,
) =>
  request(world.app)
    .post(EXPENSES)
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", key)
    .send(body);

const expenseIdOf = (res: request.Response): string | undefined =>
  (res.body as { data?: { id?: string } }).data?.id;

/** Gasto propio de A registrado por la API (cada rol recibe uno nuevo para su llamada de control). */
async function createOwnExpenseOfA(world: IsolationWorld, day: string): Promise<string> {
  const res = await postExpense(
    world,
    world.panelToken("a", "owner"),
    nextExpenseKey(),
    await ownExpenseBody(world, day),
  );
  const id = expenseIdOf(res);
  if (res.status !== 201 || !id) {
    throw new Error(`no se pudo sembrar un gasto propio de A: ${String(res.status)} ${res.text}`);
  }
  return id;
}

/**
 * Deja el libro de A como estaba: anula (con el rol owner) los gastos que el caso creo. Un gasto pagado o sin pagar deja a los titulares
 * con saldo negativo en `2.1` (L19-13), y eso cambiaria la respuesta de otros casos del mismo mundo (p. ej. la reversa de un cobro).
 */
async function voidCreatedExpenses(
  world: IsolationWorld,
  ids: readonly string[],
  out: string[],
): Promise<void> {
  for (const id of ids) {
    const res = await request(world.app)
      .post(`${EXPENSES}/${id}/void`)
      .set("Authorization", `Bearer ${world.panelToken("a", "owner")}`)
      .send({ reasonCode: "entered_in_error" });
    if (res.status !== 200) {
      out.push(
        `limpieza: no se pudo anular el gasto de control ${id}: ${String(res.status)} ${res.text}`,
      );
    }
  }
}

const responseShape = (res: request.Response): string =>
  JSON.stringify({
    status: res.status,
    message: (res.body as { message?: unknown }).message,
    code: (res.body as { code?: unknown }).code,
  });

/**
 * `POST /expenses`: por cada rol de A (owner, admin), el proveedor, el inmueble, el contrato o la caja de B dan el MISMO 404 que uno
 * inexistente y B no cambia; el `tenantId` de B en el cuerpo no se obedece; la clave de idempotencia de B usada por A crea un gasto
 * NUEVO de A (las claves son por tenant); la llamada de control propia registra y paga (201, SEC-40: caja de terceros para un gasto de
 * propietario) y su reintento identico da 200 con el mismo gasto. Una caja propia para un gasto de propietario es 422
 * `EXPENSE_CUSTODY_MISMATCH` y no deja nada.
 */
const createExpense: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29", "SEC-40"],
  async run(world, route) {
    const out: string[] = [];
    const a = world.seed.a;
    const b = world.seed.b;
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const bPropertyId = await propertyOfContract(world, b.contractId);
    const markersB = [
      ...tenantMarkers(world, "b"),
      b.contractId,
      b.cashAccountId,
      b.supplierPersonId,
      bPropertyId,
    ];
    const scanLeak = (label: string, text: string) => {
      const leaked = markersB.filter((m) => text.includes(m));
      if (leaked.length > 0)
        out.push(`${label}: la respuesta contiene datos de B: ${leaked.join(", ")}`);
    };
    const created: string[] = [];
    const expensesOfA = async (): Promise<string> =>
      (
        await world.migrator.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM "Expense" WHERE "tenantId" = $1`,
          [a.id],
        )
      ).rows[0]!.n;

    await withPaymentDay(world, async (day) => {
      await authProbes(
        world,
        "POST /expenses",
        EXPENSES,
        await ownExpenseBody(world, day),
        out,
        scanLeak,
      );
      // Una caja propia en A para la prueba de custodia (SEC-40).
      const ownCash = (
        await world.migrator.query<{ id: string }>(
          `INSERT INTO "CashAccount" ("tenantId","name","kind","custody","currency")
           VALUES ($1,$2,'bank','own','ARS') RETURNING "id"`,
          [a.id, `Propia ${randomUUID().slice(0, 8)}`],
        )
      ).rows[0]!.id;

      for (const role of route.roles as ("owner" | "admin")[]) {
        const token = world.panelToken("a", role);
        const label = `POST /expenses [${role} de A]`;

        const refs: [string, Record<string, unknown>, Record<string, unknown>][] = [
          [
            "proveedor de B",
            await ownExpenseBody(world, day, { supplierId: b.supplierPersonId }),
            await ownExpenseBody(world, day, { supplierId: randomUUID() }),
          ],
          [
            "inmueble de B",
            await ownExpenseBody(world, day, { propertyId: bPropertyId, contractId: undefined }),
            await ownExpenseBody(world, day, { propertyId: randomUUID(), contractId: undefined }),
          ],
          [
            "contrato de B",
            await ownExpenseBody(world, day, { contractId: b.contractId }),
            await ownExpenseBody(world, day, { contractId: randomUUID() }),
          ],
          [
            "caja de B (payNow)",
            await ownExpenseBody(world, day, {
              payNow: { cashAccountId: b.cashAccountId, paidOn: day },
            }),
            await ownExpenseBody(world, day, {
              payNow: { cashAccountId: randomUUID(), paidOn: day },
            }),
          ],
        ];
        for (const [what, foreignBody, missingBody] of refs) {
          const foreign = await postExpense(world, token, nextExpenseKey(), foreignBody);
          const missing = await postExpense(world, token, nextExpenseKey(), missingBody);
          if (foreign.status !== 404) {
            out.push(
              `${label} ${what}: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
            );
          }
          if (responseShape(foreign) !== responseShape(missing)) {
            out.push(
              `${label} ${what}: se distingue de uno inexistente (${responseShape(foreign)} vs ${responseShape(missing)})`,
            );
          }
          scanLeak(`${label} ${what}`, foreign.text);
        }

        // `tenantId` de B inyectado en el cuerpo (con referencias de B): se ignora o se rechaza, nunca se obedece.
        const injected = await postExpense(world, token, nextExpenseKey(), {
          ...(await ownExpenseBody(world, day, {
            supplierId: b.supplierPersonId,
            contractId: b.contractId,
            propertyId: bPropertyId,
          })),
          tenantId: b.id,
        });
        if (injected.status === 201 || injected.status === 200) {
          out.push(
            `${label} tenantId de B en el cuerpo: respondio ${String(injected.status)}, un gasto de B no puede registrarse desde A`,
          );
        }
        scanLeak(`${label} tenantId de B en el cuerpo`, injected.text);

        // SEC-40: gasto de propietario con caja propia -> 422 EXPENSE_CUSTODY_MISMATCH y no se crea nada.
        const countBefore = await expensesOfA();
        const custody = await postExpense(
          world,
          token,
          nextExpenseKey(),
          await ownExpenseBody(world, day, { payNow: { cashAccountId: ownCash, paidOn: day } }),
        );
        if (
          custody.status !== 422 ||
          (custody.body as { code?: string }).code !== "EXPENSE_CUSTODY_MISMATCH"
        ) {
          out.push(
            `${label} caja propia para un gasto de propietario: respondio ${String(custody.status)} ${custody.text}, se esperaba 422 EXPENSE_CUSTODY_MISMATCH`,
          );
        }
        if (countBefore !== (await expensesOfA())) {
          out.push(`${label} custodia: el rechazo dejo un gasto creado`);
        }

        // La clave de idempotencia de B usada por A no devuelve el gasto de B: las claves son por tenant.
        if (role === "owner") {
          const stolen = await postExpense(
            world,
            token,
            `seed-expense-b-${b.id}`,
            await ownExpenseBody(world, day),
          );
          if (stolen.status !== 201 || expenseIdOf(stolen) === b.expenseId) {
            out.push(
              `${label} clave de idempotencia de B: respondio ${String(stolen.status)}, se esperaba 201 con un gasto nuevo de A`,
            );
          }
          scanLeak(`${label} clave de idempotencia de B`, stolen.text);
          const stolenId = expenseIdOf(stolen);
          if (stolenId) created.push(stolenId);
        }

        // Control propio (con pago en el acto) y su reintento identico.
        const controlKey = nextExpenseKey();
        const ownBody = await ownExpenseBody(world, day, {
          payNow: { cashAccountId: a.cashAccountId, paidOn: day },
        });
        const own = await postExpense(world, token, controlKey, ownBody);
        if (own.status !== 201) {
          out.push(
            `${label} control propio: respondio ${String(own.status)} ${own.text}, se esperaba 201 (la ruta no funciona o el caso esta mal armado)`,
          );
        }
        scanLeak(`${label} control propio`, own.text);
        const ownId = expenseIdOf(own);
        if (!ownId) out.push(`${label} control propio: la respuesta no trae el id (control vacuo)`);
        else created.push(ownId);
        const retry = await postExpense(world, token, controlKey, ownBody);
        if (retry.status !== 200 || expenseIdOf(retry) !== ownId) {
          out.push(
            `${label} reintento identico: respondio ${String(retry.status)}, se esperaba 200 con el mismo gasto`,
          );
        }
      }
    });

    await withPaymentDay(world, () => voidCreatedExpenses(world, created, out));
    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changedB.length > 0) out.push(`POST /expenses: el tenant B CAMBIO: ${changedB.join(", ")}`);
    return out;
  },
};

/**
 * `POST /expenses/:id/pay`: por cada rol de A, el gasto de B (con una caja propia o ajena) y la caja de B (con un gasto propio) dan el
 * MISMO 404 que uno inexistente; el control propio paga (200) y repetirlo igual tambien (idempotente). B no cambia.
 */
const payExpenseCase: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29", "SEC-40"],
  async run(world, route) {
    const out: string[] = [];
    const a = world.seed.a;
    const b = world.seed.b;
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const markersB = [...tenantMarkers(world, "b"), b.cashAccountId, b.expenseId];
    const scanLeak = (label: string, text: string) => {
      const leaked = markersB.filter((m) => text.includes(m));
      if (leaked.length > 0)
        out.push(`${label}: la respuesta contiene datos de B: ${leaked.join(", ")}`);
    };
    const created: string[] = [];
    const pay = (token: string, id: string, body: Record<string, unknown>) =>
      request(world.app)
        .post(`${EXPENSES}/${id}/pay`)
        .set("Authorization", `Bearer ${token}`)
        .set("x-tenant-id", b.id)
        .set("Idempotency-Key", nextExpenseKey())
        .send(body);

    await withPaymentDay(world, async (day) => {
      await authProbes(
        world,
        "POST /expenses/:id/pay",
        `${EXPENSES}/${randomUUID()}/pay`,
        { cashAccountId: randomUUID(), paidOn: day },
        out,
        scanLeak,
      );
      for (const role of route.roles as ("owner" | "admin")[]) {
        const token = world.panelToken("a", role);
        const label = `POST /expenses/:id/pay [${role} de A]`;
        const own = await createOwnExpenseOfA(world, day);
        created.push(own);

        // [que, id ajeno, caja del pedido ajeno, id del pedido inexistente equivalente, caja del equivalente]
        const attempts: [string, string, string, string, string][] = [
          ["gasto de B", b.expenseId, a.cashAccountId, randomUUID(), a.cashAccountId],
          ["gasto de B con caja de B", b.expenseId, b.cashAccountId, randomUUID(), randomUUID()],
          ["caja de B con un gasto propio", own, b.cashAccountId, own, randomUUID()],
        ];
        for (const [what, foreignId, foreignCash, missingId, missingCash] of attempts) {
          const foreign = await pay(token, foreignId, { cashAccountId: foreignCash, paidOn: day });
          const missing = await pay(token, missingId, { cashAccountId: missingCash, paidOn: day });
          if (foreign.status !== 404) {
            out.push(
              `${label} ${what}: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
            );
          }
          if (responseShape(foreign) !== responseShape(missing)) {
            out.push(
              `${label} ${what}: se distingue de uno inexistente (${responseShape(foreign)} vs ${responseShape(missing)})`,
            );
          }
          scanLeak(`${label} ${what}`, foreign.text);
        }

        const ok = await pay(token, own, { cashAccountId: a.cashAccountId, paidOn: day });
        if (ok.status !== 200) {
          out.push(
            `${label} control propio: respondio ${String(ok.status)} ${ok.text}, se esperaba 200 (la ruta no funciona o el caso esta mal armado)`,
          );
        }
        scanLeak(`${label} control propio`, ok.text);
        if (!ok.text.includes(own)) {
          out.push(`${label} control propio: la respuesta no trae el gasto pagado (control vacuo)`);
        }
        const again = await pay(token, own, { cashAccountId: a.cashAccountId, paidOn: day });
        if (again.status !== 200) {
          out.push(
            `${label} pago repetido: respondio ${String(again.status)}, se esperaba 200 (idempotente)`,
          );
        }
      }
    });

    await withPaymentDay(world, () => voidCreatedExpenses(world, created, out));
    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changedB.length > 0) {
      out.push(`POST /expenses/:id/pay: el tenant B CAMBIO: ${changedB.join(", ")}`);
    }
    return out;
  },
};

/**
 * `POST /expenses/:id/void`: por cada rol de A, el gasto de B da el MISMO 404 que uno inexistente (ni siquiera con un motivo valido);
 * el control propio anula (200), repetirlo con el mismo motivo tambien y con otro motivo es 409. B no cambia.
 */
const voidExpenseCase: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-29"],
  async run(world, route) {
    const out: string[] = [];
    const b = world.seed.b;
    const beforeB = await snapshotTenant(world.migrator, b.id);
    const markersB = [...tenantMarkers(world, "b"), b.expenseId];
    const scanLeak = (label: string, text: string) => {
      const leaked = markersB.filter((m) => text.includes(m));
      if (leaked.length > 0)
        out.push(`${label}: la respuesta contiene datos de B: ${leaked.join(", ")}`);
    };
    const voidIt = (token: string, id: string, body: Record<string, unknown>) =>
      request(world.app)
        .post(`${EXPENSES}/${id}/void`)
        .set("Authorization", `Bearer ${token}`)
        .set("x-tenant-id", b.id)
        .send(body);
    const reason = { reasonCode: "entered_in_error" };

    await authProbes(
      world,
      "POST /expenses/:id/void",
      `${EXPENSES}/${randomUUID()}/void`,
      reason,
      out,
      scanLeak,
    );
    await withPaymentDay(world, async (day) => {
      for (const role of route.roles as ("owner" | "admin")[]) {
        const token = world.panelToken("a", role);
        const label = `POST /expenses/:id/void [${role} de A]`;
        const foreign = await voidIt(token, b.expenseId, reason);
        const missing = await voidIt(token, randomUUID(), reason);
        if (foreign.status !== 404) {
          out.push(
            `${label} gasto de B: respondio ${String(foreign.status)}, se esperaba 404 (nunca 403)`,
          );
        }
        if (responseShape(foreign) !== responseShape(missing)) {
          out.push(
            `${label} gasto de B: se distingue de uno inexistente (${responseShape(foreign)} vs ${responseShape(missing)})`,
          );
        }
        scanLeak(`${label} gasto de B`, foreign.text);

        const own = await createOwnExpenseOfA(world, day);
        const ok = await voidIt(token, own, reason);
        if (ok.status !== 200) {
          out.push(
            `${label} control propio: respondio ${String(ok.status)} ${ok.text}, se esperaba 200 (la ruta no funciona o el caso esta mal armado)`,
          );
        }
        scanLeak(`${label} control propio`, ok.text);
        if (!ok.text.includes(own)) {
          out.push(
            `${label} control propio: la respuesta no trae el gasto anulado (control vacuo)`,
          );
        }
        const again = await voidIt(token, own, reason);
        if (again.status !== 200) {
          out.push(
            `${label} anulacion repetida con el mismo motivo: respondio ${String(again.status)}, se esperaba 200 (idempotente)`,
          );
        }
        const other = await voidIt(token, own, { reasonCode: "other" });
        if (other.status !== 409) {
          out.push(
            `${label} anulacion con otro motivo sobre un gasto ya anulado: respondio ${String(other.status)}, se esperaba 409`,
          );
        }
      }
    });

    const changedB = diffSnapshots(beforeB, await snapshotTenant(world.migrator, b.id));
    if (changedB.length > 0) {
      out.push(`POST /expenses/:id/void: el tenant B CAMBIO: ${changedB.join(", ")}`);
    }
    return out;
  },
};

Object.assign(MANAGEMENT_CASES, {
  [`POST ${EXPENSES}`]: createExpense,
  [`GET ${EXPENSES}`]: {
    kind: "panel",
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.expenseDescription],
  },
  [`GET ${EXPENSES}/:id`]: {
    kind: "panel",
    params: (world) => ({
      id: { own: world.seed.a.expenseId, foreign: world.seed.b.expenseId },
    }),
    ownStatus: [200],
    expectOwnMarkers: (world) => [world.seed.a.expenseDescription],
  },
  [`POST ${EXPENSES}/:id/pay`]: payExpenseCase,
  [`POST ${EXPENSES}/:id/void`]: voidExpenseCase,
} satisfies Record<string, RouteCase>);
// --- fin GM5-03 ---

// --- GM6-06 --- overview (G1): resumen del panel; sin recurso por ID. La suite verifica que la respuesta de A no lleva datos de B.
Object.assign(MANAGEMENT_CASES, {
  "GET /api/v1/management/overview": { kind: "panel", ownStatus: [200] },
} satisfies Record<string, RouteCase>);
// --- fin GM6-06 ---
// --- GM6-03 management-imports (bloque aislado). SEC-01 / SEC-31 con las rutas REALES de `/api/v1/management/imports`. ---
const IMPORTS = "/api/v1/management/imports";

/** Importacion `validated` NUEVA de A, con una fila con datos (para el caso que la cancela: el sembrado comun se conserva). */
async function seedValidatedImport(world: IsolationWorld): Promise<string> {
  const tenantId = world.seed.a.id;
  const sha = randomUUID().replaceAll("-", "").repeat(2);
  const job = (
    await world.migrator.query<{ id: string }>(
      `INSERT INTO "ImportJob" ("tenantId","fileFormat","sizeBytes","fileSha256","rowsTotal","rowsError","summary","expiresAt","createdBy")
       VALUES ($1,'csv',512,$2,1,0,$3::jsonb, now() + interval '7 days', $4) RETURNING "id"`,
      [tenantId, sha, JSON.stringify(emptyImportSummary()), world.seed.a.ownerId],
    )
  ).rows[0]!.id;
  await world.migrator.query(
    `INSERT INTO "ImportRow" ("tenantId","jobId","sheet","rowNo","status","data") VALUES ($1,$2,'people',1,'valid',$3::jsonb)`,
    [tenantId, job, JSON.stringify({ name: "Persona de importacion de aislamiento" })],
  );
  return job;
}

const importOwnAndForeign = (world: IsolationWorld): ParamFixtures => ({
  id: { own: world.seed.a.importJobId, foreign: world.seed.b.importJobId },
});

/**
 * La subida lleva un archivo (no hay un `:id` que el motor pueda reemplazar): caso propio. Un archivo de A que se refiere a una persona
 * que solo existe en B no la resuelve; un `tenantId` o un `x-tenant-id` de B no cambian a quien pertenece la importacion; B no cambia;
 * y nada de B aparece en la respuesta (SEC-01). Un `.xlsx` con formulas se rechaza sin guardar nada (SEC-31).
 */
const importUpload: CustomCase = {
  kind: "custom",
  covers: ["SEC-01", "SEC-31"],
  async run(world, route) {
    const out: string[] = [];
    const key = `${route.method.toUpperCase()} ${route.path}`;
    const token = world.panelToken("a", "owner");
    const b = world.seed.b;
    await world.migrator.query(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ('departamento','Departamento') ON CONFLICT DO NOTHING`,
    );
    const foreignDocument = "31999888";
    await world.migrator.query(
      `INSERT INTO "Person" ("tenantId","kind","name","documentType","documentNumber","roles") VALUES ($1,'natural','Persona Exclusiva de B','dni',$2,'{owner}')
       ON CONFLICT DO NOTHING`,
      [b.id, foreignDocument],
    );
    // La siembra de arriba es de la prueba: la foto de B se toma DESPUES, asi solo se mide lo que hace la ruta.
    const before = await snapshotTenant(world.migrator, b.id);
    const send = () =>
      request(world.app)
        .post(route.path)
        .set("Authorization", `Bearer ${token}`)
        .set("x-tenant-id", b.id);
    const rows = exampleRows();
    const jobsOf = async (tenantId: string) =>
      Number(
        (
          await world.migrator.query(
            `SELECT count(*)::int AS n FROM "ImportJob" WHERE "tenantId" = $1`,
            [tenantId],
          )
        ).rows[0].n,
      );
    const jobsA = await jobsOf(world.seed.a.id);

    // Control propio: una importacion valida de A se crea en A.
    const own = await send().attach("file", buildCsv(rows), "a.csv");
    if (own.status !== 201)
      out.push(`${key}: el control propio respondio ${own.status}, se esperaba 201`);
    if ((await jobsOf(world.seed.a.id)) !== jobsA + 1)
      out.push(`${key}: la importacion no quedo en A`);
    if ((await jobsOf(b.id)) !== 1) out.push(`${key}: B cambio de cantidad de importaciones`);

    // El propietario del inmueble existe solo en B: en A no se resuelve.
    const foreign = await send().attach(
      "file",
      buildCsv({
        properties: [{ ...rows.properties[0]!, owner1DocumentNumber: foreignDocument }],
      }),
      "b.csv",
    );
    if (foreign.status !== 201)
      out.push(`${key}: el archivo con una persona de B respondio ${foreign.status}`);
    if (!foreign.text.includes("REFERENCE_NOT_FOUND")) {
      out.push(`${key}: la persona de B se resolvio desde A (se esperaba REFERENCE_NOT_FOUND)`);
    }
    for (const marker of [
      ...tenantMarkers(world, "b"),
      "Persona Exclusiva de B",
      foreignDocument,
    ]) {
      if (own.text.includes(marker) || foreign.text.includes(marker)) {
        out.push(`${key}: la respuesta contiene datos de B: ${marker}`);
      }
    }
    // Un `tenantId` del cliente no se acepta.
    const forged = await send().field("tenantId", b.id).attach("file", buildCsv(rows), "c.csv");
    if (forged.status !== 422)
      out.push(`${key}: un tenantId del cliente respondio ${forged.status}, se esperaba 422`);
    // SEC-31: un xlsx con formulas se rechaza sin guardar nada.
    const count = await jobsOf(world.seed.a.id);
    const formula = await send().attach(
      "file",
      buildXlsx([
        {
          name: "depositos",
          rows: [
            ["contrato", "monto"],
            ["X", { formula: "1+1" }],
          ],
        },
      ]),
      "f.xlsx",
    );
    if (formula.status !== 422)
      out.push(`${key}: un xlsx con formulas respondio ${formula.status}, se esperaba 422`);
    if ((await jobsOf(world.seed.a.id)) !== count)
      out.push(`${key}: un xlsx con formulas dejo una importacion`);

    const changed = diffSnapshots(before, await snapshotTenant(world.migrator, b.id));
    if (changed.length > 0) out.push(`${key}: el tenant B CAMBIO: ${changed.join(", ")}`);
    return out;
  },
};

Object.assign(MANAGEMENT_CASES, {
  [`GET ${IMPORTS}/template`]: { kind: "panel", ownStatus: [200] },
  [`POST ${IMPORTS}`]: importUpload,
  [`GET ${IMPORTS}/:id`]: { kind: "panel", params: importOwnAndForeign, ownStatus: [200] },
  [`GET ${IMPORTS}/:id/rows`]: { kind: "panel", params: importOwnAndForeign, ownStatus: [200] },
  // Cancelar: la llamada de control corre una vez por rol; la segunda encuentra la importacion ya cancelada (409).
  [`POST ${IMPORTS}/:id/cancel`]: {
    kind: "panel",
    params: async (world) => ({
      id: { own: await seedValidatedImport(world), foreign: world.seed.b.importJobId },
    }),
    ownStatus: [200, 409],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM6-03 ---

// --- GM6-04 management-imports: confirmar (bloque aislado). SEC-01 con la ruta REAL `POST /imports/:id/confirm`. ---
Object.assign(MANAGEMENT_CASES, {
  // Confirmar: la llamada de control corre una vez por rol; la segunda encuentra la importacion ya confirmada (409). La de B es 404.
  [`POST ${IMPORTS}/:id/confirm`]: {
    kind: "panel",
    params: async (world) => ({
      id: { own: await seedValidatedImport(world), foreign: world.seed.b.importJobId },
    }),
    ownStatus: [200, 409],
  },
} satisfies Record<string, RouteCase>);
// --- fin GM6-04 ---
