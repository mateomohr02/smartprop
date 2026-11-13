import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { loginAs } from "../support/catalog";
import {
  addPhoto,
  createDraft,
  createPublishable,
  publish,
  setLicense,
  transition,
} from "../support/inventory";
import { openHydrated, submitLogin } from "../support/ui";

/**
 * Q-prototipo · P2 y P3 contra `docs/prototipo/index.html` (estrategia-pruebas §7.5: "las pantallas implementadas se
 * comparan con el prototipo; las diferencias se reportan, no se arreglan cambiando el prototipo").
 *
 * Cada pantalla y estado del prototipo trae una lista de textos clave (etiquetas, columnas, botones, avisos). La
 * prueba abre el mismo estado en el panel real y separa los textos en "coinciden" y "diferencias". Las diferencias
 * conocidas estan DECLARADAS abajo, con su motivo: la prueba falla si aparece una diferencia nueva (regresion o
 * cambio de pantalla sin revisar) o si una declarada deja de existir (hay que actualizar la lista). No se relaja:
 * una diferencia que el humano decida corregir se corrige en la app, no aca.
 */
const UNIQUE = Date.now().toString(36);

/** Todo el texto visible de la pagina: contenido, etiquetas ARIA, placeholders, opciones y valores. */
async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts: string[] = [document.body.innerText];
    for (const el of document.querySelectorAll(
      "[aria-label],[placeholder],option,label,legend,th,button",
    )) {
      parts.push(
        el.getAttribute("aria-label") ?? "",
        el.getAttribute("placeholder") ?? "",
        el.textContent ?? "",
      );
    }
    for (const el of document.querySelectorAll("input,textarea,select")) {
      parts.push((el as HTMLInputElement).value ?? "");
    }
    return parts.join("\n").replace(/\s+/g, " ");
  });
}

const norm = (text: string): string => text.toLowerCase().normalize("NFC");

/** Textos del prototipo que NO aparecen en la pantalla real. */
function missing(text: string, expected: readonly string[]): string[] {
  const haystack = norm(text);
  return expected.filter((item) => !haystack.includes(norm(item)));
}

/**
 * Diferencias conocidas P2 (prototipo -> app). Cada una es una decision de alcance del hito (M3 no incluye
 * visitas ni leads: llegan con M5/M6) o una diferencia de redaccion; el humano decide si se corrige.
 */
const P2_KNOWN_DIFFERENCES: Record<string, string> = {
  "Visitas 30d": "M6 (métricas): la columna llega con las métricas; el prototipo la muestra.",
  Leads: "M5 (CRM): la columna llega con los leads; el prototipo la muestra.",
};

