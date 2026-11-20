import type { Page } from "@playwright/test";
import { exclusiveWorker, expect, test } from "../fixtures";
import { envelope, type Api } from "../support/api";
import { inspectFake, routeToFake, type Inspect } from "../support/cloudinary";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { expectFail, loginAs } from "../support/catalog";
import type { TestDb } from "../support/db";
import {
  createDraft,
  createPublishable,
  inventoryFingerprint,
  PNG_1X1,
  publish,
  setLicense,
  signPhoto,
  uploadToFake,
} from "../support/inventory";
import { openHydrated, submitLogin } from "../support/ui";
import type { World } from "../support/world";

/**
 * E2E-02 · fotos (M3-04, M3-06) de punta a punta SIN servicios reales: el navegador sube a Cloudinary con la firma
 * de la API; la subida (URL fija `https://api.cloudinary.com`, que el panel no puede cambiar) se reenvia al
 * Cloudinary FALSO del servidor de fakes (`infra/fakes`, por HTTP), que valida la firma, la carpeta y los formatos
 * como la cuenta real; despues la API registra la foto verificandola contra ese mismo fake (Admin API) y el panel
 * la muestra en P3.
 *
 * Verifica que lo que viaja es EXACTAMENTE lo firmado (`folder`, `allowed_formats`, `timestamp`, `api_key`), que
 * cambiar cualquiera de esos campos invalida la subida, que el secreto de la cuenta no llega al navegador y que
 * un tenant no puede registrar archivos de otra carpeta ni de otro tenant. Escribe en B (su inmueble y su foto,
 * para el cruce): proyecto `catalogo`. Serial: las pruebas comparten el contador `rejected` del fake.
 */
test.describe.configure({ mode: "serial" });
exclusiveWorker();

const UNIQUE = Date.now().toString(36);

