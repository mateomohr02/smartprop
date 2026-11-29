import type { APIRequestContext } from "@playwright/test";
import { URLS } from "../environment";
import { exclusiveWorker, expect, test } from "../fixtures";
import { loginAs } from "../support/catalog";
import { setLicense, transition } from "../support/inventory";
import {
  detailUrl,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
  type SeededListing,
} from "../support/site";
import { waitForQuietSite } from "../support/revalidation-ledger";

/**
 * E2E-02 · FUN-05 y FUN-06 (parte sitio) · L02 y L08 de punta a punta: la API real encola el trabajo `revalidate` en
 * el outbox, el worker (la misma pasada `runOnce`, reloj inyectado) llama al `/api/revalidate` del SITIO REAL de cada
 * tenant (`worker.revalidator.forwardTo`, con el Bearer y la `Idempotency-Key` del trabajo) y la siguiente visita
 * muestra el cambio:
 *  - precio nuevo visible en el sitio (y en < 1 minuto, FUN-06);
 *  - pausada: 404 y fuera del sitemap; reactivada: 200 de nuevo;
 *  - cerrada: 410 con SOLO el aviso, fuera del sitemap y del listado.
 * Y el aislamiento: ninguna llamada de A lleva tags ni secreto de B, y el sitio de B no cambia.
 *
 * Serial y con el worker en exclusiva (ver `exclusiveWorker`).
 */
test.describe.configure({ mode: "serial" });
exclusiveWorker();

test.beforeAll(({ worker, world }) => {
  const { A, B } = world.tenants;
  worker.revalidator.forwardTo({
    [A.domain ?? ""]: URLS.siteA,
    [B.domain ?? ""]: URLS.siteB,
  });
});

test.afterAll(({ worker }) => {
  worker.revalidator.clearForwarding();
});

const fmt = (text: string) => text.replace(/\s/g, " ");

async function priceOnDetail(request: APIRequestContext, url: string): Promise<string> {
  const html = fmt(await (await request.get(url)).text());
  return /USD (\d{1,3}(?:\.\d{3})*)/.exec(html)?.[0] ?? "";
}

test("E2E-02 · FUN-06 · un cambio de precio se ve en el sitio tras el worker (< 1 min), solo en el tenant que cambio", async ({
  api,
  world,
  db,
  worker,
  request,
  page,
}) => {
  const { A, B } = world.tenants;
  const a = await seedListing({ api, world, db }, "A", { title: uniqueTitle("Casa precio A") });
  const b = await seedListing({ api, world, db }, "B", { title: uniqueTitle("Casa precio B") });
  // OJO: NO se corre el worker antes del tramo «sigue la pagina vieja». Cada `POST /api/revalidate` del worker agenda una SEGUNDA
  // invalidacion del sitio (`REVALIDATE_FOLLOW_UP_MS`, 4 s en esta corrida) que cae en cualquier momento de los segundos siguientes: si
  // cae entre la primera visita y la lectura posterior al cambio, el sitio muestra el precio nuevo sin que el worker lo haya pedido.
  // Los trabajos de la siembra quedan en el outbox y salen en la misma pasada que el del cambio de precio.
  // Lo mismo vale para las revalidaciones de ANTES de esta prueba (el proyecto anterior, otro proceso): se espera, por condicion, a que
  // no quede ninguna segunda invalidacion de A pendiente (support/revalidation-ledger.ts).
  await waitForQuietSite(siteUrlOf("A"));

  // Primera visita: la pagina se genera y queda en cache (ISR).
  expect(await priceOnDetail(request, detailUrl("A", a))).toBe("USD 145.000");
  const bHtmlBefore = await (await request.get(detailUrl("B", b))).text();

  // Cambia el precio por la API. Mientras el worker no corra, el sitio sigue sirviendo la pagina en cache.
  const owner = await loginAs(api, world, A.owner);
  const changedAt = Date.now();
  const put = await api.put(`/api/v1/listings/${a.listingId}`, {
    token: owner,
    data: { priceCurrency: "USD", priceAmount: 13_500_000, priceVisible: true },
  });
  expect(put.status).toBe(200);
  expect(await priceOnDetail(request, detailUrl("A", a))).toBe("USD 145.000");

  // El worker procesa el outbox: llama al /api/revalidate del sitio de A con sus tags y su secreto.
  const summary = await worker.runOnce({ tenantIds: [A.id] });
  expect(summary.failed).toBe(0);
  await expect
    .poll(() => priceOnDetail(request, detailUrl("A", a)), { timeout: 10_000 })
    .toBe("USD 135.000");
  expect(Date.now() - changedAt, "FUN-06: el precio nuevo se ve en menos de 1 minuto").toBeLessThan(
    60_000,
  );

  // En el listado y en las destacadas (mismas etiquetas) tambien.
  await stubExternalImages(page);
  await page.goto(`${siteUrlOf("A")}/propiedades`);
  const card = page.locator("article", { has: page.getByRole("link", { name: a.title }) });
  await expect(card).toContainText(/USD\s135\.000/);

  // Aislamiento: ninguna llamada de A lleva tags ni secreto de B, y el sitio de B ni se enteró.
  for (const call of worker.revalidator.callsForListing(a.listingId)) {
    expect(call.host).toBe(A.domain);
    expect(call.secret).toBe(A.revalidateSecret);
    expect(JSON.stringify(call.tags)).not.toContain(B.id);
  }
  expect(await (await request.get(detailUrl("B", b))).text()).toBe(bHtmlBefore);
  // El worker solo corre sobre A en este spec: B no recibe ninguna llamada por la publicacion de B de ESTA prueba (el
  // aislamiento de tags lo verifican las llamadas de A, que nunca llevan el id de B). Se filtra por la publicacion y no por
  // el host: el arnes del worker (`worker.revalidator`) vive lo que el proceso de Playwright, y un archivo anterior que
  // corrio el worker sobre B dejaria sus llamadas aca (intermitencia de M4-05: el reparto de archivos entre procesos cambio).
  expect(worker.revalidator.callsForListing(b.listingId)).toHaveLength(0);
});