test.describe("Q-prototipo · P2 y P3", () => {
  test("Q-prototipo · P2 · lista, vacío y confirmación de cierre coinciden con el prototipo salvo las diferencias declaradas", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, pastDue } = world.tenants;
    await setLicense(db, A.id);
    const owner = await loginAs(api, world, A.owner);
    // Un caso de cada estado del prototipo: publicada con precio visible, pausada con "Consultar", borrador y vendida.
    const published = await createPublishable(api, owner, {
      title: `Casa 3 dorm. ${UNIQUE} con pileta`,
    });
    await publish(api, owner, published.listingId);
    const paused = await createPublishable(api, owner, {
      title: `Depto 2 amb. ${UNIQUE} a estrenar`,
      operation: "rent",
    });
    await publish(api, owner, paused.listingId);
    expect((await transition(api, owner, paused.listingId, { to: "paused" })).status).toBe(200);
    await createDraft(api, owner, { title: `Terreno ${UNIQUE} 600 m2` });
    const sold = await createPublishable(api, owner, { title: `Casa en Loteo Sur ${UNIQUE}` });
    await publish(api, owner, sold.listingId);
    expect(
      (await transition(api, owner, sold.listingId, { to: "closed", reason: "sold" })).status,
    ).toBe(200);

    await submitLogin(page, smartpropUrl, A.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await openHydrated(page, `${smartpropUrl}/panel/propiedades?q=${UNIQUE}`);
    await expect(page.getByRole("link", { name: published.title, exact: true })).toBeVisible();

    // "Con propiedades": título, controles, columnas, estados y acciones por fila.
    const data = await visibleText(page);
    const dataExpected = [
      "Propiedades",
      "Buscar",
      "Estado",
      "Todos los estados",
      "+ Nueva",
      "Venta",
      "Alquiler",
      "Publicada",
      "Pausada",
      "Borrador",
      "Vendida",
      "Editar",
      "Duplicar",
      "Marcar vendida",
      "Reactivar",
      "Publicar",
      "días en el mercado",
    ];
    expect(
      missing(data, dataExpected),
      "textos de P2 (con propiedades) del prototipo ausentes en la app",
    ).toEqual([]);
    // Columnas: se comparan las del encabezado de la tabla (el texto "Leads" tambien esta en el menu).
    const headers = (await page.getByRole("columnheader").allTextContents()).map((text) =>
      text.trim(),
    );
    expect(
      ["Propiedad", "Operación", "Precio", "Estado", "Visitas 30d", "Leads"].filter(
        (column) => !headers.includes(column),
      ),
      "columnas de P2 del prototipo ausentes en la app",
    ).toEqual(Object.keys(P2_KNOWN_DIFFERENCES));

    // "Confirmar cierre": el texto del modal.
    await page
      .getByRole("row")
      .filter({ has: page.getByRole("link", { name: published.title, exact: true }) })
      .getByRole("button", { name: /^Marcar vendida/ })
      .click();
    const dialog = await visibleText(page);
    expect(
      missing(dialog, [
        "como vendida?",
        "La publicación sale del sitio",
        "No se puede volver a abrir",
        "si vuelve al mercado, se crea una publicación nueva",
        "El inmueble se conserva en el panel",
        "Cancelar",
        "Sí, marcar vendida",
      ]),
      "textos del modal de cierre del prototipo ausentes en la app",
    ).toEqual([]);
    await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();

    // "Vacío" (tenant delta, sin propiedades; con pago vencido el panel sigue operando).
    await page.context().clearCookies();
    await submitLogin(page, smartpropUrl, pastDue.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    await expect(page.getByText("Todavía no cargaste propiedades")).toBeVisible();
    const empty = await visibleText(page);
    expect(
      missing(empty, [
        "Todavía no cargaste propiedades",
        "Cargar una propiedad lleva menos de 5 minutos",
        "Cargar la primera",
      ]),
    ).toEqual([]);
  });

  test("Q-prototipo · P3 · formulario, errores al publicar y ubicación nueva coinciden con el prototipo salvo las diferencias declaradas", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }) => {
    test.setTimeout(90_000);
    const { A } = world.tenants;
    await setLicense(db, A.id);
    const owner = await loginAs(api, world, A.owner);
    await submitLogin(page, smartpropUrl, A.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);

    // Paso 1 (Inmueble) con una ubicacion que no existe: "Ubicación nueva".
    await openHydrated(page, `${smartpropUrl}/panel/propiedades/nueva`);
    await page.waitForFunction(() => {
      const form = document.querySelector('form[aria-label="Datos del inmueble"]');
      return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
    });
    await page.getByLabel("Tipo de inmueble").selectOption({ label: "Casa" });
    await page.getByRole("combobox", { name: "Localidad" }).fill("Crespo");
    await page.getByRole("option", { name: /^Crespo Paraná · Entre Ríos/ }).click();
    const nuevo = `Barrio Las Acacias ${UNIQUE}`;
    await page.getByRole("combobox", { name: "Barrio (opcional)" }).fill(nuevo);
    await expect(page.getByText(`No existe "${nuevo}" en Crespo.`)).toBeVisible();
    const step1 = await visibleText(page);
    const step1Missing = missing(step1, [
      "1 · Inmueble",
      "Tipo",
      "Ubicación",
      "Dirección",
      "Mostrar ubicación aproximada",
      "m² cub.",
      "Dorm.",
      "Baños",
      "No existe",
      "Crear nueva",
      "Si la creás, podés usarla ya; queda en revisión del superadmin",
      "Guardado automático como borrador",
      "Guardar borrador",
    ]);
    // Paso 2 y 3: se completan con el flujo real.
    await page.getByLabel("Dirección", { exact: true }).fill("San Martín 120");
    await page.getByRole("button", { name: "Crear nueva" }).click();
    await expect(page.getByText(`Creamos el barrio "${nuevo}"`)).toBeVisible();
    await page.getByRole("button", { name: "Guardar y seguir" }).click();
    await expect(page.getByRole("form", { name: "Datos de la publicación" })).toBeVisible();
    const step2 = await visibleText(page);
    const step2Missing = missing(step2, [
      "2 · Publicación",
      "Operación",
      "Moneda",
      "Precio",
      'Mostrar "Consultar precio" en lugar del precio',
      "Agente responsable",
      "Español",
      "Português · borrador",
      "Título",
      "Descripción",
    ]);
    // El prototipo "Errores al publicar": sin precio y sin foto. Se guarda el paso 2 sin precio y se publica desde el paso 3.
    await page.getByLabel("Título (Español)").fill(`Casa prototipo ${UNIQUE} con pileta`);
    await page
      .getByLabel("Descripción (Español)")
      .fill("Casa amplia en barrio tranquilo, con pileta, quincho y cochera para dos autos.");
    await page.getByRole("button", { name: "Guardar y seguir" }).click();
    await expect(page.getByLabel(/Elegí archivos/)).toBeVisible();
    await page.getByRole("button", { name: "Publicar", exact: true }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Para publicar" });
    await expect(alert).toBeVisible();
    const invalid = await visibleText(page);
    const invalidMissing = missing(invalid, [
      "Para publicar faltan 2 datos",
      "precio",
      "al menos una foto",
    ]);
    const step3 = invalid;
    const step3Missing = missing(step3, [
      "3 · Fotos",
      "Arrastrá fotos acá o tocá para elegir",
      "Arrastrar para ordenar",
      "texto alternativo por idioma (obligatorio en la portada)",
    ]);

    const found = {
      "paso 1": step1Missing,
      "paso 2": step2Missing,
      "error al publicar": invalidMissing,
      "paso 3": step3Missing,
    };
    console.log(
      `[Q-prototipo] P3 textos del prototipo ausentes en la app: ${JSON.stringify(found)}`,
    );
    test.info().annotations.push({ type: "Q-prototipo", description: JSON.stringify(found) });
    expect(found).toEqual(P3_KNOWN_DIFFERENCES);
    void addPhoto;
    void owner;
  });
});

