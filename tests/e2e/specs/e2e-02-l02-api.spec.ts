import { ListingDetailDtoSchema, ListingDtoSchema } from "@smartprop/shared";
import { exclusiveWorker, expect, test } from "../fixtures";
import { envelope, type Api } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import {
  addPhoto,
  createDraft,
  createPublishable,
  historyOf,
  inventoryFingerprint,
  publish,
  revalidateJobs,
  setLicense,
  statusOf,
  transition,
  type Draft,
} from "../support/inventory";
import type { World } from "../support/world";

/**
 * E2E-02 / E2E-02b · L02 (estados de una publicacion) por la API real, con Postgres real y RLS, A y B.
 * Una prueba por rama del diagrama: alta (`[*] → draft`), publicar con validacion (`draft → published` y su
 * 422 por campo), `published ↔ paused`, `→ closed` (vendida y alquilada, desde `published` y desde `paused`),
 * eliminar borrador, "cerrada no se reabre" (`closed → *`), aristas que L02 no dibuja (409), roles D10/D22 y
 * 404 entre tenants. Cada prueba verifica el efecto visible Y el efecto en datos (estado, historial, auditoria,
 * outbox) y que B, con un inmueble publicado propio, no cambio.
 *
 * Escribe en B (siembra su propio inmueble para el cruce y la huella), por eso corre en el proyecto
 * `inventario` (despues de las pruebas que comparan la huella global de B). Cada prueba usa sus propios datos.
 */
test.describe.configure({ mode: "serial" });
exclusiveWorker();

const UNIQUE = Date.now().toString(36);

interface Ctx {
  api: Api;
  world: World;
  db: TestDb;
}

/** Siembra, por la API como owner de B, un inmueble publicado: la "huella" de B que nada de A puede mover. */
async function seedB({ api, world, db }: Ctx): Promise<{ draft: Draft; token: string }> {
  await setLicense(db, world.tenants.B.id);
  const token = await loginAs(api, world, world.tenants.B.owner);
  const draft = await createPublishable(api, token, { title: `Casa de B ${UNIQUE} en venta` });
  await publish(api, token, draft.listingId);
  return { draft, token };
}

const tokenA = (api: Api, world: World, role: "owner" | "admin" | "agent") =>
  loginAs(api, world, world.tenants.A[role]!);

