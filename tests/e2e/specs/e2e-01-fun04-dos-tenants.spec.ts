import { randomUUID } from "node:crypto";
import { expect, test } from "../fixtures";
import { dataOf, publicCall } from "../support/site-api";
import { siteUrlOf } from "../support/site";

/**
 * FUN-04 · el MISMO email consulta en A y en B: dos contactos, dos leads y dos consentimientos independientes (cada uno en
 * su tenant); lo de uno no se ve en el otro. Escribe a proposito en B (CRM), asi que corre en el proyecto `completo`
 * (ultimo y solo): varias pruebas de B (E2E-04, E2E-08) comparan huellas de B y no pueden convivir con esta escritura.
 */
const CHALLENGE_ANSWER = "fake-turnstile-valid";

test("FUN-04 · mismo email en A y en B: dos contactos, dos leads y dos consentimientos independientes", async ({
  request,
  db,
  world,
  clientIp,
}) => {
  const email = `dos-tenants-${randomUUID().slice(0, 8)}@example.com`;
  const versionOf = async (key: "A" | "B"): Promise<number> =>
    dataOf<{ legal: { privacy: { version: number } } }>(
      await publicCall(request, world, { path: "/site", signWith: key, declare: key }),
    ).legal.privacy.version;
  const send = async (key: "A" | "B", name: string) =>
    request.post(`${siteUrlOf(key)}/api/leads`, {
      headers: { "x-real-ip": clientIp },
      data: {
        name,
        email,
        locale: "es",
        consent: true,
        consentTextVersion: await versionOf(key),
        website: "",
        turnstileToken: CHALLENGE_ANSWER,
      },
    });
  expect((await send("B", "Nombre en B")).status()).toBe(200);
  expect((await send("A", "Nombre en A")).status()).toBe(200);

  const contacts = (tenantId: string) =>
    db.rows<{ id: string; name: string }>(
      `SELECT "id","name" FROM "Contact" WHERE "tenantId" = $1 AND "emailNorm" = $2`,
      [tenantId, email],
    );
  const inA = await contacts(world.tenants.A.id);
  const inB = await contacts(world.tenants.B.id);
  expect([inA.length, inB.length]).toEqual([1, 1]);
  expect(inA[0]!.id).not.toBe(inB[0]!.id);
  expect([inA[0]!.name, inB[0]!.name]).toEqual(["Nombre en A", "Nombre en B"]);
  for (const tenantId of [world.tenants.A.id, world.tenants.B.id]) {
    expect(
      await db.count(
        `SELECT 1 FROM "Lead" l JOIN "Contact" c ON c."id" = l."contactId" AND c."tenantId" = l."tenantId"
          WHERE l."tenantId" = $1 AND c."emailNorm" = $2`,
        [tenantId, email],
      ),
    ).toBe(1);
    expect(
      await db.count(
        `SELECT 1 FROM "Consent" WHERE "tenantId" = $1 AND "contactId" IN
           (SELECT "id" FROM "Contact" WHERE "tenantId" = $1 AND "emailNorm" = $2)`,
        [tenantId, email],
      ),
    ).toBe(1);
  }
});
