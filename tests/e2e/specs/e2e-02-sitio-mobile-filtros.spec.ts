import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import {
  invalidateSite,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
} from "../support/site";

/**
 * E2E-02 · D41 · filtros en mobile (pedido del humano, con TOQUE real en un viewport movil):
 *  - Desde el inicio, «Filtrar» (barra) y «Mas filtros» (buscador) abren AHI MISMO el panel completo; al aplicar se
 *    navega al listado con los filtros en la URL (antes llevaba al listado y habia que tocar «Filtros» otra vez).
 *  - «Aplicar» y «Limpiar» quedan siempre visibles al pie del panel (mobile y escritorio), sin desplazarse.
 *  - El selector de orden esta visible en el listado y conserva los filtros.
 */
test.describe("E2E-02 · D41 · filtros desde el inicio en mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("inicio: un toque en «Filtrar» abre el panel completo sin salir; Aplicar navega al listado con los filtros", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    await seedListing({ api, world, db }, "A", { title: uniqueTitle("Casa filtros inicio") });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(siteUrlOf("A"));
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Filtrar", exact: true }).tap();
    // No se navego: sigue en el inicio y el panel completo esta a la vista.
    expect(new URL(page.url()).pathname).toBe("/");
    const sheet = page.getByRole("dialog", { name: "Filtrar" });
    await expect(sheet).toBeVisible();
    for (const label of [
      "Operación",
      "Tipo",
      "Ubicación",
      "Moneda",
      "Dormitorios",
      "Baños",
      "Superficie total mínima (m²)",
      "Expensas máximas (ARS)",
    ]) {
      await expect(sheet.getByLabel(label, { exact: true }), label).toBeVisible();
    }

    await sheet.getByLabel("Operación", { exact: true }).selectOption("venta");
    await sheet.getByLabel("Dormitorios", { exact: true }).selectOption("2");
    // «Aplicar» visible sin desplazar nada.
    const apply = sheet.getByRole("button", { name: "Aplicar" });
    const box = await apply.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
    await apply.tap();

    await expect(page).toHaveURL(/\/propiedades\?/);
    const query = new URL(page.url()).searchParams;
    expect(query.get("operacion")).toBe("venta");
    expect(query.get("dorm")).toBe("2");
    await expect(page.getByRole("heading", { level: 1, name: "Propiedades" })).toBeVisible();
    // El listado ya trae los filtros aplicados (sin tocar nada mas).
    await expect(page.getByRole("button", { name: /Filtros/ })).toContainText("2");
  });

  test("inicio: «Mas filtros» del buscador abre el mismo panel; sin axe graves, sin desborde y Escape lo cierra", async ({
    request,
    world,
    page,
  }) => {
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(siteUrlOf("A"));
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Más filtros" }).tap();
    const sheet = page.getByRole("dialog", { name: "Filtrar" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Aplicar" })).toBeVisible();
    expect(await seriousViolations(page), "axe con el panel abierto").toEqual([]);
    expect(await hasHorizontalOverflow(page)).toBe(false);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    expect(await seriousViolations(page), "axe con el panel cerrado").toEqual([]);
  });

  test("listado: Aplicar y Limpiar quedan al pie aunque el viewport sea bajo y el contenido largo", async ({
    request,
    world,
    page,
  }) => {
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.setViewportSize({ width: 390, height: 520 });
    await page.goto(`${siteUrlOf("A")}/propiedades`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: /Filtros/ }).tap();
    const sheet = page.getByRole("dialog", { name: "Filtros" });
    await expect(sheet).toBeVisible();
    for (const name of ["Aplicar", "Limpiar filtros"]) {
      const target =
        name === "Aplicar"
          ? sheet.getByRole("button", { name })
          : sheet.getByRole("link", { name });
      await expect(target).toBeInViewport({ ratio: 1 });
    }
    // Se desplaza el contenido de los filtros hasta el final: el pie sigue en su lugar.
    await sheet.getByLabel("Expensas máximas (ARS)").scrollIntoViewIfNeeded();
    await expect(sheet.getByRole("button", { name: "Aplicar" })).toBeInViewport({ ratio: 1 });
    const box = await sheet.getByRole("button", { name: "Aplicar" }).boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(520);
  });

  test("listado: el selector de orden esta visible, conserva los filtros y vuelve a la pagina 1", async ({
    request,
    world,
    page,
  }) => {
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(`${siteUrlOf("A")}/propiedades?operacion=venta&moneda=usd`);
    const sort = page.getByLabel("Ordenar por");
    await expect(sort).toBeVisible();
    await expect(sort).toHaveValue("recientes");
    const labels = await sort.locator("option").allTextContents();
    expect(labels).toEqual(
      expect.arrayContaining([
        "Más recientes",
        "Precio: menor a mayor",
        "Precio: mayor a menor",
        "Más populares",
      ]),
    );
    await sort.selectOption("precio-desc");
    await expect(page).toHaveURL(/orden=precio-desc/);
    const query = new URL(page.url()).searchParams;
    expect(query.get("operacion")).toBe("venta");
    expect(query.get("moneda")).toBe("usd");
    await expect(page.getByLabel("Ordenar por")).toHaveValue("precio-desc");
    expect(await hasHorizontalOverflow(page)).toBe(false);
  });
});

test.describe("E2E-02 · D41 · panel de filtros de escritorio", () => {
  test.use({ viewport: { width: 1280, height: 600 } });

  test("Aplicar y Limpiar siempre visibles al pie del panel, con las comodidades abiertas", async ({
    request,
    world,
    page,
  }) => {
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(`${siteUrlOf("A")}/propiedades`);
    // El panel es pegajoso: apenas el visitante baja un poco la pagina queda fijo y entero en pantalla.
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(300);
    const apply = page.getByRole("button", { name: "Aplicar" });
    await expect(apply).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("link", { name: "Limpiar filtros" })).toBeInViewport({ ratio: 1 });
    // El contenido largo se desplaza DENTRO del panel; el pie no se mueve.
    const before = await apply.boundingBox();
    await page.getByLabel("Expensas máximas (ARS)").scrollIntoViewIfNeeded();
    const after = await apply.boundingBox();
    expect(after!.y).toBeCloseTo(before!.y, 0);
    await expect(apply).toBeInViewport({ ratio: 1 });
  });
});
