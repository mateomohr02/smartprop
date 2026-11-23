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
});
