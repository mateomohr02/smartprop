import { LocationSearchResultDtoSchema, PropertyDtoSchema } from "@smartprop/shared";
import { exclusiveWorker, expect, test } from "../fixtures";
import { envelope, type Api } from "../support/api";
import {
  adminAction,
  adminLogin,
  catalogFingerprint,
  findLocality,
  loginAs,
  neighborhoodRow,
  propose,
  search,
} from "../support/catalog";
import {
  createPublishable,
  inventoryFingerprint,
  publish,
  revalidateJobs,
  setLicense,
} from "../support/inventory";
import { openHydrated, submitLogin } from "../support/ui";

/**
 * E2E-08 completo · L13 · "la publicacion queda en el barrio correcto tras la fusion" (UC-05, UC-15), con
 * Postgres real, RLS, A y B, el panel real y el worker controlable (cron `catalog-reassign` con el reloj de
 * prueba: `worker.runCatalogReassign`, sin esperas).
 *
 * Flujo: A y B proponen el MISMO barrio nuevo (cada uno el suyo, pendiente, invisible para el otro) y publican un
 * inmueble en el; el superadmin aprueba otro barrio y fusiona el de A hacia el. La fusion NO toca tablas de tenant
 * (D20): deja el origen como alias. El cron `catalog-reassign` mueve `Property.neighborhoodId` del inmueble de A
 * al destino bajo RLS, encola la revalidacion del sitio y es idempotente; el inmueble de B, que usa SU barrio
 * pendiente (otra fila, mismo nombre), no se mueve. La busqueda por el nombre viejo sigue funcionando y el panel
 * muestra el barrio nuevo en P3.
 *
 * Escribe en B: proyecto `catalogo`. Serial y con el worker en exclusiva (ver `e2e-02-l08-revalidacion`).
 */
test.describe.configure({ mode: "serial" });

const UNIQUE = Date.now().toString(36);

exclusiveWorker();

