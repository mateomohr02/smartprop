import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { transition } from "../support/inventory";
import { loginAs } from "../support/catalog";
import { OMEGA, omegaUrl } from "../support/omega";
import {
  detailUrl,
  invalidateSite,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
} from "../support/site";

/**
 * E2E-Q · accesibilidad del sitio (NF-05, RF-21): axe (reglas serias y criticas, con contraste real en el navegador) en
 * home, listado, detalle (con mapa), legales, 404 y 410, a 375 px (movil) y a escritorio, sin desborde horizontal.
 * Tambien el banner de cookies (Omega, con tracking), el portugues y el otro tema (B). Se mide el sitio REAL de cada
 * tenant, con los colores de cada uno.
 */
const VIEWPORTS = [
  { name: "375 px", width: 375, height: 812 },
  { name: "escritorio", width: 1280, height: 800 },
] as const;

async function audit(page: Page, label: string): Promise<void> {
  expect(await seriousViolations(page), `${label}: axe`).toEqual([]);
  expect(await hasHorizontalOverflow(page), `${label}: desborde horizontal`).toBe(false);
}

for (const viewport of VIEWPORTS) {
  test.describe(`E2E-Q · axe del sitio a ${viewport.name}`, () => {
    test("home, listado, detalle con mapa, legales, 404 y 410 de A: sin errores graves ni desborde", async ({
      api,
      world,
      db,
      request,
      page,
    }) => {
      const live = await seedListing({ api, world, db }, "A", {
        title: uniqueTitle(`Casa axe ${viewport.name}`),
        isFeatured: true,
        geo: { lat: -32.03, lng: -60.3 },
      });
      const sold = await seedListing({ api, world, db }, "A", {
        title: uniqueTitle(`Casa vendida axe ${viewport.name}`),
      });
      const owner = await loginAs(api, world, world.tenants.A.owner);
      expect(
        (await transition(api, owner, sold.listingId, { to: "closed", reason: "sold" })).status,
      ).toBe(200);
      await invalidateSite(request, world, "A");
      await stubExternalImages(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });

      const pages: [string, string, number][] = [
        ["home", siteUrlOf("A"), 200],
        ["listado", `${siteUrlOf("A")}/propiedades`, 200],
        ["listado vacio", `${siteUrlOf("A")}/propiedades?tipo=oficina`, 200],
        ["mapa", `${siteUrlOf("A")}/propiedades?vista=mapa`, 200],
        ["detalle", detailUrl("A", live), 200],
        ["terminos", `${siteUrlOf("A")}/terminos`, 200],
        ["privacidad", `${siteUrlOf("A")}/privacidad`, 200],
        ["404", `${siteUrlOf("A")}/venta/no-existe-en-ningun-lado`, 404],
        ["410", detailUrl("A", sold), 410],
      ];
      for (const [name, url, status] of pages) {
        const response = await page.goto(url);
        expect(response?.status(), `${name}: estado`).toBe(status);
        await expect(page.getByRole("heading", { level: 1 }), name).toBeVisible();
        if (name === "detalle") {
          await page
            .getByRole("heading", { name: "Ubicación en el mapa" })
            .scrollIntoViewIfNeeded();
          await expect(page.locator(".leaflet-container")).toBeVisible();
        }
        if (name === "mapa") await expect(page.locator(".leaflet-container")).toBeVisible();
        await audit(page, `A ${name} ${viewport.name}`);
      }
    });

    test("home de B (otro tema), y Omega: home con el banner de cookies y en portugues", async ({
      page,
    }) => {
      await stubExternalImages(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(siteUrlOf("B"));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await audit(page, `B home ${viewport.name}`);

      await page.goto(omegaUrl());
      await expect(page.getByRole("region", { name: "Cookies" })).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(OMEGA.headline.es);
      await audit(page, `Omega home con banner ${viewport.name}`);

      await page.goto(`${omegaUrl()}/pt`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(OMEGA.headline.pt);
      await audit(page, `Omega home pt ${viewport.name}`);
      await page.goto(`${omegaUrl()}/pt/imoveis`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await audit(page, `Omega listado pt ${viewport.name}`);
    });
  });
}