/**
 * Diferencias conocidas P3 (prototipo -> app), por pantalla/estado, con lo que la app muestra en su lugar. Son de
 * redaccion o de alcance, no de comportamiento; el humano decide si alguna se corrige (ver reporte M3-07). Ademas
 * hay diferencias ESTRUCTURALES que esta prueba no mide: el prototipo es una sola pantalla con tres tarjetas y la
 * app es un asistente de tres pasos; el prototipo muestra un mapa para arrastrar el pin y la app, campos de
 * latitud y longitud; el prototipo guarda solo ("Guardado automatico como borrador") y la app tiene "Guardar
 * borrador" y "Guardar y seguir".
 */
const P3_KNOWN_DIFFERENCES: Record<string, string[]> = {
  // App: "Mostrar la dirección y el punto exacto en el sitio" (semantica invertida, mismo efecto: por defecto aproximada);
  // "m² cubiertos" y "Dormitorios" en vez de las abreviaturas; "queda en revisión de SmartProp" en vez de "del superadmin";
  // sin leyenda de guardado automatico (no hay autoguardado).
  "paso 1": [
    "Mostrar ubicación aproximada",
    "m² cub.",
    "Dorm.",
    "Si la creás, podés usarla ya; queda en revisión del superadmin",
    "Guardado automático como borrador",
  ],
  // App: la pestaña del idioma se llama "Português" y el estado de la traduccion se elige aparte.
  "paso 2": ["Português · borrador"],
  "error al publicar": [],
  // App: "Elegí archivos o arrastralos acá", botones "Mover antes/después" además del arrastre, y el texto alternativo
  // se rotula "Texto alternativo (Español) · obligatorio".
  "paso 3": [
    "Arrastrá fotos acá o tocá para elegir",
    "Arrastrar para ordenar",
    "texto alternativo por idioma (obligatorio en la portada)",
  ],
};
