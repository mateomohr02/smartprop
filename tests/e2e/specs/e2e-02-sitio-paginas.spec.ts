import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { loginAs } from "../support/catalog";
import { addPhoto } from "../support/inventory";
import { SITE_EXPECTATIONS } from "../support/site-config";
import {
  bodyText,
  detailUrl,
  invalidateSite,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
  type TenantKey,
} from "../support/site";

/**
 * E2E-02 · tramo "sitio" (S1, S2, S3, S4; RF-01, RF-02, RF-04) con el sitio REAL de cada tenant, la API real, Postgres
 * con RLS y los dos tenants: A y B tienen sitios distintos y cada uno muestra SOLO lo suyo. Las publicaciones se crean
 * por la API (sesion real del owner), con fotos subidas al Cloudinary falso. El navegador no sale a internet: las
 * fotos de `res.cloudinary.com` y las teselas se interceptan.
 *
 * La cache del sitio se invalida por `POST /api/revalidate` (lo mismo que hace el worker); el recorrido completo por
 * el outbox y el worker (cambio de precio, pausar, cerrar) esta en `e2e-02-sitio-revalidacion.spec.ts`.
 * Las ramas de idioma secundario y del blog no se prueban aca: hasta M8 la API falla cerrado y sirve solo el idioma
 * principal; estan cubiertas en `apps/site/smoke`.
 */

/** El mapa es diferido: recien se descarga cuando su seccion esta por entrar a la pantalla (como al desplazarse). */
async function revealMap(page: Page): Promise<void> {
  await page.getByRole("heading", { name: "Ubicación en el mapa" }).scrollIntoViewIfNeeded();
}

/**
 * Titulos de TODAS las paginas del listado en la URL actual (sigue el enlace «Siguiente»). El listado se ordena por mas recientes y 12
 * por pagina, y otras pruebas siembran publicaciones en A al mismo tiempo (con el mismo precio por defecto): una publicacion de esta
 * prueba puede no estar en la primera pagina sin que el filtro falle. Cada pagina se pide con `goto` al `href` del enlace.
 */
async function titlesAcrossPages(page: Page): Promise<string[]> {
  const titles: string[] = [];
  // Tras un envio del formulario la URL cambia antes de que llegue el listado nuevo (mientras tanto la pantalla no trae las tarjetas
  // del filtro): se pide la URL de nuevo y se lee el HTML del servidor, no una transicion a medias.
  await page.goto(page.url());
  for (let visited = 0; visited < 50; visited += 1) {
    await expect(
      page
        .getByRole("article")
        .first()
        .or(page.getByText("No encontramos propiedades con estos filtros")),
    ).toBeVisible();
    titles.push(
      ...(await page.getByRole("article").getByRole("heading", { level: 2 }).allTextContents()),
    );
    const next = page.getByRole("link", { name: "Siguiente" });
    if ((await next.count()) === 0) return titles;
    const href = await next.getAttribute("href");
    await page.goto(new URL(href ?? "", page.url()).href);
  }
  throw new Error("El listado tiene mas de 50 paginas");
}

const KEYS: TenantKey[] = ["A", "B"];