async function neighborhoodOf(api: Api, token: string, propertyId: string) {
  const result = await api.get(`/api/v1/properties/${propertyId}`, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return PropertyDtoSchema.parse(envelope(result).data).neighborhood;
}

test("E2E-08 · L13 · la publicación de A queda en el barrio correcto tras la fusión (cron catalog-reassign), la de B no se mueve, la búsqueda por el nombre viejo sigue funcionando y el panel lo muestra", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  await setLicense(db, A.id);
  await setLicense(db, B.id);
  const agentA = await loginAs(api, world, A.agent!);
  const ownerA = await loginAs(api, world, A.owner);
  const ownerB = await loginAs(api, world, B.owner);
  const admin = await adminLogin(api, world, "barrio");
  const crespo = await findLocality(api, agentA, "Crespo", "Entre Ríos");

  const oldName = `Barrio Viejo ${UNIQUE}`;
  const newName = `Barrio Nuevo ${UNIQUE}`;

  // 1. El agente de A crea un barrio nuevo y lo usa AL INSTANTE; B crea otro con el MISMO nombre (el suyo).
  const created = await propose(api, agentA, crespo.id, oldName);
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const oldA = (envelope(created).data as { neighborhood: { id: string } }).neighborhood.id;
  const target = await propose(api, agentA, crespo.id, newName);
  expect(target.status).toBe(201);
  const targetId = (envelope(target).data as { neighborhood: { id: string } }).neighborhood.id;
  const createdB = await propose(api, ownerB, crespo.id, oldName);
  expect(createdB.status, JSON.stringify(createdB.body)).toBe(201);
  const oldB = (envelope(createdB).data as { neighborhood: { id: string } }).neighborhood.id;
  expect(new Set([oldA, oldB, targetId]).size).toBe(3);

  const draftA = await createPublishable(api, ownerA, {
    title: `Casa en barrio fusionado ${UNIQUE} de A`,
    localityId: crespo.id,
    neighborhoodId: oldA,
  });
  await publish(api, ownerA, draftA.listingId);
  const draftB = await createPublishable(api, ownerB, {
    title: `Casa en barrio fusionado ${UNIQUE} de B`,
    localityId: crespo.id,
    neighborhoodId: oldB,
  });
  await publish(api, ownerB, draftB.listingId);
  expect((await neighborhoodOf(api, ownerA, draftA.propertyId))?.id).toBe(oldA);
  expect((await neighborhoodOf(api, ownerB, draftB.propertyId))?.id).toBe(oldB);

  // Pendientes invisibles entre tenants: A no ve el de B ni B el de A.
  const hitsA = await search(api, ownerA, oldName, { kind: "neighborhood", limit: "50" });
  expect(hitsA.map((hit) => hit.id)).toContain(oldA);
  expect(hitsA.map((hit) => hit.id)).not.toContain(oldB);
  const hitsB = await search(api, ownerB, oldName, { kind: "neighborhood", limit: "50" });
  expect(hitsB.map((hit) => hit.id)).toContain(oldB);
  expect(hitsB.map((hit) => hit.id)).not.toContain(oldA);

  const bBefore = await inventoryFingerprint(db, B.id, [draftB.propertyId]);
  const bCatalogBefore = await catalogFingerprint(db, B.id);
  const bNeighborhoodBefore = await neighborhoodRow(db, oldB);

  // 2. El superadmin aprueba el destino y fusiona el barrio de A hacia el.
  expect((await api.post(adminAction(targetId, "approve"), { token: admin })).status).toBe(200);
  const merge = await api.post(adminAction(oldA, "merge"), { token: admin, data: { targetId } });
  expect(merge.status, JSON.stringify(merge.body)).toBe(200);
  expect(await neighborhoodRow(db, oldA)).toMatchObject({
    reviewStatus: "approved",
    aliasOfId: targetId,
    createdByTenantId: null,
  });
  // La fusion no toca tablas de tenant (D20): hasta que corre el cron, el inmueble sigue apuntando al alias.
  expect(
    (
      await db.one<{ neighborhoodId: string }>(
        `SELECT "neighborhoodId" FROM "Property" WHERE "id" = $1`,
        [draftA.propertyId],
      )
    ).neighborhoodId,
  ).toBe(oldA);
  const jobsBefore = (await revalidateJobs(db, draftA.propertyId)).length;

  // 3. Pasada del cron `catalog-reassign` (reloj de prueba, sin esperar): SOLO el inmueble de A pasa al destino.
  const summary = await worker.runCatalogReassign({ tenantIds: [A.id, B.id] });
  expect(summary.tenantErrors).toBe(0);
  expect(summary.reassigned["Property"]).toBe(1);
  expect(
    await db.one<{ neighborhoodId: string; tenantId: string }>(
      `SELECT "neighborhoodId","tenantId" FROM "Property" WHERE "id" = $1`,
      [draftA.propertyId],
    ),
  ).toEqual({ neighborhoodId: targetId, tenantId: A.id });
  expect((await neighborhoodOf(api, ownerA, draftA.propertyId))?.id).toBe(targetId);
  expect((await neighborhoodOf(api, ownerA, draftA.propertyId))?.name).toBe(newName);

  // B: su inmueble sigue en SU barrio pendiente (otra fila con el mismo nombre) y nada de B cambio.
  expect((await neighborhoodOf(api, ownerB, draftB.propertyId))?.id).toBe(oldB);
  expect(await neighborhoodRow(db, oldB)).toEqual(bNeighborhoodBefore);
  expect(await catalogFingerprint(db, B.id)).toBe(bCatalogBefore);
  expect(await inventoryFingerprint(db, B.id, [draftB.propertyId])).toBe(bBefore);

  // 4. El cambio revalida el sitio de A (L08): un trabajo nuevo `property.updated`, que el worker procesa con los tags de A.
  const jobs = await revalidateJobs(db, draftA.propertyId);
  expect(jobs).toHaveLength(jobsBefore + 1);
  expect(jobs.at(-1)).toMatchObject({ tenantId: A.id, status: "pending" });
  expect(jobs.at(-1)?.payload.event).toBe("property.updated");
  await worker.runOnce({ tenantIds: [A.id] });
  expect((await revalidateJobs(db, draftA.propertyId)).at(-1)?.status).toBe("done");
  const calls = worker.revalidator.callsForListing(draftA.listingId);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.at(-1)).toMatchObject({ host: A.domain, secret: A.revalidateSecret });
  expect(JSON.stringify(calls.map((call) => call.tags))).not.toContain(B.id);
  expect(worker.revalidator.callsForListing(draftB.listingId)).toEqual([]);

  // 5. Idempotente: otra pasada no mueve nada ni encola nada.
  const again = await worker.runCatalogReassign({ tenantIds: [A.id, B.id] });
  expect(again.reassigned["Property"]).toBe(0);
  expect(await revalidateJobs(db, draftA.propertyId)).toHaveLength(jobsBefore + 1);

  // 6. La busqueda por el nombre viejo sigue funcionando: apunta al destino y dice por que (alias).
  const byOld = await search(api, ownerA, oldName, { kind: "neighborhood", limit: "50" });
  const hit = byOld
    .map((result) => LocationSearchResultDtoSchema.parse(result))
    .find((result) => result.id === targetId);
  expect(hit, "el destino aparece buscando el nombre viejo").toBeDefined();
  expect(hit?.matchedAlias).toBe(oldName);
  expect(byOld.map((result) => result.id)).not.toContain(oldA);

  // 7. Panel (P3): el inmueble de A muestra el barrio nuevo; el de B, el suyo.
  await submitLogin(page, smartpropUrl, A.owner.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  await openHydrated(
    page,
    `${smartpropUrl}/panel/propiedades/${draftA.propertyId}/editar?publicacion=${draftA.listingId}&paso=1`,
  );
  await expect(page.getByRole("combobox", { name: "Barrio (opcional)" })).toHaveValue(
    new RegExp(newName),
  );
  await page.context().clearCookies();
  await submitLogin(page, smartpropUrl, B.owner.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
  await openHydrated(
    page,
    `${smartpropUrl}/panel/propiedades/${draftB.propertyId}/editar?publicacion=${draftB.listingId}&paso=1`,
  );
  await expect(page.getByRole("combobox", { name: "Barrio (opcional)" })).toHaveValue(
    new RegExp(oldName),
  );
  // B abre el inmueble de A por URL: 404 (no se revela que existe).
  await page.goto(`${smartpropUrl}/panel/propiedades/${draftA.propertyId}/editar`);
  await expect(page.getByRole("heading", { name: "No encontramos esta propiedad" })).toBeVisible();
});
