import { randomUUID } from "node:crypto";
import type { Client } from "pg";

/**
 * Filas de gestion que otras pruebas necesitan como referencia (D47, migracion 064). Desde la 064 `LedgerAccount.personId` y
 * `contractId` llevan FK compuesta `(…, tenantId)`: una cuenta contable de persona o de contrato necesita una `Person` o un
 * `LeaseContract` real del mismo tenant. Se siembran con el cliente `migrator` (dueño con BYPASSRLS): es solo siembra, las
 * aserciones se hacen siempre con el rol `app`.
 */

/**
 * Persona del tenant con esos roles (`owner` por defecto). Devuelve su id: el que se pasa en `id` (las pruebas de propiedades lo
 * generan desde su semilla para que la corrida sea reproducible) o uno nuevo.
 */
export async function seedPerson(
  migrator: Client,
  tenantId: string,
  roles: readonly string[] = ["owner"],
  id: string = randomUUID(),
): Promise<string> {
  const { rows } = await migrator.query<{ id: string }>(
    `INSERT INTO "Person" ("id","tenantId","kind","name","roles") VALUES ($1,$2,'natural',$3,$4::text[]) RETURNING "id"`,
    [id, tenantId, `Persona de prueba ${randomUUID().slice(0, 8)}`, [...roles]],
  );
  return rows[0]!.id;
}

/**
 * Contrato en borrador del tenant, con su propio inmueble e inquilino. Alcanza para ser el `contractId` de una cuenta `1.4` o `2.3`.
 * Devuelve su id.
 */
export async function seedDraftContract(
  migrator: Client,
  tenantId: string,
  id: string = randomUUID(),
): Promise<string> {
  const type = (
    await migrator.query<{ id: string }>(
      `INSERT INTO "PropertyType" ("slug","name") VALUES ($1,'Casa') RETURNING "id"`,
      [`casa-${randomUUID().slice(0, 8)}`],
    )
  ).rows[0]!.id;
  const property = (
    await migrator.query<{ id: string }>(
      `INSERT INTO "Property" ("tenantId","propertyTypeId","address") VALUES ($1,$2,'Calle falsa 123') RETURNING "id"`,
      [tenantId, type],
    )
  ).rows[0]!.id;
  const lessee = await seedPerson(migrator, tenantId, ["lessee"]);
  const number =
    1 +
    Number(
      (
        await migrator.query<{ n: string }>(
          `SELECT COALESCE(max("number"), 0) AS n FROM "LeaseContract" WHERE "tenantId" = $1`,
          [tenantId],
        )
      ).rows[0]!.n,
    );
  const { rows } = await migrator.query<{ id: string }>(
    `INSERT INTO "LeaseContract"
       ("id","tenantId","number","propertyId","lesseeId","regime","startDate","endDate","currency","baseRentAmount","currentRentAmount",
        "indexType","adjustEveryMonths","dueDay","lateFeeDailyBp","lateFeeDestination","adminFeeBp","adminFeeBase")
     VALUES ($1,$2,$3,$4,$5,'law27551','2026-01-01','2027-01-01','ARS',100000,100000,'icl',12,10,0,'owner',0,'rent') RETURNING "id"`,
    [id, tenantId, number, property, lessee],
  );
  return rows[0]!.id;
}