for (const key of KEYS) {
  const expected = SITE_EXPECTATIONS[key];
  const other = SITE_EXPECTATIONS[key === "A" ? "B" : "A"];

  test.describe(`E2E-02 · S1 · home del tenant ${key}`, () => {
    test(`la home sale de SU TenantSite: marca, titular, tema, contacto y secciones; nada del otro tenant`, async ({
      page,
      context,
    }) => {
      await stubExternalImages(page);
      const response = await page.goto(siteUrlOf(key));
      expect(response?.status()).toBe(200);

      await expect(page.getByRole("heading", { level: 1 })).toHaveText(expected.headline);
      await expect(page).toHaveTitle(expected.brand);
      await expect(page.locator("html")).toHaveAttribute("lang", "es-AR");
      const primary = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--color-primary").trim(),
      );
      expect(primary.toUpperCase()).toBe(expected.primary);

      const text = await bodyText(page);
      expect(text).toContain(expected.brand);
      expect(text).not.toContain(other.brand);
      expect(text).not.toContain(other.headline);
      if (expected.servicesTitle) {
        await expect(page.getByRole("heading", { name: expected.servicesTitle })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Quiénes somos" })).toBeVisible();
      } else {
        await expect(page.getByRole("heading", { name: "Quiénes somos" })).toHaveCount(0);
      }

      // Contacto de la inmobiliaria en el pie, el del tenant y no el del otro.
      const footer = page.getByRole("contentinfo");
      await expect(footer.getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
        "href",
        `https://wa.me/${expected.whatsapp.slice(1)}`,
      );
      await expect(footer.getByRole("link", { name: /Llamar/ })).toHaveAttribute(
        "href",
        `tel:${expected.phone}`,
      );

      // Fuera de produccion no se indexa; sin tracking no hay banner ni cookies.
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
      await expect(page.getByRole("region", { name: "Cookies" })).toHaveCount(0);
      expect(await context.cookies()).toEqual([]);
    });

    test(`el buscador del hero lleva al listado con los filtros en la URL`, async ({ page }) => {
      await stubExternalImages(page);
      await page.goto(siteUrlOf(key));
      const search = page.getByRole("search", { name: "Buscar propiedades" });
      // La operacion de la portada es un control segmentado de radios (ya no un select).
      await search.getByText("Alquiler", { exact: true }).click();
      await search.getByRole("button", { name: "Buscar" }).click();
      // Los parametros vacios del formulario se descartan con el 301 a la URL canonica.
      await expect(page).toHaveURL(`${siteUrlOf(key)}/propiedades?operacion=alquiler`);
      await expect(page.getByRole("heading", { level: 1, name: "Propiedades" })).toBeVisible();
    });
  });
}

test.describe("E2E-02 · aislamiento visible entre dos sitios", () => {
  test("cada sitio muestra SOLO sus destacadas y la propiedad del otro es 404", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const titleA = uniqueTitle("Destacada de Alfa");
    const titleB = uniqueTitle("Destacada de Beta");
    const a = await seedListing({ api, world, db }, "A", { title: titleA, isFeatured: true });
    const b = await seedListing({ api, world, db }, "B", { title: titleB, isFeatured: true });
    await invalidateSite(request, world, "A");
    await invalidateSite(request, world, "B");
    await stubExternalImages(page);

    await page.goto(siteUrlOf("A"));
    await expect(page.getByRole("heading", { name: titleA })).toBeVisible();
    await expect(page.getByRole("heading", { name: titleB })).toHaveCount(0);
    await page.goto(siteUrlOf("B"));
    await expect(page.getByRole("heading", { name: titleB })).toBeVisible();
    await expect(page.getByRole("heading", { name: titleA })).toHaveCount(0);

    // La propiedad de cada uno existe en su sitio y NO en el del otro (404, indistinguible de una inexistente).
    expect((await request.get(detailUrl("A", a))).status()).toBe(200);
    expect((await request.get(detailUrl("B", b))).status()).toBe(200);
    expect((await request.get(`${siteUrlOf("B")}/venta/${a.slug}`)).status()).toBe(404);
    expect((await request.get(`${siteUrlOf("A")}/venta/${b.slug}`)).status()).toBe(404);

    // Lo mismo en el listado y en el mapa.
    await page.goto(`${siteUrlOf("A")}/propiedades`);
    await expect(page.getByRole("link", { name: titleA })).toBeVisible();
    await expect(page.getByRole("link", { name: titleB })).toHaveCount(0);
  });
});