async function signIn(page: Page, smartpropUrl: string, world: World, email: string) {
  await submitLogin(page, smartpropUrl, email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

async function openStep3(
  page: Page,
  smartpropUrl: string,
  ids: { propertyId: string; listingId: string },
) {
  await openHydrated(
    page,
    `${smartpropUrl}/panel/propiedades/${ids.propertyId}/editar?publicacion=${ids.listingId}&paso=3`,
  );
  await expect(page.getByLabel(/Elegí archivos/)).toBeVisible();
  // El selector de archivos se hidrata aparte: un archivo elegido antes de eso no dispara la subida.
  await page.waitForFunction(() => {
    const input = document.querySelector("#m-files");
    return input !== null && Object.keys(input).some((key) => key.startsWith("__reactProps$"));
  });
}

const png = (name: string) => ({ name, mimeType: "image/png", buffer: PNG_1X1 });

async function seedB(api: Api, world: World, db: TestDb) {
  await setLicense(db, world.tenants.B.id);
  const token = await loginAs(api, world, world.tenants.B.owner);
  const draft = await createPublishable(api, token, { title: `Casa de B ${UNIQUE} con fotos` });
  await publish(api, token, draft.listingId);
  return { draft, token };
}

test.beforeEach(async ({ db, world }) => {
  await setLicense(db, world.tenants.A.id);
});

test.describe("E2E-02 · fotos de punta a punta (Cloudinary falso por HTTP)", () => {
  test("E2E-02 · fotos · camino feliz: el navegador sube lo firmado al Cloudinary falso, la API registra y verifica, P3 muestra las fotos, se ordenan, se escribe el texto alternativo y se publica", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const b = await seedB(api, world, db);
    const bBefore = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const owner = await loginAs(api, world, A.owner);
    const draft = await createDraft(api, owner, { title: `Casa fotos ${UNIQUE} con galería` });
    const folder = `smartprop/${A.id}/properties/${draft.propertyId}`;
    const before = await inspectFake();

    const sent = await routeToFake(page);
    await signIn(page, smartpropUrl, world, A.owner.email);
    await openStep3(page, smartpropUrl, draft);
    await page.setInputFiles("#m-files", [png("frente.png"), png("cocina.png")]);
    await expect(page.getByRole("listitem").filter({ hasText: "Foto 2" }).first()).toBeVisible();
    await expect(page.getByText("Portada", { exact: true })).toHaveCount(1);

    // 1) Lo que el navegador mando es exactamente lo que la API firmo; ni un secreto ni un campo de mas.
    expect(sent).toHaveLength(2);
    for (const request of sent) {
      expect(request).toMatchObject({
        url: expect.stringMatching(/^https:\/\/api\.cloudinary\.com\/v1_1\/[^/]+\/image\/upload$/),
        folder,
        allowed_formats: "jpg,png,webp",
      });
      expect(request.signature).toMatch(/^[0-9a-f]{40}$/);
      expect(request.api_key).toBeTruthy();
      expect(Number(request.timestamp)).toBeGreaterThan(1_700_000_000);
      expect(Object.keys(request).sort()).toEqual(
        ["allowed_formats", "api_key", "folder", "signature", "timestamp", "url"].sort(),
      );
      expect(JSON.stringify(request)).not.toContain("test-cloudinary-api-secret");
    }

    // 2) El Cloudinary falso aceptó las dos subidas (firma, carpeta y formato validos), sin rechazos.
    const after = await inspectFake();
    const mine = after.uploads.filter((upload) => upload.folder === folder);
    expect(mine).toHaveLength(2);
    expect(mine.every((upload) => upload.format === "png")).toBe(true);
    expect(mine.every((upload) => upload.public_id.startsWith(`${folder}/`))).toBe(true);
    expect(after.rejected.length).toBe(before.rejected.length);

    // 3) La API registro (y verifico contra el fake): dos filas en el inmueble de A, en orden, sin texto alternativo.
    const rows = await db.rows<{
      cloudinaryId: string;
      position: number;
      tenantId: string;
      altByLocale: unknown;
    }>(
      `SELECT "cloudinaryId","position","tenantId","altByLocale" FROM "PropertyMedia" WHERE "propertyId" = $1 ORDER BY "position"`,
      [draft.propertyId],
    );
    expect(rows.map((row) => row.position)).toEqual([0, 1]);
    expect(rows.every((row) => row.tenantId === A.id)).toBe(true);
    expect(new Set(rows.map((row) => row.cloudinaryId))).toEqual(
      new Set(mine.map((u) => u.public_id)),
    );
    expect(rows.every((row) => JSON.stringify(row.altByLocale) === "{}")).toBe(true);

    // 4) Publicar sin el texto de la portada falla en la pantalla; con el texto, publica.
    await page.getByRole("button", { name: "Mover Foto 2 antes" }).click();
    await expect
      .poll(async () =>
        (
          await db.rows<{ cloudinaryId: string }>(
            `SELECT "cloudinaryId" FROM "PropertyMedia" WHERE "propertyId" = $1 ORDER BY "position"`,
            [draft.propertyId],
          )
        ).map((row) => row.cloudinaryId),
      )
      .toEqual([rows[1]!.cloudinaryId, rows[0]!.cloudinaryId]);
    await page.getByRole("button", { name: "Publicar" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Para publicar" })).toContainText(
      "La foto de portada necesita texto alternativo",
    );
    const cover = page
      .getByRole("listitem")
      .filter({ has: page.getByText("Portada", { exact: true }) });
    await cover
      .getByLabel(/Texto alternativo \(Español\) · obligatorio/)
      .fill("Living con luz natural");
    await cover.getByRole("button", { name: "Guardar texto" }).click();
    await expect(cover.getByText("Guardamos el texto alternativo.")).toBeVisible();
    await page.getByRole("button", { name: "Publicar", exact: true }).click();
    // El aviso de exito es transitorio (la pagina se refresca al publicar): se espera el estado, que es lo que queda.
    await expect(page.getByText("Publicada", { exact: true }).first()).toBeVisible();
    expect(
      (
        await db.one<{ status: string }>(`SELECT "status" FROM "Listing" WHERE "id" = $1`, [
          draft.listingId,
        ])
      ).status,
    ).toBe("published");

    // 5) Borrar una foto (con confirmacion) la quita del inmueble Y de Cloudinary, y el orden queda compacto.
    await page.getByRole("button", { name: "Borrar Foto 2" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sí, borrar" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Foto 2" })).toHaveCount(0);
    const remaining = await db.rows<{ cloudinaryId: string; position: number }>(
      `SELECT "cloudinaryId","position" FROM "PropertyMedia" WHERE "propertyId" = $1 ORDER BY "position"`,
      [draft.propertyId],
    );
    expect(remaining).toEqual([{ cloudinaryId: rows[1]!.cloudinaryId, position: 0 }]);
    await expect
      .poll(async () => (await inspectFake()).destroyed.map((d) => d.public_id))
      .toContain(rows[0]!.cloudinaryId);

    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(bBefore);
  });

  test("E2E-02 · fotos · SEC · la firma ata carpeta, formatos, clave y tipo: alterar cualquiera la invalida; el secreto de la cuenta nunca llega al navegador", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const b = await seedB(api, world, db);
    const bBefore = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const owner = await loginAs(api, world, A.owner);
    const draft = await createDraft(api, owner);
    const folder = `smartprop/${A.id}/properties/${draft.propertyId}`;

    const rawSign = await api.post(`/api/v1/properties/${draft.propertyId}/media/sign`, {
      token: owner,
      data: { type: "image", contentType: "image/png", sizeBytes: PNG_1X1.length },
    });
    expect(rawSign.status).toBe(200);
    expect(JSON.stringify(rawSign.body)).not.toContain("test-cloudinary-api-secret");
    const signed = await signPhoto(api, owner, draft.propertyId);
    expect(signed).toMatchObject({ folder, allowedFormats: "jpg,png,webp", resourceType: "image" });

    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(16)]);
    const before = await inspectFake();
    const attempts: [
      string,
      () => Promise<{ status: number; body: Record<string, unknown> }>,
      number,
    ][] = [
      [
        "carpeta de otro tenant",
        () =>
          uploadToFake(
            signed,
            { bytes: PNG_1X1, type: "image/png" },
            { folder: `smartprop/${B.id}/properties/${b.draft.propertyId}` },
          ),
        401,
      ],
      [
        "carpeta de otro inmueble del mismo tenant",
        () =>
          uploadToFake(
            signed,
            { bytes: PNG_1X1, type: "image/png" },
            { folder: `smartprop/${A.id}/properties/00000000-0000-4000-8000-000000000000` },
          ),
        401,
      ],
      [
        "sin carpeta",
        () => uploadToFake(signed, { bytes: PNG_1X1, type: "image/png" }, { folder: "" }),
        401,
      ],
      [
        "formatos permitidos ampliados",
        () =>
          uploadToFake(
            signed,
            { bytes: PNG_1X1, type: "image/png" },
            { allowed_formats: "jpg,png,webp,gif" },
          ),
        401,
      ],
      [
        "formatos permitidos quitados",
        () => uploadToFake(signed, { bytes: PNG_1X1, type: "image/png" }, { allowed_formats: "" }),
        401,
      ],
      [
        "firma de otra subida",
        () =>
          uploadToFake(
            signed,
            { bytes: PNG_1X1, type: "image/png" },
            { signature: "0".repeat(40) },
          ),
        401,
      ],
      [
        "marca de tiempo alterada",
        () =>
          uploadToFake(
            signed,
            { bytes: PNG_1X1, type: "image/png" },
            { timestamp: String(signed.timestamp + 1) },
          ),
        401,
      ],
      [
        "clave de otra cuenta",
        () => uploadToFake(signed, { bytes: PNG_1X1, type: "image/png" }, { api_key: "999" }),
        401,
      ],
      [
        "id publico elegido por el cliente (no firmado)",
        () =>
          uploadToFake(
            signed,
            { bytes: PNG_1X1, type: "image/png" },
            { public_id: `smartprop/${B.id}/robada` },
          ),
        401,
      ],
      [
        "formato no permitido (gif) con firma valida",
        () => uploadToFake(signed, { bytes: gif, type: "image/gif" }),
        400,
      ],
    ];
    for (const [name, attempt, status] of attempts) {
      const result = await attempt();
      expect(result.status, `${name}: ${JSON.stringify(result.body)}`).toBe(status);
    }
    const after = await inspectFake();
    expect(after.rejected.length - before.rejected.length).toBe(attempts.length);
    // Ninguno de los intentos dejo un archivo en Cloudinary: ni en la carpeta de este inmueble ni con el id publico que
    // el cliente quiso elegir. Se mira SOLO eso: el fake es compartido y otras pruebas (que corren en paralelo, con sus
    // propias fotos validas) suben archivos en sus carpetas (intermitencia de M4-05: contar todas las subidas fallaba).
    const mine = (inspect: Inspect) =>
      inspect.uploads.filter((u) => u.folder === folder || u.public_id.includes("robada"));
    expect(mine(after).length).toBe(mine(before).length);

    // Y la firma legitima sigue funcionando (el fake no rechaza por rechazar).
    const ok = await uploadToFake(signed, { bytes: PNG_1X1, type: "image/png" });
    expect(ok.status).toBe(200);
    expect(String(ok.body.public_id).startsWith(`${folder}/`)).toBe(true);

    // La API tambien valida lo que firma: formato, tipo y tamano.
    const sign = (data: Record<string, unknown>) =>
      api.post(`/api/v1/properties/${draft.propertyId}/media/sign`, { token: owner, data });
    expectFail(await sign({ type: "image", contentType: "image/gif", sizeBytes: 100 }), 422);
    expectFail(await sign({ type: "image", contentType: "video/mp4", sizeBytes: 100 }), 422);
    expectFail(
      await sign({ type: "image", contentType: "image/png", sizeBytes: 50 * 1024 * 1024 }),
      422,
    );
    expectFail(await sign({ type: "image", contentType: "image/png", sizeBytes: 0 }), 422);
    // Un inmueble de otro tenant no se firma: 404 igual al de un inmueble que no existe.
    const foreign = await api.post(`/api/v1/properties/${b.draft.propertyId}/media/sign`, {
      token: owner,
      data: { type: "image", contentType: "image/png", sizeBytes: 100 },
    });
    const absent = await api.post(
      `/api/v1/properties/00000000-0000-4000-8000-000000000000/media/sign`,
      {
        token: owner,
        data: { type: "image", contentType: "image/png", sizeBytes: 100 },
      },
    );
    expectFail(foreign, 404);
    expect(foreign.body).toEqual(absent.body);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(bBefore);
  });

  test("E2E-02 · fotos · SEC · registrar: solo archivos de la carpeta de ESTE inmueble que existan en Cloudinary (422), nunca de otro inmueble, otro tenant ni inventados; nada cambia en B", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    const b = await seedB(api, world, db);
    const bBefore = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const bPhoto = (
      await db.one<{ cloudinaryId: string }>(
        `SELECT "cloudinaryId" FROM "PropertyMedia" WHERE "propertyId" = $1 LIMIT 1`,
        [b.draft.propertyId],
      )
    ).cloudinaryId;
    const owner = await loginAs(api, world, A.owner);
    const one = await createDraft(api, owner);
    const two = await createDraft(api, owner, { address: "Belgrano 450" });

    // Un archivo real de A en el inmueble `two` (legitimo en SU carpeta).
    const signedTwo = await signPhoto(api, owner, two.propertyId);
    const uploadedTwo = await uploadToFake(signedTwo, { bytes: PNG_1X1, type: "image/png" });
    const twoId = String(uploadedTwo.body.public_id);

    const register = (propertyId: string, cloudinaryId: string) =>
      api.post(`/api/v1/properties/${propertyId}/media`, {
        token: owner,
        data: { type: "image", cloudinaryId },
      });
    const mediaCount = (propertyId: string) =>
      db.count(`SELECT 1 FROM "PropertyMedia" WHERE "propertyId" = $1`, [propertyId]);

    // Del otro inmueble del MISMO tenant: la carpeta no es la de este inmueble.
    expectFail(await register(one.propertyId, twoId), 422);
    // De otro tenant (el archivo de B existe de verdad en el fake): no es de la carpeta de A.
    expectFail(await register(one.propertyId, bPhoto), 422);
    // Con el prefijo correcto pero inexistente en Cloudinary: "no encontramos el archivo".
    const missing = await register(
      one.propertyId,
      `smartprop/${A.id}/properties/${one.propertyId}/nunca_subido`,
    );
    expectFail(missing, 422);
    expect(JSON.stringify(envelope(missing).errors)).toContain("No encontramos el archivo subido");
    // Recorrido de carpetas y caracteres fuera del formato permitido.
    expectFail(
      await register(one.propertyId, `smartprop/${A.id}/properties/${one.propertyId}/../x`),
      422,
    );
    expect(await mediaCount(one.propertyId)).toBe(0);

    // El legitimo se registra una vez; repetirlo da 409 y no duplica.
    expect((await register(two.propertyId, twoId)).status).toBe(201);
    expectFail(await register(two.propertyId, twoId), 409, "CONFLICT");
    expect(await mediaCount(two.propertyId)).toBe(1);
    // B no puede registrar el archivo de A en su inmueble ni en el de A (404 del inmueble ajeno).
    const bRegister = (propertyId: string, cloudinaryId: string) =>
      api.post(`/api/v1/properties/${propertyId}/media`, {
        token: b.token,
        data: { type: "image", cloudinaryId },
      });
    expectFail(await bRegister(b.draft.propertyId, twoId), 422);
    expectFail(await bRegister(two.propertyId, twoId), 404);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(bBefore);
  });

  test("E2E-02 · fotos · P2/P3 · accesibilidad (axe sin errores graves) y sin desborde en móvil con fotos cargadas", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const b = await seedB(api, world, db);
    const bBefore = await inventoryFingerprint(db, B.id, [b.draft.propertyId]);
    const owner = await loginAs(api, world, A.owner);
    const draft = await createPublishable(api, owner, { title: `Casa axe ${UNIQUE} con galería` });
    await publish(api, owner, draft.listingId);

    await routeToFake(page);
    await signIn(page, smartpropUrl, world, A.owner.email);
    // P3 paso 3 (con foto y su formulario de texto alternativo), P3 paso 1 y 2 de una publicada.
    await openStep3(page, smartpropUrl, draft);
    await expect(page.getByText("Portada", { exact: true })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    for (const step of [1, 2]) {
      await openHydrated(
        page,
        `${smartpropUrl}/panel/propiedades/${draft.propertyId}/editar?publicacion=${draft.listingId}&paso=${String(step)}`,
      );
      expect(await seriousViolations(page), `P3 paso ${String(step)}`).toEqual([]);
    }
    // P2 con filas (publicada, acciones por fila).
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    await expect(page.getByRole("link", { name: draft.title, exact: true })).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);

    await page.setViewportSize({ width: 375, height: 812 });
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await openStep3(page, smartpropUrl, draft);
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await openHydrated(
      page,
      `${smartpropUrl}/panel/propiedades/${draft.propertyId}/editar?publicacion=${draft.listingId}&paso=2`,
    );
    expect(await hasHorizontalOverflow(page)).toBe(false);
    expect(await inventoryFingerprint(db, B.id, [b.draft.propertyId])).toBe(bBefore);
  });
});
