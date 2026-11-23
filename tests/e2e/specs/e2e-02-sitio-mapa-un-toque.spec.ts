import { expect, test } from "../fixtures";
import {
  invalidateSite,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
} from "../support/site";

/**
 * E2E-02 · el acceso a la vista de mapa del listado funciona con UN solo toque (bug reportado: "hay que hacer doble
 * click en la vista de mapa"). Causa: el enlace "Mapa" apunta a la MISMA ruta con otro `?vista=`; el prefetch
 * automatico de `next/link` dejaba la navegacion resuelta con el cascaron, asi que la URL cambiaba sin pedir los
 * datos y la pagina seguia en la lista hasta el segundo toque. Pasaba en pantallas angostas (el enlace entra en el
 * viewport antes de que el visitante lo toque). El enlace ya no se precarga (`prefetch={false}`).
 *
 * Ese arreglo no alcanzo en el telefono real. CAUSA RAIZ: la navegacion a la misma ruta con otra query espera la
 * respuesta del servidor (render del listado + puntos del mapa) y mientras tanto NO cambiaba nada en pantalla (ni la
 * URL, ni el boton, porque el `Suspense` ya mostrado conserva lo viejo en una transicion). Con la latencia de un movil
 * el visitante creia que el toque se habia perdido y tocaba otra vez. Ahora el enlace muestra su estado pendiente al
 * instante (`useLinkStatus`) y el limite `Suspense` lleva la query como clave: aparece el esqueleto del mapa.
 * Estas pruebas frenan las respuestas RSC (lo que hace un telefono con mala red) y exigen senal tras UN toque.
 */
test.describe("E2E-02 · mapa: un solo toque abre la vista de mapa", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("listado: un toque en Mapa muestra el mapa; otro en Lista vuelve a la lista", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa un toque"),
      geo: { lat: -32.040219, lng: -60.317845 },
      showExactLocation: true,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);

    await page.goto(`${siteUrlOf("A")}/propiedades`);
    // Dar tiempo al prefetch automatico de los enlaces visibles: es la condicion que reproducia el bug.
    await page.waitForLoadState("networkidle");

    const toMap = page.getByRole("link", { name: "Mapa", exact: true });
    await toMap.tap();
    await expect(page).toHaveURL(/vista=mapa/);
    await expect(page.locator(".leaflet-container")).toBeVisible();
    await expect(toMap).toHaveAttribute("aria-current", "page");

    await page.getByRole("link", { name: "Lista", exact: true }).tap();
    await expect(page).not.toHaveURL(/vista=mapa/);
    await expect(page.locator(".leaflet-container")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Lista", exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("home: un toque en «Ver mapa» de la barra abre el listado en vista de mapa", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa barra mapa"),
      geo: { lat: -32.040219, lng: -60.317845 },
      showExactLocation: true,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);

    await page.goto(`${siteUrlOf("A")}/`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("link", { name: /Ver mapa/ }).tap();
    await expect(page).toHaveURL(/propiedades\?vista=mapa/);
    await expect(page.locator(".leaflet-container")).toBeVisible();
  });

  test("servidor lento: un toque da senal inmediata (estado pendiente y esqueleto) y el mapa aparece sin segundo toque", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa red lenta"),
      geo: { lat: -32.040219, lng: -60.317845 },
      showExactLocation: true,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(`${siteUrlOf("A")}/propiedades`);
    await page.waitForLoadState("networkidle");

    // Desde aca toda navegacion del cliente (peticion RSC) tarda 2,5 s, como en un movil con mala senal.
    await page.route(
      (url) => url.searchParams.has("_rsc"),
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        await route.continue();
      },
    );
    const toMap = page.getByRole("link", { name: "Mapa", exact: true });
    await toMap.tap();
    // A los 600 ms (mucho antes de la respuesta) ya hay senal visible en el propio boton: no hace falta tocar de nuevo.
    await expect(toMap.locator("[data-pending]")).toBeVisible({ timeout: 600 });
    await expect(page).not.toHaveURL(/vista=mapa/);
    await expect(page.locator(".leaflet-container")).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/vista=mapa/);
    await expect(toMap).toHaveAttribute("aria-current", "page");
    await expect(toMap.locator("[data-pending]")).toHaveCount(0);
  });

  test("home con servidor lento: un toque en «Ver mapa» muestra el estado pendiente y abre el mapa", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa barra lenta"),
      geo: { lat: -32.040219, lng: -60.317845 },
      showExactLocation: true,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(`${siteUrlOf("A")}/`);
    await page.waitForLoadState("networkidle");
    await page.route(
      (url) => url.searchParams.has("_rsc"),
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        await route.continue();
      },
    );
    const bar = page.getByRole("link", { name: /Ver mapa/ });
    await bar.tap();
    await expect(bar.locator("[data-pending]")).toBeVisible({ timeout: 600 });
    await expect(page.locator(".leaflet-container")).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/propiedades\?vista=mapa/);
  });
});
