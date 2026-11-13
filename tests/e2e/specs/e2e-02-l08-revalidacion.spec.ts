import type { Page } from "@playwright/test";
import { exclusiveWorker, expect, test } from "../fixtures";
import type { Api } from "../support/api";
import { loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import {
  addPhoto,
  createPublishable,
  inventoryFingerprint,
  publish,
  revalidateJobs,
  setLicense,
  transition,
  type Draft,
} from "../support/inventory";
import { openHydrated, submitLogin } from "../support/ui";
import { WORKER_DEFAULTS } from "../support/worker";
import type { World } from "../support/world";

/**
 * E2E-02 · L08 (revalidacion del sitio al editar una publicacion), por la API y por el panel, con Postgres real,
 * RLS y A y B. Cada cambio de una publicacion encola, en la misma transaccion, el trabajo `revalidate` con solo
 * IDs; el worker (la misma pasada `runOnce` del worker real, con reloj inyectado y un sitio FALSO en memoria)
 * llama al sitio del tenant con SU dominio, SU secreto y SUS tags `tenant:<id>:*`; si el sitio falla, reintenta
 * con espera creciente (reloj movido, sin esperar) y, agotados los intentos, el trabajo queda `failed` y se
 * encola un aviso al superadmin con solo el id del inmueble.
 *
 * Lo que NO llega hasta M4: el sitio REAL (`/api/revalidate` y la pagina que "regenera en la proxima visita"):
 * el tramo `S->>S: revalidateTag` del diagrama y FUN-06 (precio visible en el sitio en < 1 minuto) quedan 🟧.
 *
 * Serial y con el worker en exclusiva: una pasada por tenant procesa TODOS los trabajos pendientes de ese tenant
 * (tambien los de otras pruebas); el candado entre procesos evita que dos archivos que usan el worker se los
 * roben a mitad de la prueba.
 */
test.describe.configure({ mode: "serial" });

const UNIQUE = Date.now().toString(36);
const ONE_HOUR = WORKER_DEFAULTS.backoffMaxMs;

exclusiveWorker();

test.beforeEach(async ({ db, world }) => {
  await setLicense(db, world.tenants.A.id);
  await setLicense(db, world.tenants.B.id);
});

interface Ctx {
  api: Api;
  world: World;
  db: TestDb;
}

/** El inmueble publicado de B (con su trabajo pendiente): lo que el worker de A no puede tocar. */
async function seedB({ api, world }: Ctx): Promise<Draft> {
  const token = await loginAs(api, world, world.tenants.B.owner);
  const draft = await createPublishable(api, token, { title: `Casa de B ${UNIQUE} en venta` });
  await publish(api, token, draft.listingId);
  return draft;
}

const tagsOf = (listingId: string, tenantId: string): string[] =>
  [
    `tenant:${tenantId}:listings`,
    `tenant:${tenantId}:sitemap`,
    `tenant:${tenantId}:locations`,
    `listing:${listingId}`,
  ].sort();

async function signIn(page: Page, smartpropUrl: string, world: World, email: string) {
  await submitLogin(page, smartpropUrl, email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

test.describe("E2E-02 · L08 · revalidación por outbox", () => {
  test("E2E-02 · L08 · cada cambio de una publicación encola SU trabajo (solo IDs) y el worker llama al sitio de A con su dominio, su secreto y sus tags; B no se toca", async ({
    api,
    world,
    db,
    worker,
  }) => {
    const { A, B } = world.tenants;
    const bDraft = await seedB({ api, world, db });
    const owner = await loginAs(api, world, A.owner);
    const draft = await createPublishable(api, owner, { title: `Casa L08 ${UNIQUE} con pileta` });
    const bBefore = await inventoryFingerprint(db, B.id, [bDraft.propertyId]);

    // Un BORRADOR nunca fue publico: editarlo, agregarle fotos o cambiar el inmueble no revalida nada.
    const photoDraft = await addPhoto(api, owner, draft.propertyId, "Frente de la casa");
    const listingBody = (price: number) => ({
      priceCurrency: "USD",
      priceAmount: price,
      priceVisible: true,
    });
    expect(
      (
        await api.put(`/api/v1/listings/${draft.listingId}`, {
          token: owner,
          data: listingBody(14_000_000),
        })
      ).status,
    ).toBe(200);
    expect(await revalidateJobs(db, draft.propertyId)).toEqual([]);

    // Publicar encola; despues, cada cambio encola uno. Se corre el worker tras CADA cambio: una llamada por cambio.
    const changes: [string, () => Promise<unknown>][] = [
      ["listing.published", () => transition(api, owner, draft.listingId, { to: "published" })],
      [
        "listing.updated",
        () =>
          api.put(`/api/v1/listings/${draft.listingId}`, {
            token: owner,
            data: listingBody(13_500_000),
          }),
      ],
      [
        "property.updated",
        async () => {
          const property = await db.one<{ propertyTypeId: string; localityId: string }>(
            `SELECT "propertyTypeId","localityId" FROM "Property" WHERE "id" = $1`,
            [draft.propertyId],
          );
          return api.put(`/api/v1/properties/${draft.propertyId}`, {
            token: owner,
            data: { ...property, address: "San Martín 125", coveredM2: 90 },
          });
        },
      ],
      ["media.changed", () => addPhoto(api, owner, draft.propertyId, "Cocina")],
      [
        "media.changed",
        () =>
          api.put(`/api/v1/properties/${draft.propertyId}/media/${photoDraft.mediaId}`, {
            token: owner,
            data: { altByLocale: { es: "Fachada de la casa" } },
          }),
      ],
      ["listing.paused", () => transition(api, owner, draft.listingId, { to: "paused" })],
      ["listing.reactivated", () => transition(api, owner, draft.listingId, { to: "published" })],
      [
        "listing.closed",
        () => transition(api, owner, draft.listingId, { to: "closed", reason: "sold" }),
      ],
    ];
    const expectedTags = tagsOf(draft.listingId, A.id);
    let calls = 0;
    for (const [event, change] of changes) {
      const jobsBefore = (await revalidateJobs(db, draft.propertyId)).length;
      await change();
      const jobs = await revalidateJobs(db, draft.propertyId);
      expect(jobs, `un trabajo nuevo por "${event}"`).toHaveLength(jobsBefore + 1);
      const job = jobs.at(-1)!;
      expect(job).toMatchObject({ tenantId: A.id, status: "pending", attempts: 0 });
      expect(job.payload.event).toBe(event);
      // Solo IDs y la etiqueta del evento: ni titulo, ni precio, ni direccion, ni el tenant.
      expect(Object.keys(job.payload).sort()).toEqual(
        job.payload.listingId ? ["event", "listingId", "propertyId"] : ["event", "propertyId"],
      );

      await worker.runOnce({ tenantIds: [A.id] });
      calls += 1;
      const mine = worker.revalidator.callsForListing(draft.listingId);
      expect(mine, `una llamada al sitio por "${event}"`).toHaveLength(calls);
      const call = mine.at(-1)!;
      expect(call.host).toBe(A.domain);
      expect(call.secret).toBe(A.revalidateSecret);
      expect([...call.tags].sort()).toEqual(expectedTags);
      expect(call.idempotencyKey).toBe(job.idempotencyKey);
      expect((await revalidateJobs(db, draft.propertyId)).at(-1)).toMatchObject({ status: "done" });
    }

    // Ningun tag, host ni secreto de B aparece en una llamada de A, y B no cambio ni se proceso.
    for (const call of worker.revalidator.callsForListing(draft.listingId)) {
      expect(JSON.stringify(call.tags)).not.toContain(B.id);
      expect(call.host).not.toBe(B.domain);
      expect(call.secret).not.toBe(B.revalidateSecret);
    }
    expect(await inventoryFingerprint(db, B.id, [bDraft.propertyId])).toBe(bBefore);
    const bJobs = await revalidateJobs(db, bDraft.propertyId);
    expect(bJobs.map((job) => [job.status, job.attempts])).toEqual([["pending", 0]]);
    expect(worker.revalidator.callsForListing(bDraft.listingId)).toEqual([]);

    // Cuando le toca a B, el sitio de B recibe SUS tags, su dominio y su secreto.
    await worker.runOnce({ tenantIds: [B.id] });
    const bCall = worker.revalidator.callsForListing(bDraft.listingId);
    expect(bCall).toHaveLength(1);
    expect(bCall[0]).toMatchObject({ host: B.domain, secret: B.revalidateSecret });
    expect([...bCall[0]!.tags].sort()).toEqual(tagsOf(bDraft.listingId, B.id));
  });

  test("E2E-02 · L08 · varios cambios seguidos se consolidan: una sola llamada al sitio y todos los trabajos del inmueble quedan hechos; correr de nuevo no repite nada (idempotencia)", async ({
    api,
    world,
    db,
    worker,
  }) => {
    const { A, B } = world.tenants;
    const bDraft = await seedB({ api, world, db });
    const bBefore = await inventoryFingerprint(db, B.id, [bDraft.propertyId]);
    const owner = await loginAs(api, world, A.owner);
    const draft = await createPublishable(api, owner);
    await publish(api, owner, draft.listingId);
    for (const price of [11_000_000, 12_000_000, 13_000_000]) {
      const result = await api.put(`/api/v1/listings/${draft.listingId}`, {
        token: owner,
        data: { priceCurrency: "USD", priceAmount: price },
      });
      expect(result.status).toBe(200);
    }
    expect(await revalidateJobs(db, draft.propertyId)).toHaveLength(4);

    const summary = await worker.runOnce({ tenantIds: [A.id] });
    expect(summary.tenantErrors).toBe(0);
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(1);
    expect((await revalidateJobs(db, draft.propertyId)).map((job) => job.status)).toEqual(
      Array(4).fill("done"),
    );

    // Otra pasada, con el reloj adelantado: nada que hacer, ninguna llamada nueva.
    worker.advance(ONE_HOUR);
    await worker.runOnce({ tenantIds: [A.id] });
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(1);
    expect(await inventoryFingerprint(db, B.id, [bDraft.propertyId])).toBe(bBefore);
  });

  test("E2E-02 · L08 · el sitio falla: el trabajo se reintenta con espera creciente (sin esperar: reloj movido), no antes de su plazo, y al volver el sitio queda hecho una sola vez", async ({
    api,
    world,
    db,
    worker,
  }) => {
    const { A, B } = world.tenants;
    const bDraft = await seedB({ api, world, db });
    const bBefore = await inventoryFingerprint(db, B.id, [bDraft.propertyId]);
    const owner = await loginAs(api, world, A.owner);
    const draft = await createPublishable(api, owner);
    await publish(api, owner, draft.listingId);

    // Que se procese solo el de esta prueba: el sitio de ESTA publicacion cae 2 veces.
    worker.revalidator.failFor(draft.listingId, 2);
    await worker.runOnce({ tenantIds: [A.id] });
    let job = (await revalidateJobs(db, draft.propertyId)).at(-1)!;
    expect(job).toMatchObject({ status: "pending", attempts: 1 });
    // El error guardado no lleva el dominio, el secreto ni los tags.
    expect(job.lastError ?? "").not.toContain(A.domain);
    expect(job.lastError ?? "").not.toContain(A.revalidateSecret);
    expect(job.lastError ?? "").not.toContain("tenant:");
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(1);

    // Todavia no vencio la espera: otra pasada no llama al sitio.
    await worker.runOnce({ tenantIds: [A.id] });
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(1);
    expect((await revalidateJobs(db, draft.propertyId)).at(-1)).toMatchObject({
      status: "pending",
      attempts: 1,
    });

    // La espera crece: tras el segundo fallo el plazo es mayor que tras el primero.
    const waitOf = async () =>
      (
        await db.one<{ nextRunAt: Date }>(`SELECT "nextRunAt" FROM "OutboxJob" WHERE "id" = $1`, [
          job.id,
        ])
      ).nextRunAt.getTime();
    const firstDue = await waitOf();
    worker.advance(ONE_HOUR);
    await worker.runOnce({ tenantIds: [A.id] });
    job = (await revalidateJobs(db, draft.propertyId)).at(-1)!;
    expect(job).toMatchObject({ status: "pending", attempts: 2 });
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(2);
    const secondDue = await waitOf();
    const failedAt = worker.clock.now().getTime();
    expect(secondDue - failedAt).toBeGreaterThan(0);
    expect(secondDue - failedAt).toBeGreaterThan(firstDue - (failedAt - ONE_HOUR) - 1);

    // El sitio vuelve: al vencer el plazo, se completa; ninguna alerta, una sola llamada exitosa.
    worker.advance(ONE_HOUR);
    await worker.runOnce({ tenantIds: [A.id] });
    expect((await revalidateJobs(db, draft.propertyId)).at(-1)).toMatchObject({
      status: "done",
      attempts: 3,
    });
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(3);
    expect(
      await db.count(
        `SELECT 1 FROM "OutboxJob" WHERE "type" = 'admin_alert' AND "payload"->>'propertyId' = $1`,
        [draft.propertyId],
      ),
    ).toBe(0);
    worker.advance(ONE_HOUR);
    await worker.runOnce({ tenantIds: [A.id] });
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(3);
    expect(await inventoryFingerprint(db, B.id, [bDraft.propertyId])).toBe(bBefore);
  });

  test("E2E-02 · L08 · tras N fallos el trabajo queda failed y se avisa al backoffice (admin_alert con solo el id del inmueble); el aviso se procesa; un cambio posterior vuelve a revalidar", async ({
    api,
    world,
    db,
    worker,
  }) => {
    const { A, B } = world.tenants;
    const bDraft = await seedB({ api, world, db });
    const bBefore = await inventoryFingerprint(db, B.id, [bDraft.propertyId]);
    const owner = await loginAs(api, world, A.owner);
    const draft = await createPublishable(api, owner);
    await publish(api, owner, draft.listingId);

    worker.revalidator.failFor(draft.listingId, "always");
    for (let attempt = 1; attempt <= WORKER_DEFAULTS.maxAttempts; attempt += 1) {
      await worker.runOnce({ tenantIds: [A.id] });
      const job = (await revalidateJobs(db, draft.propertyId)).at(-1)!;
      expect(job.attempts).toBe(attempt);
      expect(job.status).toBe(attempt < WORKER_DEFAULTS.maxAttempts ? "pending" : "failed");
      worker.advance(ONE_HOUR);
    }
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(
      WORKER_DEFAULTS.maxAttempts,
    );
    const failed = (await revalidateJobs(db, draft.propertyId)).at(-1)!;

    // El aviso: del tenant, con solo el id del inmueble (ni dominio, ni secreto, ni datos personales).
    const alerts = await db.rows<{
      tenantId: string;
      status: string;
      payload: Record<string, unknown>;
      idempotencyKey: string;
    }>(
      `SELECT "tenantId","status","payload","idempotencyKey" FROM "OutboxJob"
       WHERE "type" = 'admin_alert' AND "payload"->>'propertyId' = $1`,
      [draft.propertyId],
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      tenantId: A.id,
      payload: { propertyId: draft.propertyId, event: "revalidation.failed" },
      // El outbox antepone el tenant a la clave del aviso (dos tenants no pueden pisarse la clave).
      idempotencyKey: `${A.id}:revalidation-failed:${failed.id}`,
    });
    expect(Object.keys(alerts[0]!.payload).sort()).toEqual(["event", "propertyId"]);
    expect(JSON.stringify(alerts[0])).not.toContain(A.domain);
    expect(JSON.stringify(alerts[0])).not.toContain(A.revalidateSecret);

    // El aviso se procesa (handler provisional hasta M5) sin fallar.
    await worker.runOnce({ tenantIds: [A.id] });
    expect(
      (
        await db.one<{ status: string }>(
          `SELECT "status" FROM "OutboxJob" WHERE "type" = 'admin_alert' AND "payload"->>'propertyId' = $1`,
          [draft.propertyId],
        )
      ).status,
    ).toBe("done");
    // El fallido NO se reintenta solo: sigue failed por mas que pase el tiempo.
    worker.advance(ONE_HOUR);
    await worker.runOnce({ tenantIds: [A.id] });
    expect((await revalidateJobs(db, draft.propertyId)).at(-1)?.status).toBe("failed");
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(
      WORKER_DEFAULTS.maxAttempts,
    );

    // El sitio vuelve y la siguiente edicion revalida normalmente (el fallo no bloquea la cola del inmueble).
    worker.revalidator.clearFor(draft.listingId);
    const edit = await api.put(`/api/v1/listings/${draft.listingId}`, {
      token: owner,
      data: { priceCurrency: "USD", priceAmount: 12_345_000 },
    });
    expect(edit.status).toBe(200);
    await worker.runOnce({ tenantIds: [A.id] });
    expect((await revalidateJobs(db, draft.propertyId)).at(-1)).toMatchObject({ status: "done" });
    expect(worker.revalidator.callsForListing(draft.listingId)).toHaveLength(
      WORKER_DEFAULTS.maxAttempts + 1,
    );
    // B: ni un trabajo propio se movio por las fallas de A.
    expect(await inventoryFingerprint(db, B.id, [bDraft.propertyId])).toBe(bBefore);
  });

  test("E2E-02 · L08 · por el panel: editar el precio y pausar desde P2 encolan la revalidación y el worker la procesa con los tags de A", async ({
    page,
    api,
    world,
    db,
    worker,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const bDraft = await seedB({ api, world, db });
    const bBefore = await inventoryFingerprint(db, B.id, [bDraft.propertyId]);
    const owner = await loginAs(api, world, A.owner);
    const draft = await createPublishable(api, owner, { title: `Casa panel ${UNIQUE} con parque` });
    await publish(api, owner, draft.listingId);
    await worker.runOnce({ tenantIds: [A.id] });
    const callsBefore = worker.revalidator.callsForListing(draft.listingId).length;
    const jobsBase = (await revalidateJobs(db, draft.propertyId)).length;

    await signIn(page, smartpropUrl, world, A.owner.email);
    // P3 · paso 2: editar el precio de una publicada y guardar.
    await openHydrated(
      page,
      `${smartpropUrl}/panel/propiedades/${draft.propertyId}/editar?publicacion=${draft.listingId}&paso=2`,
    );
    // El formulario del paso 2 llega por partes: se espera a que ESE formulario este hidratado (un clic antes
    // dispara el submit nativo y no la accion, y el cambio se pierde).
    await page.waitForFunction(() => {
      const form = document.querySelector('form[aria-label="Datos de la publicación"]');
      return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
    });
    await page.getByLabel("Precio", { exact: true }).fill("133.000");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect
      .poll(async () => (await revalidateJobs(db, draft.propertyId)).length)
      .toBe(jobsBase + 1);
    const priceJob = (await revalidateJobs(db, draft.propertyId)).at(-1)!;
    expect(priceJob).toMatchObject({ tenantId: A.id, status: "pending" });
    expect(priceJob.payload.event).toBe("listing.updated");

    // P2 · pausar desde la fila.
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    await page
      .getByRole("row")
      .filter({ has: page.getByRole("link", { name: draft.title, exact: true }) })
      .getByRole("button", { name: `Pausar: ${draft.title}` })
      .click();
    await expect
      .poll(async () => (await revalidateJobs(db, draft.propertyId)).length)
      .toBe(jobsBase + 2);
    expect((await revalidateJobs(db, draft.propertyId)).at(-1)?.payload.event).toBe(
      "listing.paused",
    );

    await worker.runOnce({ tenantIds: [A.id] });
    const calls = worker.revalidator.callsForListing(draft.listingId);
    expect(calls.length).toBeGreaterThan(callsBefore);
    expect([...calls.at(-1)!.tags].sort()).toEqual(tagsOf(draft.listingId, A.id));
    // Los dos trabajos nuevos quedan hechos (el segundo se consolida con el primero: una sola llamada).
    expect((await revalidateJobs(db, draft.propertyId)).map((job) => job.status)).toEqual(
      Array(jobsBase + 2).fill("done"),
    );
    // El precio cambio de verdad (la revalidacion es sobre un dato real): USD 133.000 = 13.300.000 centavos.
    expect(
      (
        await db.one<{ priceAmount: string }>(
          `SELECT "priceAmount"::text AS "priceAmount" FROM "Listing" WHERE "id" = $1`,
          [draft.listingId],
        )
      ).priceAmount,
    ).toBe("13300000");
    expect(await inventoryFingerprint(db, B.id, [bDraft.propertyId])).toBe(bBefore);
  });
});