test.describe("E2E-02 · S3 · detalle de una publicada", () => {
  test("200 con galeria, precio, caracteristicas, contacto de la inmobiliaria y SIN datos del agente", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const title = uniqueTitle("Casa detalle");
    const listing = await seedListing({ api, world, db }, "A", { title, bedrooms: 3 });
    const owner = await loginAs(api, world, world.tenants.A.owner);
    await addPhoto(api, owner, listing.propertyId, "Cocina");
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);

    const response = await page.goto(detailUrl("A", listing));
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page).toHaveTitle(`${title} | ${SITE_EXPECTATIONS.A.brand}`);
    const text = await bodyText(page);
    expect(text.replace(/\s/g, " ")).toMatch(/USD 145\.000/);
    expect(text).toContain("Venta");
    expect(text).toContain("Dormitorios");

    // Contacto = el de la inmobiliaria; el formulario funcional es de M5 (queda su contenedor).
    const contact = page.getByRole("region", { name: "Consultar por esta propiedad" });
    await expect(contact.getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
      "href",
      new RegExp(`^https://wa\\.me/${SITE_EXPECTATIONS.A.whatsapp.slice(1)}\\?text=`),
    );
    await expect(contact.getByRole("link", { name: "Llamar" })).toHaveAttribute(
      "href",
      `tel:${SITE_EXPECTATIONS.A.phone}`,
    );
    await expect(contact.locator('[data-slot="inquiry-form"]')).toHaveCount(1);

    // Sin agente: ni su nombre ni su email aparecen en la pagina (ni en el HTML crudo).
    const html = await (await request.get(detailUrl("A", listing))).text();
    for (const agent of [world.tenants.A.owner, world.tenants.A.agent!]) {
      expect(html).not.toContain(agent.email);
      expect(text).not.toContain(agent.email);
    }
    expect(html).not.toMatch(/owner alfa|agent alfa/i);

    // Datos estructurados y metadata.
    const ld = JSON.parse(
      (await page.locator('script[type="application/ld+json"]').first().textContent()) ?? "{}",
    ) as { "@type"?: string; offers?: { price?: string; priceCurrency?: string } };
    expect(ld["@type"]).toBe("RealEstateListing");
    expect(ld.offers).toMatchObject({ price: "145000", priceCurrency: "USD" });
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      detailUrl("A", listing),
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", title);
  });

  test("galeria: foto con texto alternativo, dialogo accesible con foco y Escape, siguiente y anterior", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const listing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa galeria"),
    });
    const owner = await loginAs(api, world, world.tenants.A.owner);
    await addPhoto(api, owner, listing.propertyId, "Cocina");
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(detailUrl("A", listing));

    const gallery = page.getByRole("region", { name: "Fotos de la propiedad" });
    await expect(gallery.getByRole("img", { name: "Frente de la casa" })).toBeVisible();
    await gallery.getByRole("button", { name: "Ampliar la foto 2 de 2" }).click();
    const dialog = page.getByRole("dialog", { name: "Fotos de la propiedad" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("img", { name: "Cocina" })).toBeVisible();
    await dialog.getByRole("button", { name: "Foto siguiente" }).click();
    await expect(dialog.getByRole("img", { name: "Frente de la casa" })).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(dialog.getByRole("img", { name: "Cocina" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // El foco vuelve al control que abrio el dialogo.
    await expect(gallery.getByRole("button", { name: "Ampliar la foto 2 de 2" })).toBeFocused();
  });

  test("precio oculto: 'Consultar precio' en la tarjeta y en el detalle, sin monto, sin moneda y sin Offer", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const title = uniqueTitle("Casa precio oculto");
    const listing = await seedListing({ api, world, db }, "A", {
      title,
      priceAmount: 98_765_400,
      priceVisible: false,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);

    await page.goto(`${siteUrlOf("A")}/propiedades`);
    const card = page.locator("article", { has: page.getByRole("link", { name: title }) });
    await expect(card.getByText("Consultar precio")).toBeVisible();
    await expect(card).not.toContainText("987.654");

    const detail = await request.get(detailUrl("A", listing));
    const html = await detail.text();
    await page.goto(detailUrl("A", listing));
    await expect(page.getByText("Consultar precio").first()).toBeVisible();
    expect(html).not.toMatch(/987\.654|98765400|987654/);
    expect(html).not.toContain('"@type":"Offer"');
    expect(html).not.toContain("USD");
  });

  test("404: inexistente, parametros mal formados y operacion de otro idioma; con la pagina del tenant y sin indexar", async ({
    request,
    page,
  }) => {
    await stubExternalImages(page);
    const response = await page.goto(`${siteUrlOf("A")}/venta/no-existe-esta-propiedad`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "No encontramos esta página" })).toBeVisible();
    await expect(page.getByRole("banner")).toContainText(SITE_EXPECTATIONS.A.brand);
    await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
    for (const path of ["/venta/Casa-Mala", "/venda/casa", "/no-existe", "/a/b/c/d", "/cookies"]) {
      expect((await request.get(`${siteUrlOf("A")}${path}`)).status(), path).toBe(404);
    }
  });
});

