import { randomUUID } from "node:crypto";
import { cbuCheckDigits } from "@smartprop/shared";
import request from "supertest";
import type { Express } from "express";
import type { Client } from "pg";
import {
  diffSnapshots,
  snapshotTenant,
  type IsolationWorld,
  type TenantKey,
} from "./isolation-world.js";
import { expect } from "vitest";
import { seedDraftContract, seedPerson } from "./management-fixtures.js";

/**
 * Ayudas comunes de las suites de aislamiento de gestion (GM2-09): `management-people-leases.iso` y `management-documents.iso`.
 * Solo usan el cliente `migrator` para sembrar y para leer el estado; toda aserción de aislamiento corre con el rol `app`.
 */

export const MGMT = "/api/v1/management";

export const otherTenant = (key: TenantKey): TenantKey => (key === "a" ? "b" : "a");

/** SQLSTATE del error de una operacion (`undefined` si no fallo). */
export async function sqlCode(operation: Promise<unknown>): Promise<string | undefined> {
  try {
    await operation;
  } catch (error) {
    return (error as { code?: string }).code ?? "SIN_CODIGO";
  }
  return undefined;
}

export const bearer = (token: string): Record<string, string> => ({
  Authorization: `Bearer ${token}`,
});

/** Una peticion con el metodo dado (`get`, `post`, ...), cabeceras y cuerpo JSON opcional. */
export function send(
  app: Express,
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
): request.Test {
  const agent = request(app) as unknown as Record<string, (path: string) => request.Test>;
  const call = agent[method.toLowerCase()];
  if (!call) throw new Error(`metodo no soportado: ${method}`);
  let req = call.call(agent, url).set(headers);
  if (body !== undefined) req = req.send(body as object);
  return req;
}

/** CBU valido (22 digitos con sus digitos verificadores) a partir de la cuenta. */
export function validCbu(account: string): string {
  const data20 = `0170099${account.padStart(13, "0")}`;
  const { branch, account: accountDigit } = cbuCheckDigits(data20);
  return `${data20.slice(0, 7)}${branch}${data20.slice(7)}${accountDigit}`;
}

export async function bothSnapshots(world: IsolationWorld) {
  return {
    a: await snapshotTenant(world.migrator, world.seed.a.id),
    b: await snapshotTenant(world.migrator, world.seed.b.id),
  };
}

export async function expectUnchanged(
  world: IsolationWorld,
  before: Awaited<ReturnType<typeof bothSnapshots>>,
  label: string,
  options: { only?: TenantKey } = {},
) {
  const after = await bothSnapshots(world);
  if (options.only !== "b")
    expect(diffSnapshots(before.a, after.a), `${label}: A cambio`).toEqual([]);
  if (options.only !== "a")
    expect(diffSnapshots(before.b, after.b), `${label}: B cambio`).toEqual([]);
}

export interface DraftFamily {
  contractId: string;
  lesseeId: string;
  ownerPersonId: string;
  contractOwnerId: string;
  guarantorPersonId: string;
  contractGuarantorId: string;
  lineTemplateId: string;
}

/**
 * Un contrato en BORRADOR del tenant con un propietario al firmar (100 %), un garante y un cargo programado. Un borrador admite
 * todos los cambios y borrados: sirve de control propio para UPDATE, DELETE y referencias cruzadas. Se siembra con `migrator`
 * en una sola transaccion (la suma de porcentajes se valida al COMMIT).
 */
export async function seedDraftFamily(migrator: Client, tenantId: string): Promise<DraftFamily> {
  const contractId = await seedDraftContract(migrator, tenantId);
  const lesseeId = (
    await migrator.query<{ lesseeId: string }>(
      `SELECT "lesseeId" FROM "LeaseContract" WHERE "id" = $1`,
      [contractId],
    )
  ).rows[0]!.lesseeId;
  const ownerPersonId = await seedPerson(migrator, tenantId, ["owner"]);
  const guarantorPersonId = await seedPerson(migrator, tenantId, ["guarantor"]);
  await migrator.query("BEGIN");
  try {
    const contractOwnerId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LeaseContractOwner" ("tenantId","contractId","personId","shareBp") VALUES ($1,$2,$3,10000) RETURNING "id"`,
        [tenantId, contractId, ownerPersonId],
      )
    ).rows[0]!.id;
    const contractGuarantorId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "LeaseContractGuarantor" ("tenantId","contractId","personId") VALUES ($1,$2,$3) RETURNING "id"`,
        [tenantId, contractId, guarantorPersonId],
      )
    ).rows[0]!.id;
    const lineTemplateId = (
      await migrator.query<{ id: string }>(
        `INSERT INTO "ContractLineTemplate" ("tenantId","contractId","kind","description","amount","fromPeriod")
         VALUES ($1,$2,'expenses',$3,null,'2026-01-01') RETURNING "id"`,
        [tenantId, contractId, `Cargo borrador ${randomUUID().slice(0, 8)}`],
      )
    ).rows[0]!.id;
    // `seedDraftContract` toma el numero como maximo + 1, sin pasar por la numeracion de la API: se la deja al dia para que el
    // alta por la API no choque con el contrato sembrado.
    await migrator.query(
      `INSERT INTO "ManagementSequence" ("tenantId","name","lastValue")
       SELECT $1, 'contract', max("number") FROM "LeaseContract" WHERE "tenantId" = $1
       ON CONFLICT ("tenantId","name") DO UPDATE SET "lastValue" = GREATEST("ManagementSequence"."lastValue", EXCLUDED."lastValue")`,
      [tenantId],
    );
    await migrator.query("COMMIT");
    return {
      contractId,
      lesseeId,
      ownerPersonId,
      contractOwnerId,
      guarantorPersonId,
      contractGuarantorId,
      lineTemplateId,
    };
  } catch (error) {
    await migrator.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}
