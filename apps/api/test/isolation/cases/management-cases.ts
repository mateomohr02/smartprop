import { randomUUID } from "node:crypto";
import type { IsolationWorld, TenantKey } from "../../../test-utils/isolation-world.js";
import type { ParamFixtures, RouteCase } from "../engine/cases.js";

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
};