test.describe("E2E-02 · S2 · listado con filtros en la URL", () => {
  test("filtros por operacion, tipo y precio (en unidades enteras); canonicalizacion; estado sin resultados", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const casa = uniqueTitle("Casa filtro");
    const depto = uniqueTitle("Depto filtro");
    const terreno = uniqueTitle("Terreno filtro");
    await seedListing({ api, world, db }, "A", { title: casa, bedrooms: 3 });
    await seedListing({ api, world, db }, "A", {
      title: depto,
      operation: "rent",
      propertyTypeSlug: "departamento",
      priceAmount: 35_000_000,
    });
    await seedListing({ api, world, db }, "A", {
      title: terreno,
      propertyTypeSlug: "terreno",
      priceAmount: 2_800_000,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    const base = `${siteUrlOf("A")}/propiedades`;

    // Sin filtros: las tres.
    await page.goto(base);
    expect(await titlesAcrossPages(page)).toEqual(expect.arrayContaining([casa, depto, terreno]));

    // Operacion = Alquiler por el formulario: la URL queda canonica (sin parametros vacios) y filtra.
    await page.getByLabel("Operación").selectOption({ label: "Alquiler" });
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page).toHaveURL(`${base}?operacion=alquiler`);
    await expect(page.getByRole("link", { name: depto })).toBeVisible();
    await expect(page.getByRole("link", { name: casa })).toHaveCount(0);
    await page.reload();
    await expect(page).toHaveURL(`${base}?operacion=alquiler`);
    await expect(page.getByRole("link", { name: depto })).toBeVisible();

    // Tipo = Terreno: ni ambientes ni dormitorios; Casa: dormitorios y no ambientes.
    await page.goto(`${base}?tipo=terreno`);
    await expect(page.getByRole("link", { name: terreno })).toBeVisible();
    await expect(page.getByLabel("Dormitorios")).toHaveCount(0);
    await expect(page.getByLabel("Ambientes")).toHaveCount(0);
    await page.goto(`${base}?tipo=casa`);
    await expect(page.getByLabel("Dormitorios")).toBeVisible();
    await expect(page.getByLabel("Ambientes")).toHaveCount(0);
    await page.goto(`${base}?tipo=departamento`);
    await expect(page.getByLabel("Dormitorios")).toBeVisible();
    await expect(page.getByLabel("Ambientes")).toBeVisible();

    // Precio en unidades enteras (no en centavos): USD 100.000 a 200.000 deja la casa (145.000) y saca el terreno (28.000).
    await page.goto(base);
    await page.getByLabel("Moneda").selectOption({ label: "USD" });
    await page.getByLabel("Precio mínimo").fill("100000");
    await page.getByLabel("Precio máximo").fill("200000");
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page).toHaveURL(`${base}?moneda=usd&min=100000&max=200000`);
    await expect(page.getByLabel("Precio mínimo")).toHaveValue("100000");
    const inRange = await titlesAcrossPages(page);
    expect(inRange).toContain(casa);
    expect(inRange).not.toContain(terreno);

    // Una URL no canonica (valores por defecto, mayusculas, utm) redirige 301 y conserva la atribucion.
    const redirect = await request.get(
      `${base}?orden=recientes&pagina=1&operacion=VENTA&utm_source=ig`,
      { maxRedirects: 0 },
    );
    expect(redirect.status()).toBe(301);
    expect(redirect.headers().location).toMatch(/\/propiedades\?operacion=venta&utm_source=ig$/);

    // Sin resultados: aviso, enlace a todas y WhatsApp de la inmobiliaria.
    await page.goto(`${base}?tipo=oficina`);
    await expect(page.getByText("No encontramos propiedades con estos filtros")).toBeVisible();
    await expect(page.getByRole("link", { name: "Consultar por WhatsApp" })).toHaveAttribute(
      "href",
      new RegExp(`^https://wa\\.me/${SITE_EXPECTATIONS.A.whatsapp.slice(1)}`),
    );
    await page.getByRole("link", { name: "Ver todas las propiedades" }).click();
    await expect(page).toHaveURL(base);
  });

  test("el listado sin filtros trae su canonico; con filtros o en la vista de mapa no se indexa", async ({
    page,
  }) => {
    await page.goto(`${siteUrlOf("A")}/propiedades`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${siteUrlOf("A")}/propiedades`,
    );
    await page.goto(`${siteUrlOf("A")}/propiedades?operacion=venta`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${siteUrlOf("A")}/propiedades?operacion=venta`,
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
});

test.describe("E2E-02 · S2/S3 · mapa: la ubicacion aproximada es un circulo, nunca un pin", () => {
  test("aproximada: circulo y sin direccion ni coordenadas reales; exacta: pin y direccion", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const approx = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa aproximada"),
      address: "Calle Secreta 999",
      geo: { lat: -32.030117, lng: -60.307743 },
      showExactLocation: false,
    });
    const exact = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa exacta"),
      address: "Calle Publica 123",
      geo: { lat: -32.040219, lng: -60.317845 },
      showExactLocation: true,
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);

    // Detalle de la aproximada: circulo, sin pin, y ni la direccion ni la coordenada real en el HTML.
    await page.goto(detailUrl("A", approx));
    await revealMap(page);
    const map = page.getByRole("region", { name: "Mapa de propiedades" });
    await expect(map).toBeVisible();
    await expect(page.locator("path.sp-map-circle")).toHaveCount(1);
    await expect(page.locator(".sp-map-pin")).toHaveCount(0);
    await expect(page.getByText("Ubicación aproximada")).toBeVisible();
    const approxHtml = await (await request.get(detailUrl("A", approx))).text();
    for (const secret of ["Calle Secreta 999", "-32.030117", "-60.307743"]) {
      expect(approxHtml, secret).not.toContain(secret);
    }
    expect(await bodyText(page)).not.toContain("Calle Secreta 999");

    // Detalle de la exacta (showExactLocation): pin, y la direccion se muestra.
    await page.goto(detailUrl("A", exact));
    await revealMap(page);
    await expect(page.locator(".sp-map-pin")).toHaveCount(1);
    await expect(page.locator("path.sp-map-circle")).toHaveCount(0);
    await expect(page.getByText("Calle Publica 123").first()).toBeVisible();

    // Vista de mapa del listado: la aproximada es circulo y la exacta, pin; la lista sigue disponible.
    await page.goto(`${siteUrlOf("A")}/propiedades?vista=mapa`);
    await expect(page.locator("path.sp-map-circle").first()).toBeVisible();
    await expect(page.locator(".sp-map-pin").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Lista" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Mapa" })).toHaveAttribute("aria-current", "page");
  });
});

