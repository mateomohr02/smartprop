import { expect, test } from "../fixtures";
import { loginAs } from "../support/catalog";
import { createPublishable, publish, setLicense } from "../support/inventory";
import {
  apiGate,
  detailUrl,
  invalidateSite,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
} from "../support/site";

/**
 * E2E-02 · L08 · carrera entre la invalidacion de la cache del sitio y un render que ya estaba en curso.
 *
 * `revalidateTag` marca los tags como vencidos en el instante T y Next considera FRESCA toda entrada escrita despues de
 * T. Un render que leyo los datos de la API ANTES de T (la API todavia no tenia el cambio) y termina DESPUES se guarda con
 * una marca posterior a T y se sirve como fresco hasta su `revalidate` (hasta una hora): una inmobiliaria publica una
 * propiedad y su listado no la muestra. Pasa de verdad bajo carga (otra visita, una precarga de `next/link`, un runner
 * lento) y no es de una pagina: es de toda lectura cacheada del sitio.
 *
 * Aca se la provoca a proposito, sin depender de la suerte: la compuerta (`support/api-gate.mjs`) deja que la API conteste
 * el pedido del sitio (con los datos de ANTES de publicar) pero retiene la respuesta hasta despues de publicar e invalidar.
 *
 * Las pruebas usan un marcador unico (un precio minimo propio) para que la compuerta retenga SOLO el pedido de la prueba y
 * no el de otras que corren en paralelo sobre el mismo sitio.
 */
test.describe.configure({ mode: "serial" });

/** Un precio minimo (en USD enteros) que ninguna otra prueba usa: la query de la API lleva `priceMin=<n * 100>`. */
const uniqueMin = (): number => 1 + Math.floor(Math.random() * 90_000);

test.describe("E2E-02 · L08 · un render en curso durante la invalidacion no deja la cache vieja como fresca", () => {
  test("listado: la publicacion nueva se ve aunque el render que no la tenia termine despues de invalidar", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const title = uniqueTitle("Casa carrera listado");
    const min = uniqueMin();
    const url = `${siteUrlOf("A")}/propiedades?moneda=USD&min=${String(min)}`;

    // Borrador completo (aun sin publicar): no aparece en ningun listado.
    await setLicense(db, world.tenants.A.id);
    const token = await loginAs(api, world, world.tenants.A.owner);
    const draft = await createPublishable(api, token, { title });

    try {
      await apiGate.hold({
        path: "/api/v1/public/listings",
        includes: `priceMin=${String(min * 100)}`,
      });
      // El render que arranca ANTES de publicar: la API contesta sin la publicacion y el sitio no recibe la respuesta todavia.
      const inFlight = request.get(url, { timeout: 60_000 });
      await expect
        .poll(async () => (await apiGate.state()).held, { message: "el render quedo en vuelo" })
        .toBeGreaterThanOrEqual(1);

      // Se publica e invalida (lo que hace el worker) con el render todavia en curso, y recien entonces llega la respuesta vieja.
      await publish(api, token, draft.listingId);
      await invalidateSite(request, world, "A");
      await apiGate.release();
      expect((await inFlight).status()).toBe(200);
    } finally {
      await apiGate.release();
    }

    // La primera visita POSTERIOR a la invalidacion ve la publicacion (no la lista vieja que dejo el render en curso). Se pide
    // sin esperar: la segunda invalidacion del sitio (4 s en esta corrida) no puede ser lo que lo arregle.
    const html = await (await request.get(url)).text();
    expect(html).toContain(title);
    await stubExternalImages(page);
    await page.goto(url);
    await expect(page.getByRole("link", { name: title })).toBeVisible();
  });

  test("detalle (pagina ISR): el precio nuevo se ve aunque el render que tenia el viejo termine despues de invalidar", async ({
    api,
    world,
    db,
    request,
  }) => {
    const listing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa carrera detalle"),
    });
    const url = detailUrl("A", listing);
    const priceOnPage = async (): Promise<string> =>
      /USD (\d{1,3}(?:\.\d{3})*)/.exec(
        (await (await request.get(url)).text()).replace(/\s/g, " "),
      )?.[0] ?? "";
    const owner = await loginAs(api, world, world.tenants.A.owner);
    await invalidateSite(request, world, "A");

    try {
      // La pagina de esta publicacion todavia no esta en cache: el primer render lee el detalle (USD 145.000) y queda en vuelo.
      await apiGate.hold({
        path: `/api/v1/public/listings/es/${listing.slug}`,
        includes: listing.slug,
        // El primer pedido de esta URL es el del `proxy` (compuerta del 410, misma ruta de la API): pasa; el que se retiene es el de la pagina.
        skip: 1,
      });
      const inFlight = request.get(url, { timeout: 60_000 });
      await expect
        .poll(async () => (await apiGate.state()).held, { message: "el render quedo en vuelo" })
        .toBeGreaterThanOrEqual(1);

      const put = await api.put(`/api/v1/listings/${listing.listingId}`, {
        token: owner,
        data: { priceCurrency: "USD", priceAmount: 13_500_000, priceVisible: true },
      });
      expect(put.status).toBe(200);
      await invalidateSite(request, world, "A");
      await apiGate.release();
      expect((await inFlight).status()).toBe(200);
    } finally {
      await apiGate.release();
    }

    // Una PAGINA de ISR cuyo render empezo antes de la invalidacion se guarda como fresca con el precio viejo (Next no lo
    // distingue de una buena). La segunda invalidacion diferida del sitio la descarta: el precio nuevo se ve en pocos segundos,
    // no cuando vence la pagina (60 s el detalle, 1 h la home).
    await expect
      .poll(priceOnPage, {
        message: "el precio nuevo llega tras la segunda invalidacion",
        timeout: 20_000,
      })
      .toBe("USD 135.000");
  });
});
