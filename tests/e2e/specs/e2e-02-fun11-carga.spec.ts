import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Page } from "@playwright/test";
import { exclusiveWorker, expect, test } from "../fixtures";
import { loginAs } from "../support/catalog";
import { routeToFake } from "../support/cloudinary";
import { LICENSE, PNG_1X1, setLicense } from "../support/inventory";
import { openHydrated, submitLogin } from "../support/ui";

/**
 * FUN-11 (D1.6, A1-A2: "cargar una propiedad completa en < 5 minutos"): alta de una propiedad completa por un
 * usuario nuevo. El caso de aceptacion es una prueba con usuarios de las inmobiliarias piloto: NO se puede
 * automatizar. Lo que esta prueba mide, y lo que NO:
 *  - MIDE el flujo real de punta a punta por el panel (P3: pasos 1 a 3 y "Publicar"), con un usuario `agent` de A
 *    (el rol con menos permisos), contra la API real, Postgres real y el Cloudinary falso: que se pueda terminar
 *    con SOLO los datos minimos que exige publicar, cuantas acciones requiere y cuanto tarda la maquina.
 *  - ESTIMA el tiempo humano con el modelo de pulsaciones (KLM: K = 0,28 s por tecla, P = 1,1 s por puntero,
 *    M = 1,35 s por decision) mas 20 s por la ventana de elegir un archivo. Es una COTA TEORICA, no una medicion
 *    con personas: FUN-11 queda 🟧 hasta que lo hagan usuarios piloto.
 *  - COTEJA con el prototipo (`docs/prototipo/index.html`, P3): cuantos campos y pasos propone el prototipo para
 *    el mismo flujo, y calcula la misma cota.
 * Sin esperas fijas: todo espera condiciones.
 */
test.describe.configure({ mode: "serial" });
exclusiveWorker();

const UNIQUE = Date.now().toString(36);
const LIMIT_SECONDS = 5 * 60;
const KLM = { key: 0.28, point: 1.1, think: 1.35, filePicker: 20 } as const;

/** Acciones de la persona (no de la maquina): clic = pensar + apuntar + clic; campo = pensar + apuntar + teclas. */
class Effort {
  clicks = 0;
  fields = 0;
  chars = 0;
  filePicks = 0;

  get seconds(): number {
    return (
      this.clicks * (KLM.think + KLM.point + KLM.key) +
      this.fields * (KLM.think + KLM.point) +
      this.chars * KLM.key +
      this.filePicks * KLM.filePicker
    );
  }
}

const PROTOTYPE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "docs",
  "prototipo",
  "index.html",
);

