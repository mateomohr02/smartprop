import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { transition } from "../support/inventory";
import { loginAs } from "../support/catalog";
import { expect, test } from "../fixtures";
import {
  bodyText,
  detailUrl,
  invalidateSite,
  listedTitlesAcrossPages,
  seedListing,
  siteUrlOf,
  stubExternalImages,
  uniqueTitle,
} from "../support/site";

/**
 * Cotejo del sitio REAL con el prototipo (`docs/prototipo/index.html`, S1 a S4; estrategia §7, punto 5). El prototipo es la
 * fuente: cada texto clave se lee de el en la prueba (si el prototipo cambia, la prueba lo nota) y se exige que el sitio
 * lo muestre. Las DIFERENCIAS DECLARADAS (lo que el prototipo muestra y el sitio todavia no, o dice distinto) estan
 * listadas con su motivo y la prueba falla si cambian: no se "arreglan" cambiando el prototipo, se reportan.
 */
const PROTOTYPE = readFileSync(
  fileURLToPath(new URL("../../../docs/prototipo/index.html", import.meta.url)),
  "utf8",
);

/** Texto visible de una pantalla del prototipo (`<section id="sN">`). */
function screenText(id: string): string {
  const start = PROTOTYPE.indexOf(`<section class="screen" id="${id}"`);
  const end = PROTOTYPE.indexOf("</section>", start);
  return PROTOTYPE.slice(start, end)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
}

const s1 = screenText("s1");
const s2 = screenText("s2");
const s3 = screenText("s3");
const s4 = screenText("s4");