test("E2E-02 · FUN-05 · L02: pausada → 404 y fuera del sitemap; reactivada → 200; cerrada → 410 con solo el aviso", async ({
  api,
  world,
  db,
  worker,
  request,
  page,
}) => {
  const { A, B } = world.tenants;
  await setLicense(db, A.id);
  const owner = await loginAs(api, world, A.owner);
  const listing: SeededListing = await seedListing({ api, world, db }, "A", {
    title: uniqueTitle("Casa estados"),
  });
  const b = await seedListing({ api, world, db }, "B", { title: uniqueTitle("Casa B estable") });
  const url = detailUrl("A", listing);
  const sitemapUrl = `${siteUrlOf("A")}/sitemap.xml`;
  const status = async () => (await request.get(url)).status();
  const inSitemap = async () =>
    (await (await request.get(sitemapUrl)).text()).includes(listing.slug);
  const inListing = async () =>
    (await (await request.get(`${siteUrlOf("A")}/propiedades`)).text()).includes(listing.title);

  // Publicada: 200, en el listado y en el sitemap.
  await worker.runOnce({ tenantIds: [A.id] });
  await expect.poll(status, { timeout: 10_000 }).toBe(200);
  expect(await inSitemap()).toBe(true);
  expect(await inListing()).toBe(true);

  // Pausada: 404 (indistinguible de una inexistente), fuera del sitemap y del listado.
  expect((await transition(api, owner, listing.listingId, { to: "paused" })).status).toBe(200);
  await worker.runOnce({ tenantIds: [A.id] });
  await expect.poll(status, { timeout: 10_000 }).toBe(404);
  const pausedHtml = await (await request.get(url)).text();
  const missingHtml = await (
    await request.get(`${siteUrlOf("A")}/venta/no-existe-${listing.slug}`)
  ).text();
  expect(pausedHtml.split(listing.slug).join("X")).toBe(
    missingHtml.split(`no-existe-${listing.slug}`).join("X"),
  );
  expect(await inSitemap()).toBe(false);
  expect(await inListing()).toBe(false);

  // Reactivada: vuelve a ser 200 en la MISMA URL.
  expect((await transition(api, owner, listing.listingId, { to: "published" })).status).toBe(200);
  await worker.runOnce({ tenantIds: [A.id] });
  await expect.poll(status, { timeout: 10_000 }).toBe(200);
  expect(await inSitemap()).toBe(true);

  // Cerrada (vendida): 410 con SOLO el aviso, fuera del sitemap y del listado. La compuerta del 410 recuerda "viva"
  // unos segundos: el cambio se ve en cuanto vence (espera por condicion, no por tiempo fijo).
  expect(
    (await transition(api, owner, listing.listingId, { to: "closed", reason: "sold" })).status,
  ).toBe(200);
  await worker.runOnce({ tenantIds: [A.id] });
  await expect.poll(status, { timeout: 20_000, intervals: [500] }).toBe(410);
  const gone = await request.get(url);
  const goneHtml = await gone.text();
  expect(goneHtml).toContain("Esta propiedad ya no está disponible");
  expect(goneHtml).not.toContain("<article"); // sin propiedades similares
  expect(goneHtml).not.toContain(listing.title);
  expect(goneHtml).not.toMatch(/vendid|sold/i); // el cuerpo no dice el motivo
  expect(gone.headers()["content-type"]).toContain("text/html");
  expect(await inSitemap()).toBe(false);
  expect(await inListing()).toBe(false);

  // El aviso se ve completo en el navegador, con el tema y la navegacion del tenant (S4).
  await stubExternalImages(page);
  const response = await page.goto(url);
  expect(response?.status()).toBe(410);
  await expect(
    page.getByRole("heading", { level: 1, name: "Esta propiedad ya no está disponible" }),
  ).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Inmobiliaria Alfa");
  await expect(page.getByRole("article")).toHaveCount(0);

  // Una cerrada no se reabre (RN-05): el sitio sigue en 410 aunque la API se lo pida.
  expect((await transition(api, owner, listing.listingId, { to: "published" })).status).toBe(409);
  await worker.runOnce({ tenantIds: [A.id] });
  expect(await status()).toBe(410);

  // B no cambio: su propiedad sigue en 200 y ninguna llamada de A llevo tags de B.
  expect((await request.get(detailUrl("B", b))).status()).toBe(200);
  for (const call of worker.revalidator.callsForListing(listing.listingId)) {
    expect(call.host).toBe(A.domain);
    expect(JSON.stringify(call.tags)).not.toContain(B.id);
  }
});