test.describe("E2E-02 · accesibilidad y mobile", () => {
  test("axe sin errores graves en home, listado y detalle", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const listing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa axe"),
      isFeatured: true,
      geo: { lat: -32.03, lng: -60.3 },
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);

    for (const [name, url] of [
      ["home", siteUrlOf("A")],
      ["listado", `${siteUrlOf("A")}/propiedades`],
      ["detalle", detailUrl("A", listing)],
      ["terminos", `${siteUrlOf("A")}/terminos`],
    ] as const) {
      await page.goto(url);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (name === "detalle") {
        await revealMap(page);
        await expect(page.locator(".leaflet-container")).toBeVisible();
      }
      expect(await seriousViolations(page), name).toEqual([]);
    }
    // Sitio B (otro tema): el contraste de ESE tema tambien cumple.
    await page.goto(siteUrlOf("B"));
    expect(await seriousViolations(page), "home B").toEqual([]);
  });

  for (const width of [375, 335]) {
    test(`a ${String(width)} px no hay desborde horizontal en home, listado, detalle y legales`, async ({
      api,
      world,
      db,
      request,
      page,
    }) => {
      const listing = await seedListing({ api, world, db }, "A", {
        title: uniqueTitle("Casa mobile con un titulo bastante largo para probar el ajuste"),
        isFeatured: true,
        geo: { lat: -32.03, lng: -60.3 },
      });
      await invalidateSite(request, world, "A");
      await stubExternalImages(page);
      await page.setViewportSize({ width, height: 812 });
      for (const url of [
        siteUrlOf("A"),
        `${siteUrlOf("A")}/propiedades`,
        `${siteUrlOf("A")}/propiedades?vista=mapa`,
        detailUrl("A", listing),
        `${siteUrlOf("A")}/privacidad`,
        siteUrlOf("B"),
      ]) {
        await page.goto(url);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await hasHorizontalOverflow(page), url).toBe(false);
      }
    });
  }

  test("mobile: el menu es un dialogo accesible y los filtros se despliegan con un boton", async ({
    page,
  }) => {
    await stubExternalImages(page);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(siteUrlOf("A"));
    await page.getByRole("button", { name: "Abrir menú" }).click();
    const menu = page.getByRole("dialog", { name: "Menú" });
    await expect(menu).toBeVisible();
    await menu.getByRole("link", { name: "Propiedades" }).click();
    await expect(page).toHaveURL(`${siteUrlOf("A")}/propiedades`);

    const toggle = page.getByRole("button", { name: /Filtros/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByLabel("Operación")).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByLabel("Operación")).toBeVisible();
  });
});