test.describe("Cotejo con el prototipo · S1 a S4", () => {
  test("S1 home: textos clave del prototipo en el sitio; diferencias declaradas", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const featured = uniqueTitle("Casa destacada cotejo");
    await seedListing({ api, world, db }, "A", { title: featured, isFeatured: true });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(siteUrlOf("A"));
    await expect(page.getByRole("heading", { name: featured })).toBeVisible();
    const text = await bodyText(page);
    // Textos que estan en el prototipo y en el sitio.
    for (const key of [
      "Venta",
      "Alquiler",
      "Buscar",
      "Destacadas",
      "Servicios",
      "Términos",
      "Privacidad",
    ]) {
      expect(s1, `${key} esta en el prototipo S1`).toContain(key);
      // (sin distinguir mayusculas: el pie dice 'Política de privacidad')
      expect(text.toLowerCase(), `${key} en el sitio`).toContain(key.toLowerCase());
    }
    // Diferencias declaradas (prototipo -> sitio):
    // Menu principal: el prototipo trae Propiedades, Blog, Servicios, Nosotros y Contacto. Desde M7 el sitio tambien
    // muestra "Blog" cuando el plan lo habilita (capabilities.blog); Servicios/Nosotros son secciones de la home, no
    // paginas, y el contacto es el pie.
    const menu = page.getByRole("navigation", { name: "Navegación principal" });
    expect(s1, "el prototipo muestra Blog").toContain("Blog");
    await expect(menu.getByRole("link", { name: "Blog" })).toBeVisible();
    for (const item of ["Servicios", "Nosotros", "Contacto"]) {
      expect(s1, `el prototipo muestra ${item}`).toContain(item);
      await expect(
        menu.getByRole("link", { name: item }),
        `diferencia declarada: sin '${item}' en el menu`,
      ).toHaveCount(0);
    }
    await expect(menu.getByRole("link", { name: "Propiedades" })).toBeVisible();
    // Textos que el prototipo muestra y el sitio no (todavia):
    const differences: [string, string][] = [
      [
        "Corredor matriculado",
        "el sitio dice 'Matrícula' (el prototipo agrega el colegio y el numero de ejemplo)",
      ],
      ["Acceso inmobiliarias", "el enlace al panel (D2) todavia no existe en el pie del sitio"],
      ["Del blog", "la seccion 'Del blog' es de M7"],
    ];
    for (const [word, reason] of differences) {
      expect(s1, `el prototipo muestra ${word}`).toContain(word);
      expect(text, `diferencia declarada (${reason})`).not.toContain(word);
    }
    // Redaccion distinta: el prototipo dice "Temporario" y el sitio "Alquiler temporario".
    expect(s1).toContain("Temporario");
    await expect(
      page.getByRole("group", { name: "Operación" }).getByText(/temporario/i),
    ).toHaveCount(1);
  });

  test("S2 listado: filtros, lista/mapa, sin resultados; diferencias declaradas", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const title = uniqueTitle("Casa cotejo");
    await seedListing({ api, world, db }, "A", { title });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(`${siteUrlOf("A")}/propiedades`);
    // La publicacion esta en ALGUNA pagina del listado (12 por pagina; A tiene decenas de publicaciones de otros specs, y las pruebas de este
    // archivo corren en paralelo y siembran las suyas).
    expect(await listedTitlesAcrossPages(page)).toContain(title);
    const text = await bodyText(page);
    for (const key of [
      "Operación",
      "Precio",
      "Aplicar",
      "Lista",
      "Mapa",
      "Consultar por WhatsApp",
    ]) {
      expect(s2, `${key} esta en el prototipo S2`).toContain(key);
    }
    for (const key of ["Operación", "Precio", "Aplicar", "Lista", "Mapa"]) {
      expect(text, `${key} en el sitio`).toContain(key);
    }
    // Sin resultados: el aviso, el enlace a todas y el WhatsApp de la inmobiliaria.
    await page.goto(`${siteUrlOf("A")}/propiedades?tipo=oficina`);
    await expect(page.getByText("No encontramos propiedades con estos filtros")).toBeVisible();
    const empty = await bodyText(page);
    expect(s2).toContain("No encontramos");
    expect(empty).toContain("No encontramos propiedades con estos filtros");
    expect(empty).toContain("Consultar por WhatsApp");
    // Diferencias declaradas:
    expect(s2).toContain("Cargar más");
    expect(text, "paginacion con enlaces reales en vez de 'Cargar más'").not.toContain(
      "Cargar más",
    );
    expect(s2).toContain("Avisame cuando haya algo así");
    expect(
      empty,
      "'Avisame...' es de la fase 2 (alertas para visitantes: fuera del MVP-A)",
    ).not.toContain("Avisame");
    expect(s2).toContain("Marcadores agrupados");
  });

  test("S3 detalle: titulo, precio, WhatsApp, llamada y el formulario del prototipo (M5-04)", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const listing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa detalle cotejo"),
    });
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    await page.goto(detailUrl("A", listing));
    const text = await bodyText(page);
    for (const key of ["WhatsApp", "Llamar", "Descripción"]) {
      expect(s3, `${key} esta en el prototipo S3`).toContain(key);
    }
    for (const key of ["WhatsApp", "Llamar"]) expect(text, `${key} en el sitio`).toContain(key);
    // Formulario de consulta (M5-04): lo que muestra el prototipo S3, en el sitio real.
    for (const word of [
      "Nombre",
      "Email",
      "Teléfono",
      "Mensaje",
      "Enviar consulta",
      "Protegido por Turnstile",
      "Acepto que la inmobiliaria",
      "Política de privacidad",
    ]) {
      expect(s3, `el prototipo muestra ${word}`).toContain(word);
      expect(text, `${word}: el formulario del prototipo S3 esta en el sitio`).toContain(word);
    }
    const form = page.locator('[data-slot="inquiry-form"] form');
    await expect(form).toHaveCount(1);
    // Mismo mensaje precargado y campo oculto (honeypot) que el prototipo.
    await expect(form.getByLabel("Mensaje")).toHaveValue("Hola, me interesa esta propiedad.");
    await expect(form.locator('input[name="website"]')).toHaveCount(1);
    await expect(form.getByRole("button", { name: "Enviar consulta" })).toBeEnabled();
  });

  test("S4 propiedad no disponible (410): solo el aviso; el texto del sitio difiere del prototipo", async ({
    api,
    world,
    db,
    request,
    page,
  }) => {
    const sold = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa vendida cotejo"),
    });
    const owner = await loginAs(api, world, world.tenants.A.owner);
    expect(
      (await transition(api, owner, sold.listingId, { to: "closed", reason: "sold" })).status,
    ).toBe(200);
    await invalidateSite(request, world, "A");
    await stubExternalImages(page);
    const response = await page.goto(detailUrl("A", sold));
    expect(response?.status()).toBe(410);
    const text = await bodyText(page);
    expect(s4).toContain("Propiedad no disponible");
    expect(text).toContain("Esta propiedad ya no está disponible");
    expect(text, "diferencia declarada de redaccion").not.toContain("Propiedad no disponible");
    // Sin la propiedad ni "similares": solo el aviso y el camino de vuelta.
    expect(text).not.toContain("Casa vendida cotejo");
  });
});
