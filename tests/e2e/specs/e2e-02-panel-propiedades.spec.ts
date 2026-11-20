import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { envelope, type Api } from "../support/api";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { expectFail, loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import { openHydrated, submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";

/**
 * E2E-02 (panel) · P2 y P3 · L02. Navegador real (Chromium) contra la API real con Postgres real y RLS, y la
 * API con los fakes del arnes (Cloudinary falso en memoria). Cubre: alta en pasos con ubicacion del catalogo y
 * "barrio nuevo", fotos (subida con la firma de la API, texto alternativo, orden), publicar con el 422 por
 * campo, transiciones de L02 con confirmacion al cerrar, roles D10/D22 (el agente pausa pero no cierra), duplicar,
 * eliminar borrador, filtros, paginacion y los estados vacio, bloqueado y pago vencido.
 *
 * Lo que NO se prueba aca: el tramo "sitio" de E2E-02 (404/410, precio en < 1 min): llega con M4 (apps/site).
 * La subida de fotos de punta a punta (reenviada al Cloudinary falso por HTTP del servidor de fakes, con la
 * firma, la carpeta y los formatos validados) esta en `e2e-02-fotos-cloudinary.spec.ts`; aca la subida se
 * intercepta para ver exactamente lo que el navegador manda (el fake de HTTP la rechaza con "no encontramos el
 * archivo" porque la ruta interceptada responde sin haber subido nada) y las fotos que se necesitan para publicar
 * se siembran en la base.
 *
 * Serial: las pruebas comparten el tenant A (matricula, inmueble publicado) y se leen en orden.
 */
test.describe.configure({ mode: "serial" });

const UNIQUE = Date.now().toString(36);
const TITLE = `Casa E2E ${UNIQUE} con pileta`;
const NEIGHBORHOOD = `Barrio E2E ${UNIQUE}`;
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

async function signIn(page: Page, smartpropUrl: string, world: World, user: WorldUser) {
  await submitLogin(page, smartpropUrl, user.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

/**
 * Abre una pagina del editor y espera a que SU formulario este hidratado (el contenido llega por partes: la
 * hidratacion del encabezado no alcanza). Es una espera por condicion, no por tiempo.
 */
async function openWizard(page: Page, url: string): Promise<void> {
  await openHydrated(page, url);
  await page.waitForFunction(() => {
    const form = document.querySelector('form[aria-label="Datos del inmueble"]');
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
  });
}

/** Alta por la interfaz: pasos 1 y 2. Termina en el paso 3 (fotos). Devuelve el id del inmueble. */
async function createDraft(
  page: Page,
  smartpropUrl: string,
  options: { title: string; price: string; neighborhood?: string },
): Promise<string> {
  await openWizard(page, `${smartpropUrl}/panel/propiedades/nueva`);
  await page.getByLabel("Tipo de inmueble").selectOption({ label: "Casa" });
  await page.getByRole("combobox", { name: "Localidad" }).fill("Crespo");
  await page.getByRole("option", { name: /^Crespo Paraná · Entre Ríos/ }).click();
  if (options.neighborhood) {
    await page.getByRole("combobox", { name: "Barrio (opcional)" }).fill(options.neighborhood);
    await expect(page.getByText(`No existe "${options.neighborhood}" en Crespo.`)).toBeVisible();
    await page.getByRole("button", { name: "Crear nueva" }).click();
    await expect(page.getByText(`Creamos el barrio "${options.neighborhood}"`)).toBeVisible();
  }
  await page.getByLabel("Dirección", { exact: true }).fill("San Martín 120");
  await page.getByLabel("m² cubiertos").fill("80");
  await page.getByLabel("Pileta").check();
  await page.getByRole("button", { name: "Guardar y seguir" }).click();

  const listingForm = page.getByRole("form", { name: "Datos de la publicación" });
  await expect(listingForm).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/propiedades/${ID.source}/editar\\?paso=2$`));
  const propertyId = ID.exec(page.url())?.[0] ?? "";

  await page.getByLabel("Título (Español)").fill(options.title);
  await page
    .getByLabel("Descripción (Español)")
    .fill("Casa amplia en barrio tranquilo, con pileta y quincho.");
  await page.getByLabel("Precio", { exact: true }).fill(options.price);
  await page.getByRole("button", { name: "Guardar y seguir" }).click();
  await expect(page.getByLabel(/Elegí archivos/)).toBeVisible();
  return propertyId;
}

async function seedImages(
  db: TestDb,
  tenantId: string,
  propertyId: string,
  alts: (string | null)[],
): Promise<void> {
  for (const [position, alt] of alts.entries()) {
    await db.exec(
      `INSERT INTO "PropertyMedia" ("tenantId","propertyId","type","cloudinaryId","position","altByLocale")
       VALUES ($1,$2,'image',$3,$4,$5::jsonb)`,
      [
        tenantId,
        propertyId,
        `smartprop/${tenantId}/properties/${propertyId}/e2e_${String(position)}`,
        position,
        JSON.stringify(alt === null ? {} : { es: alt }),
      ],
    );
  }
}

const rowOf = (page: Page, title: string): Locator =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name: title, exact: true }) });

async function casaTypeId(api: Api, token: string): Promise<string> {
  const result = await api.get("/api/v1/catalog/property-types", { token });
  expect(result.status).toBe(200);
  const types = envelope(result).data as { id: string; slug: string }[];
  return types.find((type) => type.slug === "casa")!.id;
}

test.describe("E2E-02 · panel · propiedades (P2 y P3)", () => {
  test("E2E-02 · P2 · estado vacío: invita a cargar la primera propiedad (y accesible y sin desborde en móvil)", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { B, C } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    await signIn(page, smartpropUrl, world, C.owner);

    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    await expect(page.getByRole("heading", { name: "Propiedades", level: 1 })).toBeVisible();
    await expect(page.getByText("Todavía no cargaste propiedades")).toBeVisible();
    await expect(page.getByRole("link", { name: "Cargar la primera" })).toHaveAttribute(
      "href",
      "/smartprop/panel/propiedades/nueva",
    );
    expect(await db.count(`SELECT 1 FROM "Listing" WHERE "tenantId" = $1`, [C.id])).toBe(0);
    expect(await seriousViolations(page)).toEqual([]);

    await page.setViewportSize({ width: 375, height: 812 });
    expect(await hasHorizontalOverflow(page)).toBe(false);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-02 · L02 · publicar sin matrícula ni fotos: el 422 PUBLISH_VALIDATION_FAILED lista cada dato y el borrador no cambia", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { B, C } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    await signIn(page, smartpropUrl, world, C.owner);
    const propertyId = await createDraft(page, smartpropUrl, {
      title: `Borrador E2E ${UNIQUE} sin foto`,
      price: "98.000",
    });

    await page.getByRole("button", { name: "Publicar" }).click();
    const box = page.getByRole("alert").filter({ hasText: "Para publicar" });
    await expect(box).toContainText("Para publicar faltan 2 datos:");
    await expect(box).toContainText("Cargá la matrícula de la inmobiliaria para poder publicar");
    await expect(box).toContainText("Cargá al menos una foto; la primera será la portada");
    // La matricula no se arregla desde el editor (sin "Ir al paso"); la foto si.
    await expect(box.getByRole("button", { name: "Ir al paso 3" })).toBeVisible();
    await expect(box.getByRole("button", { name: /Ir al paso/ })).toHaveCount(1);

    const listing = await db.one<{ status: string; priceAmount: string }>(
      `SELECT "status", "priceAmount"::text AS "priceAmount" FROM "Listing" WHERE "propertyId" = $1`,
      [propertyId],
    );
    expect(listing).toEqual({ status: "draft", priceAmount: "9800000" });
    expect(
      await db.count(
        `SELECT 1 FROM "ListingStatusHistory" WHERE "tenantId" = $1 AND "toStatus" = 'published'`,
        [C.id],
      ),
    ).toBe(0);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-02 · L02/D9/D16 · alta completa con barrio nuevo, fotos con texto alternativo y orden, y publicación", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    await db.exec(`UPDATE "Tenant" SET "brokerLicense" = 'CPI E2E 1234' WHERE "id" = $1`, [A.id]);
    await signIn(page, smartpropUrl, world, A.owner);

    // Paso 1 y 2: el barrio se crea desde el formulario y se usa de inmediato.
    const propertyId = await createDraft(page, smartpropUrl, {
      title: TITLE,
      price: "145.000",
      neighborhood: NEIGHBORHOOD,
    });
    const neighborhood = await db.one<{
      reviewStatus: string;
      createdByTenantId: string;
      id: string;
    }>(`SELECT "id", "reviewStatus", "createdByTenantId" FROM "Neighborhood" WHERE "name" = $1`, [
      NEIGHBORHOOD,
    ]);
    expect(neighborhood).toMatchObject({ reviewStatus: "pending_review", createdByTenantId: A.id });
    const property = await db.one<{ neighborhoodId: string; coveredM2: number; tenantId: string }>(
      `SELECT "neighborhoodId", "coveredM2", "tenantId" FROM "Property" WHERE "id" = $1`,
      [propertyId],
    );
    expect(property).toEqual({ neighborhoodId: neighborhood.id, coveredM2: 80, tenantId: A.id });

    // Montos: entero en la unidad minima (145.000 USD = 14.500.000 centavos), nunca float.
    const listing = await db.one<{
      id: string;
      status: string;
      priceAmount: string;
      priceCurrency: string;
    }>(
      `SELECT "id", "status", "priceAmount"::text AS "priceAmount", "priceCurrency" FROM "Listing" WHERE "propertyId" = $1`,
      [propertyId],
    );
    expect(listing).toMatchObject({
      status: "draft",
      priceAmount: "14500000",
      priceCurrency: "USD",
    });

    // Paso 3: la subida va directo a Cloudinary con EXACTAMENTE los parametros que firmo la API.
    const sent: Record<string, string>[] = [];
    await page.route("https://api.cloudinary.com/**", async (route) => {
      const request = route.request();
      const boundary = /boundary=(.+)$/.exec(request.headers()["content-type"] ?? "")?.[1] ?? "";
      const fields: Record<string, string> = {};
      for (const part of (request.postData() ?? "").split(`--${boundary}`)) {
        const match =
          /name="([^"]+)"(?:; filename="[^"]*")?\r\n(?:[^\r\n]+\r\n)*\r\n([\s\S]*?)\r\n$/.exec(
            part,
          );
        if (match) fields[match[1]!] = match[2]!;
      }
      sent.push({ url: request.url(), ...fields });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ public_id: `${fields.folder ?? ""}/frente_e2e` }),
      });
    });
    await page.setInputFiles("#m-files", {
      name: "frente.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("imagen de prueba"),
    });
    await expect(
      page.getByText("No encontramos el archivo subido. Subilo de nuevo."),
    ).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: expect.stringMatching(/^https:\/\/api\.cloudinary\.com\/v1_1\/[^/]+\/image\/upload$/),
      folder: `smartprop/${A.id}/properties/${propertyId}`,
      allowed_formats: "jpg,png,webp",
    });
    expect(sent[0]!.signature).toMatch(/^[0-9a-f]{40}$/);
    expect(sent[0]!.api_key).toBeTruthy();
    expect(Number(sent[0]!.timestamp)).toBeGreaterThan(1_700_000_000);
    // Y no manda nada que la API no haya firmado (ni un secreto).
    expect(Object.keys(sent[0]!).sort()).toEqual(
      ["allowed_formats", "api_key", "file", "folder", "signature", "timestamp", "url"].sort(),
    );

    // Fotos sembradas (el arnes no puede poblar el Cloudinary falso): la 1 con texto, la 2 sin texto.
    await seedImages(db, A.id, propertyId, ["Frente de la casa", null]);
    await page.goto(
      `${smartpropUrl}/panel/propiedades/${propertyId}/editar?publicacion=${listing.id}&paso=3`,
    );
    await expect(page.getByRole("listitem").filter({ hasText: "Foto 2" }).first()).toBeVisible();
    await expect(page.getByText("Portada", { exact: true })).toHaveCount(1);

    // Orden: la foto 2 pasa a ser la portada (y no tiene texto alternativo).
    await page.getByRole("button", { name: "Mover Foto 2 antes" }).click();
    await expect
      .poll(async () =>
        (
          await db.rows<{ cloudinaryId: string }>(
            `SELECT "cloudinaryId" FROM "PropertyMedia" WHERE "propertyId" = $1 ORDER BY "position"`,
            [propertyId],
          )
        ).map((row) => row.cloudinaryId.split("/").pop()),
      )
      .toEqual(["e2e_1", "e2e_0"]);

    // Publicar: falta el texto alternativo de la portada (COVER_ALT_REQUIRED), marcado junto a las fotos.
    await page.getByRole("button", { name: "Publicar" }).click();
    const box = page.getByRole("alert").filter({ hasText: "Para publicar" });
    await expect(box).toContainText("Para publicar falta 1 dato:");
    await expect(box).toContainText("La foto de portada necesita texto alternativo");
    expect(
      (
        await db.one<{ status: string }>(`SELECT "status" FROM "Listing" WHERE "id" = $1`, [
          listing.id,
        ])
      ).status,
    ).toBe("draft");

    // Se completa el texto de la portada y se publica.
    const cover = page
      .getByRole("listitem")
      .filter({ has: page.getByText("Portada", { exact: true }) });
    await cover
      .getByLabel(/Texto alternativo \(Español\) · obligatorio/)
      .fill("Living con luz natural");
    await cover.getByRole("button", { name: "Guardar texto" }).click();
    await expect(cover.getByText("Guardamos el texto alternativo.")).toBeVisible();
    await page.getByRole("button", { name: "Publicar", exact: true }).click();
    await expect(page.getByText("La publicación quedó publicada.")).toBeVisible();
    await expect(page.getByText("Publicada", { exact: true }).first()).toBeVisible();

    const published = await db.one<{ status: string; publishedAt: Date | null }>(
      `SELECT "status", "publishedAt" FROM "Listing" WHERE "id" = $1`,
      [listing.id],
    );
    expect(published.status).toBe("published");
    expect(published.publishedAt).not.toBeNull();
    const history = await db.rows<{ fromStatus: string | null; toStatus: string }>(
      `SELECT "fromStatus", "toStatus" FROM "ListingStatusHistory" WHERE "listingId" = $1 ORDER BY "createdAt"`,
      [listing.id],
    );
    expect(history.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, "draft"],
      ["draft", "published"],
    ]);
    expect(
      await db.count(`SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2`, [
        A.id,
        listing.id,
      ]),
    ).toBeGreaterThanOrEqual(2);
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-02 · P2 · la lista muestra la publicación con filtros y las columnas Visitas 30d (M6-05) y Leads (M5-05)", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    const row = rowOf(page, TITLE);
    await expect(row).toContainText("Venta");
    await expect(row).toContainText("USD 145.000");
    await expect(row).toContainText("Publicada");
    // M5-05: "Leads" enlaza a la bandeja filtrada por esta publicación. "Visitas 30d" (M6-05) y el número de leads vienen de `visits30d` y `leadCount` de la API.
    await expect(page.getByRole("columnheader", { name: "Visitas 30d" })).toHaveCount(1);
    await expect(page.getByRole("columnheader", { name: "Leads" })).toHaveCount(1);
    await expect(row.getByRole("link", { name: /^Ver \d+ leads? de / })).toHaveAttribute(
      "href",
      /\/panel\/leads\?publicacion=[0-9a-f-]{36}$/,
    );

    // Filtros en la URL: por estado y por texto.
    await page.getByLabel("Buscar").fill(UNIQUE);
    await page.getByLabel("Estado", { exact: true }).selectOption("draft");
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(/status=draft/);
    await expect(page.getByText("No hay propiedades con esos filtros")).toBeVisible();
    await page.getByLabel("Estado", { exact: true }).selectOption("published");
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(rowOf(page, TITLE)).toBeVisible();
    await page.getByRole("link", { name: "Quitar filtros" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/propiedades`);
  });

  test("E2E-02 · L02 · D10/D22 · el agente pausa y reactiva pero no ve cerrar ni eliminar; la API le responde 403 y no cambia nada", async ({
    page,
    world,
    db,
    api,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    await signIn(page, smartpropUrl, world, A.agent!);
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    const row = rowOf(page, TITLE);

    await expect(row.getByRole("button", { name: `Pausar: ${TITLE}` })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Marcar (vendida|alquilada)/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Eliminar borrador/ })).toHaveCount(0);

    await row.getByRole("button", { name: `Pausar: ${TITLE}` }).click();
    await expect(row.getByText("Pausada", { exact: true })).toBeVisible();
    const listingId = (
      await db.one<{ id: string }>(
        `SELECT l."id" FROM "Listing" l JOIN "ListingTranslation" t ON t."listingId" = l."id" WHERE t."title" = $1`,
        [TITLE],
      )
    ).id;
    expect(
      (
        await db.one<{ status: string }>(`SELECT "status" FROM "Listing" WHERE "id" = $1`, [
          listingId,
        ])
      ).status,
    ).toBe("paused");

    await row.getByRole("button", { name: `Reactivar: ${TITLE}` }).click();
    await expect(row.getByText("Publicada", { exact: true })).toBeVisible();

    // Aunque alguien fuerce la accion, la API decide: 403 y el estado no cambia.
    const token = await loginAs(api, world, A.agent!);
    const forced = await api.post(`/api/v1/listings/${listingId}/transition`, {
      token,
      data: { to: "closed", reason: "sold" },
    });
    expectFail(forced, 403, "FORBIDDEN");
    const del = await api.call("DELETE", `/api/v1/listings/${listingId}`, { token });
    expect(del.status).toBe(403);
    expect(
      (
        await db.one<{ status: string }>(`SELECT "status" FROM "Listing" WHERE "id" = $1`, [
          listingId,
        ])
      ).status,
    ).toBe("published");
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-02 · P2/P3 · duplicar crea un borrador editable sin fotos y eliminarlo pide confirmación", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A } = world.tenants;
    await signIn(page, smartpropUrl, world, A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    const originalId = (
      await db.one<{ id: string }>(
        `SELECT p."id" FROM "Property" p JOIN "Listing" l ON l."propertyId" = p."id"
       JOIN "ListingTranslation" t ON t."listingId" = l."id" WHERE t."title" = $1 AND l."status" = 'published'`,
        [TITLE],
      )
    ).id;

    await rowOf(page, TITLE)
      .getByRole("button", { name: `Duplicar: ${TITLE}` })
      .click();
    await expect(page).toHaveURL(new RegExp(`/propiedades/${ID.source}/editar$`));
    const copyId = ID.exec(page.url())?.[0] ?? "";
    expect(copyId).not.toBe(originalId);
    await expect(page.getByRole("heading", { name: "Editar propiedad" })).toBeVisible();
    await expect(page.getByLabel("Dirección", { exact: true })).toHaveValue("San Martín 120");

    const copy = await db.one<{ photos: string; drafts: string }>(
      `SELECT (SELECT count(*) FROM "PropertyMedia" WHERE "propertyId" = $1)::text AS photos,
              (SELECT count(*) FROM "Listing" WHERE "propertyId" = $1 AND "status" = 'draft')::text AS drafts`,
      [copyId],
    );
    expect(copy).toEqual({ photos: "0", drafts: "1" });

    // Eliminar el borrador de la copia: confirmacion y, si se cancela, no pasa nada.
    await page.goto(`${smartpropUrl}/panel/propiedades`);
    await expect(page.getByRole("button", { name: /^Eliminar borrador/ })).toHaveCount(1);
    await page.getByRole("button", { name: /^Eliminar borrador/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("¿Eliminar el borrador");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toBeHidden();
    expect(await db.count(`SELECT 1 FROM "Listing" WHERE "propertyId" = $1`, [copyId])).toBe(1);

    await page.getByRole("button", { name: /^Eliminar borrador/ }).click();
    await dialog.getByRole("button", { name: "Sí, eliminar" }).click();
    await expect(page.getByRole("button", { name: /^Eliminar borrador/ })).toHaveCount(0);
    expect(await db.count(`SELECT 1 FROM "Listing" WHERE "propertyId" = $1`, [copyId])).toBe(0);
  });

  test("E2E-02 · L02 · cerrar pide confirmación, es definitivo y reabrir responde 409 LISTING_CLOSED", async ({
    page,
    world,
    db,
    api,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const beforeB = await db.fingerprint(B.id);
    await signIn(page, smartpropUrl, world, A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    const row = rowOf(page, TITLE);
    const listingId = (
      await db.one<{ id: string }>(
        `SELECT l."id" FROM "Listing" l JOIN "ListingTranslation" t ON t."listingId" = l."id" WHERE t."title" = $1`,
        [TITLE],
      )
    ).id;

    await row.getByRole("button", { name: `Marcar vendida: ${TITLE}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(`¿Marcar "${TITLE}" como vendida?`);
    await expect(dialog).toContainText("No se puede volver a abrir");
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(row.getByText("Publicada", { exact: true })).toBeVisible();
    expect(
      (
        await db.one<{ status: string }>(`SELECT "status" FROM "Listing" WHERE "id" = $1`, [
          listingId,
        ])
      ).status,
    ).toBe("published");

    await row.getByRole("button", { name: `Marcar vendida: ${TITLE}` }).click();
    await dialog.getByRole("button", { name: "Sí, marcar vendida" }).click();
    await expect(row.getByText("Vendida", { exact: true })).toBeVisible();
    await expect(row.getByText(/días en el mercado/)).toBeVisible();
    // Cerrada: sin acciones de estado (solo editar y duplicar).
    await expect(
      row.getByRole("button", { name: /^(Pausar|Reactivar|Publicar|Marcar)/ }),
    ).toHaveCount(0);

    const closed = await db.one<{ status: string; closedReason: string }>(
      `SELECT "status", "closedReason" FROM "Listing" WHERE "id" = $1`,
      [listingId],
    );
    expect(closed).toEqual({ status: "closed", closedReason: "sold" });

    const token = await loginAs(api, world, A.owner);
    const reopen = await api.post(`/api/v1/listings/${listingId}/transition`, {
      token,
      data: { to: "published" },
    });
    expectFail(reopen, 409, "LISTING_CLOSED");
    expect(
      (
        await db.one<{ status: string }>(`SELECT "status" FROM "Listing" WHERE "id" = $1`, [
          listingId,
        ])
      ).status,
    ).toBe("closed");

    // El editor de una publicacion cerrada es de solo lectura.
    await row.getByRole("link", { name: `Editar: ${TITLE}` }).click();
    await page.getByRole("button", { name: /^2 · / }).click();
    await expect(
      page.getByText(/Esta publicación está cerrada y no se puede reabrir/),
    ).toBeVisible();
    await expect(page.getByLabel("Precio", { exact: true })).toBeDisabled();
    expect(await db.fingerprint(B.id)).toBe(beforeB);
  });

  test("E2E-02 · P2 · paginación: 20 por página, los filtros se conservan y se navega con enlaces", async ({
    page,
    world,
    api,
    smartpropUrl,
  }) => {
    test.setTimeout(120_000);
    const { C } = world.tenants;
    const token = await loginAs(api, world, C.owner);
    const typeId = await casaTypeId(api, token);
    for (let n = 1; n <= 21; n += 1) {
      const property = await api.post("/api/v1/properties", {
        token,
        data: { propertyTypeId: typeId, address: `Calle ${String(n)} 100` },
      });
      expect(property.status, JSON.stringify(property.body)).toBe(201);
      const propertyId = (envelope(property).data as { id: string }).id;
      const listing = await api.post("/api/v1/listings", {
        token,
        data: {
          propertyId,
          operation: "sale",
          priceCurrency: "USD",
          translations: [
            { locale: "es", title: `Lote paginado ${String(n).padStart(2, "0")}`, description: "" },
          ],
        },
      });
      expect(listing.status, JSON.stringify(listing.body)).toBe(201);
    }

    await signIn(page, smartpropUrl, world, C.owner);
    await page.goto(`${smartpropUrl}/panel/propiedades`);
    await expect(page.getByRole("row")).toHaveCount(21); // 20 filas + encabezado
    await expect(page.getByText("Página 1 de 2")).toBeVisible();
    await expect(page.getByRole("link", { name: "Anterior" })).toHaveCount(0);

    await page.getByRole("link", { name: "Siguiente" }).click();
    await expect(page).toHaveURL(/pagina=2/);
    await expect(page.getByText("Página 2 de 2")).toBeVisible();
    await expect(page.getByRole("row")).toHaveCount(3); // 2 filas (22 en total) + encabezado
    await expect(page.getByRole("link", { name: "Siguiente" })).toHaveCount(0);
    await page.getByRole("link", { name: "Anterior" }).click();
    await expect(page.getByText("Página 1 de 2")).toBeVisible();
  });

  test("E2E-02 · SEC · un inmueble de otro tenant se muestra como no encontrado (404 de la API) y la lista no lo muestra", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const foreign = (
      await db.one<{ id: string }>(`SELECT "id" FROM "Property" WHERE "tenantId" = $1 LIMIT 1`, [
        A.id,
      ])
    ).id;
    await signIn(page, smartpropUrl, world, B.owner);
    // La pagina de "no encontrado" (el estado HTTP es 200 porque la respuesta ya se estaba enviando por partes).
    await page.goto(`${smartpropUrl}/panel/propiedades/${foreign}/editar`);
    await expect(
      page.getByRole("heading", { name: "No encontramos esta propiedad" }),
    ).toBeVisible();
    await expect(page.getByLabel("Dirección", { exact: true })).toHaveCount(0);
    await expect(page.getByText("San Martín 120")).toHaveCount(0);

    await page.goto(`${smartpropUrl}/panel/propiedades/no-es-un-id/editar`);
    await expect(
      page.getByRole("heading", { name: "No encontramos esta propiedad" }),
    ).toBeVisible();

    await page.goto(`${smartpropUrl}/panel/propiedades`);
    await expect(page.getByText(TITLE)).toHaveCount(0);
  });

  test("E2E-02 · P3 · accesible por teclado, axe sin errores graves y sin desborde en móvil", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openWizard(page, `${smartpropUrl}/panel/propiedades/nueva`);

    // Foco visible y orden de tabulacion: salta al contenido y llega al primer campo del formulario.
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Saltar al contenido" })).toBeFocused();
    const skipOutline = await page
      .getByRole("link", { name: "Saltar al contenido" })
      .evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(skipOutline).not.toBe("none");
    const address = page.getByLabel("Dirección", { exact: true });
    await address.focus();
    expect(await address.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
    // El combobox de localidad responde al teclado.
    await page.getByRole("combobox", { name: "Localidad" }).fill("Crespo");
    await expect(page.getByRole("option", { name: /Crespo/ }).first()).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Localidad" })).toHaveValue(/Crespo/);

    expect(await seriousViolations(page)).toEqual([]);
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await hasHorizontalOverflow(page)).toBe(false);

    await page.goto(`${smartpropUrl}/panel/propiedades`);
    expect(await hasHorizontalOverflow(page)).toBe(false);
    expect(await seriousViolations(page)).toEqual([]);
  });

  test("E2E-02 · L12 · panel bloqueado por falta de pago: solo la pantalla de pago; pago vencido: aviso y la lista sigue", async ({
    page,
    world,
    api,
    smartpropUrl,
  }) => {
    const { blocked, pastDue } = world.tenants;
    await signIn(page, smartpropUrl, world, blocked.owner);
    await page.goto(`${smartpropUrl}/panel/propiedades`);
    await expect(page.getByRole("heading", { name: "Tu suscripción está vencida" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Propiedades", level: 1 })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Propiedades" })).toHaveCount(0);
    // La API tambien lo decide: 403 SUBSCRIPTION_BLOCKED.
    const token = await loginAs(api, world, blocked.owner);
    expectFail(await api.get("/api/v1/listings", { token }), 403, "SUBSCRIPTION_BLOCKED");

    await page.context().clearCookies();
    await signIn(page, smartpropUrl, world, pastDue.owner);
    await page.goto(`${smartpropUrl}/panel/propiedades`);
    await expect(page.getByText(/No pudimos cobrar tu suscripción/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Propiedades", level: 1 })).toBeVisible();
  });
});