test.describe("E2E-02 · L02 · estados de una publicación (API)", () => {
  test.beforeEach(async ({ db, world }) => {
    await setLicense(db, world.tenants.A.id);
  });

  test("E2E-02 · L02 · [*] → draft: el alta deja un borrador sin fecha de publicación, con historial y auditoría, sin revalidar; el tenantId del body se ignora", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const token = await tokenA(api, world, "owner");

    const draft = await createDraft(api, token);
    const detail = await api.get(`/api/v1/listings/${draft.listingId}`, { token });
    expect(detail.status).toBe(200);
    const dto = ListingDetailDtoSchema.parse(envelope(detail).data);
    expect(dto).toMatchObject({ status: "draft", closedReason: null, publishedAt: null });
    expect(dto.daysOnMarket).toBeNull();
    expect(dto.history.map((h) => [h.from, h.to])).toEqual([[null, "draft"]]);
    expect(await statusOf(db, draft.listingId)).toBe("draft");
    expect(await historyOf(db, draft.listingId)).toEqual([[null, "draft", null]]);
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 AND "action" = 'listing.create'`,
        [A.id, draft.listingId],
      ),
    ).toBe(1);
    // Un borrador nunca fue publico: no hay nada que revalidar (L08).
    expect(await revalidateJobs(db, draft.propertyId)).toEqual([]);

    // El tenantId del body no mueve el inmueble a B: la fila queda en A.
    const forged = await api.post("/api/v1/listings", {
      token,
      data: {
        tenantId: B.id,
        propertyId: draft.propertyId,
        operation: "rent",
        priceCurrency: "ARS",
        translations: [
          {
            locale: "es",
            title: `Alquiler E2E ${UNIQUE} centro`,
            description: "Casa en el centro.",
          },
        ],
      },
    });
    expect(forged.status, JSON.stringify(forged.body)).toBe(201);
    const forgedId = (envelope(forged).data as { id: string }).id;
    expect(
      (
        await db.one<{ tenantId: string }>(`SELECT "tenantId" FROM "Listing" WHERE "id" = $1`, [
          forgedId,
        ])
      ).tenantId,
    ).toBe(A.id);

    // Una segunda publicacion VIVA de la misma operacion del mismo inmueble: 409.
    const duplicate = await api.post("/api/v1/listings", {
      token,
      data: {
        propertyId: draft.propertyId,
        operation: "sale",
        priceCurrency: "USD",
        translations: [{ locale: "es", title: `Otra venta ${UNIQUE} duplicada`, description: "x" }],
      },
    });
    expectFail(duplicate, 409, "CONFLICT");
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02b · L02 · draft → published valida: cada dato faltante en un 422 PUBLISH_VALIDATION_FAILED por campo, el borrador no cambia, y al completarlo publica", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const token = await tokenA(api, world, "owner");

    // Un borrador casi vacio: sin localidad, sin precio, titulo y descripcion cortos, sin fotos.
    const draft = await createDraft(api, token, {
      title: "Casa",
      description: "Corta.",
      priceAmount: null,
      localityId: null,
    });
    const fields = async (): Promise<Record<string, string>> => {
      const result = await transition(api, token, draft.listingId, { to: "published" });
      expectFail(result, 422, "PUBLISH_VALIDATION_FAILED");
      const errors = (envelope(result).errors ?? []) as unknown as {
        field: string;
        code: string;
      }[];
      return Object.fromEntries(errors.map((e) => [e.field, e.code]));
    };
    expect(await fields()).toEqual({
      "property.localityId": "LOCALITY_REQUIRED",
      "listing.priceAmount": "PRICE_REQUIRED",
      "listing.translations.es.title": "TITLE_TOO_SHORT",
      "listing.translations.es.description": "DESCRIPTION_TOO_SHORT",
      media: "IMAGE_REQUIRED",
    });
    // Nada cambio: sigue borrador, sin historial de publicacion, sin trabajos de revalidacion.
    expect(await statusOf(db, draft.listingId)).toBe("draft");
    expect(await historyOf(db, draft.listingId)).toEqual([[null, "draft", null]]);
    expect(await revalidateJobs(db, draft.propertyId)).toEqual([]);

    // RN-06: el precio es obligatorio AUNQUE no se muestre. Se arregla de a un dato.
    const property = await db.one<{ propertyTypeId: string }>(
      `SELECT "propertyTypeId" FROM "Property" WHERE "id" = $1`,
      [draft.propertyId],
    );
    const locality = await db.one<{ id: string }>(
      `SELECT "id" FROM "Locality" WHERE "name" = 'Crespo' LIMIT 1`,
    );
    const put = await api.put(`/api/v1/properties/${draft.propertyId}`, {
      token,
      data: {
        propertyTypeId: property.propertyTypeId,
        localityId: locality.id,
        address: "San Martín 120",
      },
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(Object.keys(await fields())).not.toContain("property.localityId");

    const update = (data: Record<string, unknown>) =>
      api.put(`/api/v1/listings/${draft.listingId}`, {
        token,
        data: { priceCurrency: "USD", priceVisible: false, ...data },
      });
    // RN-06: ocultar el precio ("Consultar precio") NO exime de cargarlo: sin monto, sigue el error.
    expect((await update({ priceAmount: null })).status).toBe(200);
    expect(
      await db.one(`SELECT "priceVisible" FROM "Listing" WHERE "id" = $1`, [draft.listingId]),
    ).toEqual({ priceVisible: false });
    expect(Object.keys(await fields())).toContain("listing.priceAmount");
    expect((await update({ priceAmount: 9_900_000 })).status).toBe(200);
    expect(Object.keys(await fields())).not.toContain("listing.priceAmount");

    expect(
      (
        await update({
          priceAmount: 9_900_000,
          translations: [
            {
              locale: "es",
              title: `Casa luminosa ${UNIQUE} de dos plantas`,
              description:
                "Casa de dos plantas con living luminoso, cocina equipada, tres dormitorios y patio.",
            },
          ],
        })
      ).status,
    ).toBe(200);
    expect(await fields()).toEqual({ media: "IMAGE_REQUIRED" });

    // Una foto SIN texto alternativo: la portada lo exige.
    const photo = await addPhoto(api, token, draft.propertyId);
    expect(await fields()).toEqual({ "media.cover.altByLocale.es": "COVER_ALT_REQUIRED" });
    const alt = await api.put(`/api/v1/properties/${draft.propertyId}/media/${photo.mediaId}`, {
      token,
      data: { altByLocale: { es: "Frente de la casa" } },
    });
    expect(alt.status, JSON.stringify(alt.body)).toBe(200);

    // Una traduccion APROBADA a medias en otro idioma tambien bloquea (D1.4)...
    expect(
      (
        await update({
          priceAmount: 9_900_000,
          translations: [
            { locale: "pt", title: "Casa com piscina", description: "", status: "approved" },
          ],
        })
      ).status,
    ).toBe(200);
    expect(await fields()).toEqual({ "listing.translations.pt": "TRANSLATION_INCOMPLETE" });
    // ... y pasa si queda como borrador.
    expect(
      (
        await update({
          priceAmount: 9_900_000,
          translations: [
            { locale: "pt", title: "Casa com piscina", description: "", status: "draft" },
          ],
        })
      ).status,
    ).toBe(200);

    const ok = await transition(api, token, draft.listingId, { to: "published" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ListingDtoSchema.parse(envelope(ok).data)).toMatchObject({
      status: "published",
      // El monto es un entero en la unidad minima y la visibilidad no cambia la regla.
      priceAmount: 9_900_000,
      priceVisible: false,
    });
    expect(await historyOf(db, draft.listingId)).toEqual([
      [null, "draft", null],
      ["draft", "published", null],
    ]);
    expect(
      (
        await db.one<{ publishedAt: Date | null }>(
          `SELECT "publishedAt" FROM "Listing" WHERE "id" = $1`,
          [draft.listingId],
        )
      ).publishedAt,
    ).not.toBeNull();
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 AND "action" = 'listing.transition'`,
        [A.id, draft.listingId],
      ),
    ).toBe(1);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02b · L02 · sin matrícula del tenant no se publica (LICENSE_REQUIRED) aunque todo lo demás esté completo", async ({
    api,
    world,
    db,
  }) => {
    const { B, C } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const token = await loginAs(api, world, C.owner);
    const draft = await createPublishable(api, token);
    const result = await transition(api, token, draft.listingId, { to: "published" });
    expectFail(result, 422, "PUBLISH_VALIDATION_FAILED");
    expect(envelope(result).errors).toEqual([
      expect.objectContaining({ field: "tenant.brokerLicense", code: "LICENSE_REQUIRED" }),
    ]);
    expect(await statusOf(db, draft.listingId)).toBe("draft");
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02 · L02 · published ↔ paused: se pausa y se reactiva, cada paso con su historial, auditoría y trabajo de revalidación", async ({
    api,
    world,
    db,
  }) => {
    const { B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const token = await tokenA(api, world, "owner");
    const draft = await createPublishable(api, token);
    await publish(api, token, draft.listingId);

    const paused = await transition(api, token, draft.listingId, { to: "paused" });
    expect(paused.status, JSON.stringify(paused.body)).toBe(200);
    expect(ListingDtoSchema.parse(envelope(paused).data).status).toBe("paused");
    expect(await statusOf(db, draft.listingId)).toBe("paused");

    // paused → paused y published → published no son aristas de L02.
    expectFail(
      await transition(api, token, draft.listingId, { to: "paused" }),
      409,
      "INVALID_TRANSITION",
    );

    const reactivated = await transition(api, token, draft.listingId, { to: "published" });
    expect(reactivated.status, JSON.stringify(reactivated.body)).toBe(200);
    expectFail(
      await transition(api, token, draft.listingId, { to: "published" }),
      409,
      "INVALID_TRANSITION",
    );
    // Cada ciclo se puede repetir (la reactivacion no es "reabrir": solo la cerrada no vuelve).
    expect((await transition(api, token, draft.listingId, { to: "paused" })).status).toBe(200);
    expect((await transition(api, token, draft.listingId, { to: "published" })).status).toBe(200);

    expect(await historyOf(db, draft.listingId)).toEqual([
      [null, "draft", null],
      ["draft", "published", null],
      ["published", "paused", null],
      ["paused", "published", null],
      ["published", "paused", null],
      ["paused", "published", null],
    ]);
    // La publicacion conserva su fecha de PRIMERA publicacion (los dias en el mercado no se reinician).
    const first = await db.one<{ publishedAt: Date }>(
      `SELECT "publishedAt" FROM "Listing" WHERE "id" = $1`,
      [draft.listingId],
    );
    const firstHistory = await db.one<{ createdAt: Date }>(
      `SELECT "createdAt" FROM "ListingStatusHistory" WHERE "listingId" = $1 AND "toStatus" = 'published' ORDER BY "createdAt" LIMIT 1`,
      [draft.listingId],
    );
    expect(first.publishedAt.getTime()).toBe(firstHistory.createdAt.getTime());
    // Cada transicion salvo la rechazada dejo su trabajo de revalidacion, con la etiqueta del evento.
    const events = (await revalidateJobs(db, draft.propertyId)).map((job) => job.payload.event);
    expect(events).toEqual([
      "listing.published",
      "listing.paused",
      "listing.reactivated",
      "listing.paused",
      "listing.reactivated",
    ]);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  for (const from of ["published", "paused"] as const) {
    for (const reason of ["sold", "rented"] as const) {
      test(`E2E-02 · L02 · ${from} → closed (${reason}): baja definitiva con motivo, historial, días en el mercado y revalidación`, async ({
        api,
        world,
        db,
      }) => {
        const { B } = world.tenants;
        const b = await seedB({ api, world, db });
        const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
        const token = await tokenA(api, world, "admin");
        const draft = await createPublishable(api, token, {
          operation: reason === "rented" ? "rent" : "sale",
        });
        await publish(api, token, draft.listingId);
        if (from === "paused") {
          expect((await transition(api, token, draft.listingId, { to: "paused" })).status).toBe(
            200,
          );
        }

        const closed = await transition(api, token, draft.listingId, { to: "closed", reason });
        expect(closed.status, JSON.stringify(closed.body)).toBe(200);
        const dto = ListingDtoSchema.parse(envelope(closed).data);
        expect(dto).toMatchObject({ status: "closed", closedReason: reason });
        expect(dto.daysOnMarket).not.toBeNull();
        expect(
          await db.one(
            `SELECT "status","closedReason","closedAt" IS NOT NULL AS "hasClosedAt" FROM "Listing" WHERE "id" = $1`,
            [draft.listingId],
          ),
        ).toEqual({ status: "closed", closedReason: reason, hasClosedAt: true });
        expect((await historyOf(db, draft.listingId)).at(-1)).toEqual([from, "closed", reason]);
        expect((await revalidateJobs(db, draft.propertyId)).at(-1)?.payload.event).toBe(
          "listing.closed",
        );
        // El inmueble se conserva (L02: "el Property se conserva").
        expect(await db.count(`SELECT 1 FROM "Property" WHERE "id" = $1`, [draft.propertyId])).toBe(
          1,
        );
        expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
      });
    }
  }

  test("E2E-02 · L02 · closed → * nunca: cada destino responde 409 LISTING_CLOSED, el estado y el historial no cambian y una nueva publicación del inmueble sí se puede crear", async ({
    api,
    world,
    db,
  }) => {
    const { B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const token = await tokenA(api, world, "owner");
    const draft = await createPublishable(api, token);
    await publish(api, token, draft.listingId);
    expect(
      (await transition(api, token, draft.listingId, { to: "closed", reason: "sold" })).status,
    ).toBe(200);
    const historyBefore = await historyOf(db, draft.listingId);
    const jobsBefore = (await revalidateJobs(db, draft.propertyId)).length;

    for (const body of [
      { to: "published" },
      { to: "paused" },
      { to: "closed", reason: "sold" },
      { to: "closed", reason: "rented" },
    ] as const) {
      expectFail(await transition(api, token, draft.listingId, body), 409, "LISTING_CLOSED");
    }
    // Ni editar ni eliminar una cerrada: el historial es definitivo.
    expectFail(
      await api.call("DELETE", `/api/v1/listings/${draft.listingId}`, { token }),
      409,
      "LISTING_CLOSED",
    );
    expect(await statusOf(db, draft.listingId)).toBe("closed");
    expect(await historyOf(db, draft.listingId)).toEqual(historyBefore);
    expect((await revalidateJobs(db, draft.propertyId)).length).toBe(jobsBefore);

    // "Si el inmueble vuelve al mercado, se crea una NUEVA publicacion (nueva URL)" (L02, D15).
    const again = await api.post("/api/v1/listings", {
      token,
      data: {
        propertyId: draft.propertyId,
        operation: "sale",
        priceCurrency: "USD",
        priceAmount: 15_000_000,
        translations: [
          {
            locale: "es",
            title: draft.title,
            description: "Casa amplia, otra vez a la venta, con la misma dirección.",
          },
        ],
      },
    });
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    const next = ListingDtoSchema.parse(envelope(again).data);
    expect(next.id).not.toBe(draft.listingId);
    expect(next.status).toBe("draft");
    // La URL de la cerrada (410) no se reutiliza: el slug de la nueva es distinto.
    const slugs = await db.rows<{ slug: string }>(
      `SELECT t."slug" FROM "ListingTranslation" t WHERE t."listingId" = ANY($1::uuid[]) AND t."locale" = 'es'`,
      [[draft.listingId, next.id]],
    );
    expect(new Set(slugs.map((row) => row.slug)).size).toBe(2);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02 · L02 · aristas que el diagrama no dibuja y entradas inválidas: 409 INVALID_TRANSITION (draft → paused/closed), 422 (closed sin motivo, motivo sin cerrar, destino inventado) y 404 (id inexistente)", async ({
    api,
    world,
    db,
  }) => {
    const { B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const token = await tokenA(api, world, "owner");
    const draft = await createPublishable(api, token);

    expectFail(
      await transition(api, token, draft.listingId, { to: "paused" }),
      409,
      "INVALID_TRANSITION",
    );
    expectFail(
      await transition(api, token, draft.listingId, { to: "closed", reason: "sold" }),
      409,
      "INVALID_TRANSITION",
    );
    expectFail(await transition(api, token, draft.listingId, { to: "closed" }), 422);
    await publish(api, token, draft.listingId);
    const noReason = await transition(api, token, draft.listingId, { to: "closed" });
    expectFail(noReason, 422);
    expect(envelope(noReason).errors).toEqual([expect.objectContaining({ field: "reason" })]);
    expectFail(
      await api.post(`/api/v1/listings/${draft.listingId}/transition`, {
        token,
        data: { to: "paused", reason: "sold" },
      }),
      422,
    );
    expectFail(
      await api.post(`/api/v1/listings/${draft.listingId}/transition`, {
        token,
        data: { to: "draft" },
      }),
      422,
    );
    // Nada de eso movio la publicacion: sigue publicada, con el historial de las dos transiciones validas.
    expect(await statusOf(db, draft.listingId)).toBe("published");
    expect(await historyOf(db, draft.listingId)).toEqual([
      [null, "draft", null],
      ["draft", "published", null],
    ]);
    const missing = await transition(api, token, "00000000-0000-4000-8000-000000000000", {
      to: "published",
    });
    expectFail(missing, 404);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02 · L02 · draft → [*]: solo un borrador se elimina (owner y admin); una publicada, pausada o cerrada responde 409 y conserva todo", async ({
    api,
    world,
    db,
  }) => {
    const { B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const owner = await tokenA(api, world, "owner");
    const admin = await tokenA(api, world, "admin");

    const draft = await createDraft(api, admin);
    const removed = await api.call("DELETE", `/api/v1/listings/${draft.listingId}`, {
      token: admin,
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(await db.count(`SELECT 1 FROM "Listing" WHERE "id" = $1`, [draft.listingId])).toBe(0);
    expectFail(await api.get(`/api/v1/listings/${draft.listingId}`, { token: owner }), 404);
    // El inmueble se conserva (solo se borra la publicacion) y se puede volver a publicar.
    expect(await db.count(`SELECT 1 FROM "Property" WHERE "id" = $1`, [draft.propertyId])).toBe(1);
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'listing.delete'`,
        [draft.listingId],
      ),
    ).toBe(1);
    // Borrar dos veces: 404 (ya no existe), no 200.
    expectFail(
      await api.call("DELETE", `/api/v1/listings/${draft.listingId}`, { token: admin }),
      404,
    );

    const live = await createPublishable(api, owner);
    await publish(api, owner, live.listingId);
    expectFail(
      await api.call("DELETE", `/api/v1/listings/${live.listingId}`, { token: owner }),
      409,
      "CONFLICT",
    );
    expect((await transition(api, owner, live.listingId, { to: "paused" })).status).toBe(200);
    expectFail(
      await api.call("DELETE", `/api/v1/listings/${live.listingId}`, { token: owner }),
      409,
      "CONFLICT",
    );
    expect(await statusOf(db, live.listingId)).toBe("paused");
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02 · L02 · D10/D22: el agente carga, publica, pausa y reactiva pero no cierra ni elimina (403, sin efecto); owner y admin sí", async ({
    api,
    world,
    db,
  }) => {
    const { B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const agent = await tokenA(api, world, "agent");
    const owner = await tokenA(api, world, "owner");

    const draft = await createPublishable(api, agent);
    // Un agente elimina? No: ni su propio borrador (D10).
    expectFail(
      await api.call("DELETE", `/api/v1/listings/${draft.listingId}`, { token: agent }),
      403,
      "FORBIDDEN",
    );
    expect(await statusOf(db, draft.listingId)).toBe("draft");
    expect(
      await db.count(
        `SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND "action" = 'listing.delete'`,
        [draft.listingId],
      ),
    ).toBe(0);

    await publish(api, agent, draft.listingId);
    expect((await transition(api, agent, draft.listingId, { to: "paused" })).status).toBe(200);
    expect((await transition(api, agent, draft.listingId, { to: "published" })).status).toBe(200);
    const history = await historyOf(db, draft.listingId);

    for (const reason of ["sold", "rented"] as const) {
      expectFail(
        await transition(api, agent, draft.listingId, { to: "closed", reason }),
        403,
        "FORBIDDEN",
      );
    }
    expect(await statusOf(db, draft.listingId)).toBe("published");
    expect(await historyOf(db, draft.listingId)).toEqual(history);
    // Quien lo hizo queda en el historial: el agente publico, el owner cierra.
    const actors = await db.rows<{ toStatus: string; email: string }>(
      `SELECT h."toStatus", u."email" FROM "ListingStatusHistory" h JOIN "User" u ON u."id" = h."userId"
       WHERE h."listingId" = $1 ORDER BY h."createdAt", h."id"`,
      [draft.listingId],
    );
    expect(actors.map((row) => row.email)).toEqual(
      Array(actors.length).fill(world.tenants.A.agent!.email),
    );
    expect(
      (await transition(api, owner, draft.listingId, { to: "closed", reason: "sold" })).status,
    ).toBe(200);
    expect(
      (
        await db.rows<{ email: string }>(
          `SELECT u."email" FROM "ListingStatusHistory" h JOIN "User" u ON u."id" = h."userId"
         WHERE h."listingId" = $1 AND h."toStatus" = 'closed'`,
          [draft.listingId],
        )
      )[0]?.email,
    ).toBe(world.tenants.A.owner.email);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02 · L01/L02 · sin token 401 y token del backoffice 403 en todas las rutas de publicaciones", async ({
    api,
    world,
    db,
  }) => {
    const { B } = world.tenants;
    const b = await seedB({ api, world, db });
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const owner = await tokenA(api, world, "owner");
    const draft = await createPublishable(api, owner);
    const admin = await adminLogin(api, world, "inventario");
    const calls: [string, string, unknown][] = [
      ["GET", "/api/v1/listings", undefined],
      ["POST", "/api/v1/listings", {}],
      ["GET", `/api/v1/listings/${draft.listingId}`, undefined],
      ["PUT", `/api/v1/listings/${draft.listingId}`, {}],
      ["DELETE", `/api/v1/listings/${draft.listingId}`, undefined],
      ["POST", `/api/v1/listings/${draft.listingId}/transition`, { to: "published" }],
    ];
    for (const [method, path, data] of calls) {
      expectFail(await api.call(method, path, { ...(data === undefined ? {} : { data }) }), 401);
      // El superadmin no opera sobre publicaciones de un tenant (D20): 403 en el panel.
      expectFail(
        await api.call(method, path, { token: admin, ...(data === undefined ? {} : { data }) }),
        403,
      );
    }
    expect(await statusOf(db, draft.listingId)).toBe("draft");
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });

  test("E2E-02 · SEC-01 · un usuario de B no ve ni toca las publicaciones de A (404 idéntico al de un id inexistente) y viceversa; nada cambia en ninguno", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const b = await seedB({ api, world, db });
    const owner = await tokenA(api, world, "owner");
    const draft = await createPublishable(api, owner, { title: `Casa secreta ${UNIQUE} de A` });
    await publish(api, owner, draft.listingId);
    const beforeA = await inventoryFingerprint(db, A.id, [draft.propertyId]);
    const beforeB = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const absent = "00000000-0000-4000-8000-000000000000";

    const asB = async (method: string, path: (id: string) => string, data?: unknown) => {
      const foreign = await api.call(method, path(draft.listingId), {
        token: b.token,
        ...(data === undefined ? {} : { data }),
      });
      const missing = await api.call(method, path(absent), {
        token: b.token,
        ...(data === undefined ? {} : { data }),
      });
      expectFail(foreign, 404);
      // Mismo estado y mismo cuerpo que un id que no existe: no se revela que existe.
      expect(foreign.status).toBe(missing.status);
      expect(foreign.body).toEqual(missing.body);
      expect(JSON.stringify(foreign.body)).not.toContain(draft.title);
    };
    await asB("GET", (id) => `/api/v1/listings/${id}`);
    await asB("PUT", (id) => `/api/v1/listings/${id}`, { priceCurrency: "USD", priceAmount: 1 });
    await asB("DELETE", (id) => `/api/v1/listings/${id}`);
    await asB("POST", (id) => `/api/v1/listings/${id}/transition`, { to: "paused" });
    await asB("POST", (id) => `/api/v1/listings/${id}/transition`, {
      to: "closed",
      reason: "sold",
    });
    const list = await api.get("/api/v1/listings?pageSize=100", { token: b.token });
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(draft.listingId);
    expect(JSON.stringify(list.body)).not.toContain(draft.title);

    // A la inversa: A sobre la publicacion de B.
    const reverse = await api.post(`/api/v1/listings/${b.draft.listingId}/transition`, {
      token: owner,
      data: { to: "paused" },
    });
    expectFail(reverse, 404);

    expect(await statusOf(db, draft.listingId)).toBe("published");
    expect(await statusOf(db, b.draft.listingId)).toBe("published");
    expect(await inventoryFingerprint(db, A.id, [draft.propertyId])).toBe(beforeA);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(beforeB);
  });
});