test("E2E-02 · L08 · si el sitio falla, el worker reintenta y el cambio se ve cuando el sitio responde", async ({
  api,
  world,
  db,
  worker,
  request,
}) => {
  const { A } = world.tenants;
  const owner = await loginAs(api, world, A.owner);
  const listing = await seedListing({ api, world, db }, "A", {
    title: uniqueTitle("Casa reintento"),
  });
  await worker.runOnce({ tenantIds: [A.id] });
  expect(await priceOnDetail(request, detailUrl("A", listing))).toBe("USD 145.000");

  worker.revalidator.failFor(listing.listingId, 1);
  expect(
    (
      await api.put(`/api/v1/listings/${listing.listingId}`, {
        token: owner,
        data: { priceCurrency: "USD", priceAmount: 12_000_000, priceVisible: true },
      })
    ).status,
  ).toBe(200);

  // Primera pasada: el sitio "falla" (503 simulado): no se invalida, el trabajo queda para reintentar.
  const first = await worker.runOnce({ tenantIds: [A.id] });
  expect(first.retried).toBeGreaterThanOrEqual(1);
  expect(await priceOnDetail(request, detailUrl("A", listing))).toBe("USD 145.000");

  // El reloj del worker avanza (sin esperar): el reintento llega al sitio real y el precio aparece.
  worker.advance(60 * 60 * 1000);
  const second = await worker.runOnce({ tenantIds: [A.id] });
  expect(second.failed).toBe(0);
  await expect
    .poll(() => priceOnDetail(request, detailUrl("A", listing)), { timeout: 10_000 })
    .toBe("USD 120.000");
  worker.revalidator.clearFor(listing.listingId);
});
