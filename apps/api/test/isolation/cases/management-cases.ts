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