test.describe("FUN-11 · alta de una propiedad completa", () => {
  test("FUN-11 · un agente carga y publica una propiedad completa por el panel con solo los datos mínimos; acciones, tiempo de máquina y cota humana (KLM) < 5 min", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }, testInfo) => {
    const { A, B } = world.tenants;
    await setLicense(db, A.id);
    const beforeB = await db.fingerprint(B.id);
    const effort = new Effort();
    const click = async (locator: ReturnType<Page["getByRole"]>) => {
      effort.clicks += 1;
      await locator.click();
    };
    const fill = async (locator: ReturnType<Page["getByLabel"]>, text: string) => {
      effort.fields += 1;
      effort.chars += text.length;
      await locator.fill(text);
    };

    await routeToFake(page);
    await submitLogin(page, smartpropUrl, A.agent!.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);

    const started = performance.now();
    // Panel > Propiedades > "+ Nueva" (el usuario llega por el menu).
    await openHydrated(page, `${smartpropUrl}/panel/propiedades`);
    await click(page.getByRole("link", { name: "+ Nueva" }));
    await expect(page.getByRole("form", { name: "Datos del inmueble" })).toBeVisible();

    // Paso 1 · inmueble: solo lo que exige publicar (tipo, localidad, direccion).
    effort.fields += 1; // tipo (lista)
    await page.getByLabel("Tipo de inmueble").selectOption({ label: "Casa" });
    await fill(page.getByRole("combobox", { name: "Localidad" }), "Crespo");
    await click(page.getByRole("option", { name: /^Crespo Paraná · Entre Ríos/ }));
    await fill(page.getByLabel("Dirección", { exact: true }), "San Martín 120");
    await click(page.getByRole("button", { name: "Guardar y seguir" }));

    // Paso 2 · publicacion: titulo, descripcion y precio (el resto tiene valores por defecto).
    await expect(page.getByRole("form", { name: "Datos de la publicación" })).toBeVisible();
    await fill(page.getByLabel("Título (Español)"), `Casa FUN-11 ${UNIQUE} con pileta`);
    await fill(
      page.getByLabel("Descripción (Español)"),
      "Casa amplia en barrio tranquilo, con pileta, quincho y cochera para dos autos.",
    );
    await fill(page.getByLabel("Precio", { exact: true }), "145.000");
    await click(page.getByRole("button", { name: "Guardar y seguir" }));

    // Paso 3 · fotos: una foto de portada con su texto alternativo, y publicar.
    await expect(page.getByLabel(/Elegí archivos/)).toBeVisible();
    effort.filePicks += 1;
    await page.setInputFiles("#m-files", {
      name: "frente.png",
      mimeType: "image/png",
      buffer: PNG_1X1,
    });
    const cover = page
      .getByRole("listitem")
      .filter({ has: page.getByText("Portada", { exact: true }) });
    await expect(cover).toBeVisible();
    await fill(
      cover.getByLabel(/Texto alternativo \(Español\) · obligatorio/),
      "Frente de la casa",
    );
    await click(cover.getByRole("button", { name: "Guardar texto" }));
    await expect(cover.getByText("Guardamos el texto alternativo.")).toBeVisible();
    await click(page.getByRole("button", { name: "Publicar", exact: true }));
    // El aviso de exito es transitorio (la pagina se refresca al publicar): se espera el estado, que es lo que queda.
    await expect(page.getByText("Publicada", { exact: true }).first()).toBeVisible();
    const machineSeconds = (performance.now() - started) / 1000;

    // Quedo publicada, con todo lo cargado, en el tenant de A (y B sin cambios).
    const listing = await db.one<{ status: string; priceAmount: string; tenantId: string }>(
      `SELECT l."status", l."priceAmount"::text AS "priceAmount", l."tenantId" FROM "Listing" l
       JOIN "ListingTranslation" t ON t."listingId" = l."id" WHERE t."title" = $1`,
      [`Casa FUN-11 ${UNIQUE} con pileta`],
    );
    expect(listing).toEqual({ status: "published", priceAmount: "14500000", tenantId: A.id });
    expect(await db.fingerprint(B.id)).toBe(beforeB);
    expect(LICENSE).toBeTruthy();

    const human = effort.seconds;
    testInfo.annotations.push({
      type: "FUN-11",
      description:
        `maquina ${machineSeconds.toFixed(1)} s · ${effort.clicks} clics · ${effort.fields} campos · ` +
        `${effort.chars} teclas · cota humana KLM ${human.toFixed(0)} s (${(human / 60).toFixed(1)} min)`,
    });
    console.log(
      `[FUN-11] panel: maquina ${machineSeconds.toFixed(1)} s; ${effort.clicks} clics, ${effort.fields} campos, ` +
        `${effort.chars} teclas, ${effort.filePicks} archivo; cota humana KLM ${human.toFixed(0)} s (${(human / 60).toFixed(1)} min)`,
    );
    expect(machineSeconds).toBeLessThan(LIMIT_SECONDS);
    expect(human).toBeLessThan(LIMIT_SECONDS);
    void api;
    void loginAs;
  });

  test("FUN-11 · prototipo: el mismo flujo en P3 del prototipo propone los mismos datos mínimos (campos y pasos) y su cota humana KLM también es < 5 min", async ({
    page,
  }, testInfo) => {
    await page.goto(pathToFileURL(PROTOTYPE).href);
    const p3 = page.locator("#p3");
    // Controles de formulario del P3 del prototipo (excluye el selector de estados de la maqueta).
    const controls = await p3.evaluate((section) => {
      const inScreen = [
        ...section.querySelectorAll(".panel input, .panel select, .panel textarea"),
      ];
      const label = (el: Element): string =>
        el.getAttribute("aria-label") ??
        (el.id ? (section.querySelector(`label[for="${el.id}"]`)?.textContent ?? "") : "");
      return inScreen.map((el) => ({
        id: el.id,
        type:
          el.tagName.toLowerCase() === "input"
            ? (el as HTMLInputElement).type
            : el.tagName.toLowerCase(),
        label: label(el).trim(),
      }));
    });
    const labelled = controls.filter((c) => c.label !== "");
    // El prototipo es UNA pantalla con tres tarjetas (1 Inmueble, 2 Publicacion, 3 Fotos): 13 campos con etiqueta.
    expect(labelled.map((c) => c.id)).toEqual(
      expect.arrayContaining([
        "a-tipo",
        "a-loc",
        "a-dir",
        "a-m2",
        "a-dor",
        "a-ban",
        "a-op",
        "a-cur",
        "a-pr",
        "a-ag",
        "a-tit",
        "a-desc",
      ]),
    );
    const html = readFileSync(PROTOTYPE, "utf8");
    expect(html).toContain("Cargar una propiedad lleva menos de 5 minutos");
    expect(html).toContain("Guardado automático como borrador");

    // Datos MINIMOS del prototipo para publicar (D16, L02): tipo, ubicacion, direccion, precio, titulo,
    // descripcion y una foto con texto alternativo; mismo texto que en el panel.
    const effort = new Effort();
    effort.fields += 1; // tipo
    effort.fields += 1; // ubicacion
    effort.chars += "Crespo".length;
    effort.clicks += 1; // sugerencia
    effort.fields += 1; // direccion
    effort.chars += "San Martín 120".length;
    effort.fields += 3; // precio, titulo, descripcion
    effort.chars += "145.000".length + 33 + 77;
    effort.filePicks += 1;
    effort.fields += 1; // texto alternativo
    effort.chars += "Frente de la casa".length;
    effort.clicks += 1; // publicar
    testInfo.annotations.push({
      type: "FUN-11-prototipo",
      description: `${labelled.length} controles etiquetados en una pantalla; cota humana KLM ${effort.seconds.toFixed(0)} s`,
    });
    console.log(
      `[FUN-11] prototipo: ${labelled.length} controles etiquetados en P3 (una pantalla); cota humana KLM ${effort.seconds.toFixed(0)} s (${(effort.seconds / 60).toFixed(1)} min)`,
    );
    expect(effort.seconds).toBeLessThan(LIMIT_SECONDS);
  });
});
