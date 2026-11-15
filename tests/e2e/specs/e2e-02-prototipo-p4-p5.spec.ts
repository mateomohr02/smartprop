import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { loginAs } from "../support/catalog";
import { createManualLead } from "../support/leads";
import { openHydrated, submitLogin } from "../support/ui";

/**
 * Q-prototipo · P4, P5 y carga manual contra `docs/prototipo/index.html` (estrategia-pruebas §7.5: las diferencias se
 * reportan, no se arreglan cambiando el prototipo). Mismo metodo que `e2e-02-prototipo-p2-p3`: cada estado del
 * prototipo trae su lista de textos clave; la prueba los busca en la pantalla real y separa "coinciden" de las
 * diferencias DECLARADAS abajo, con su motivo. Falla si aparece una diferencia nueva o si una declarada deja de
 * existir (hay que actualizar la lista); no se relaja.
 *
 * Los textos de origen del trafico ("Google · orgánico", "Instagram · bio (UTM)", "ChatGPT") solo existen en leads que
 * llegan por el formulario del sitio (la carga manual no tiene atribucion): se verifican en E2E-01 (QA M5-06).
 */
const UNIQUE = Date.now().toString(36);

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
    return parts.join("\n").replace(/\s+/g, " ");
  });
}

const norm = (text: string): string => text.toLowerCase().normalize("NFC");
const missing = (text: string, expected: readonly string[]): string[] =>
  expected.filter((item) => !norm(text).includes(norm(item)));

/** Diferencias conocidas P4 (prototipo -> app). */
const P4_KNOWN_DIFFERENCES: Record<string, string> = {
  "hace 12 min":
    "El «Recibido» es la fecha y hora en la zona de la inmobiliaria, no un tiempo relativo.",
  "limitación conocida de D6":
    "El texto de ayuda del prototipo nombra la limitación; la app solo dice qué hace falta.",
};

/** Diferencias conocidas P5 (prototipo -> app). */
const P5_KNOWN_DIFFERENCES: Record<string, string> = {
  "Guardar nota": "El formulario registra una nota o una llamada: el botón se llama «Guardar».",
  "Agregar nota": "El título del formulario es «Registrar nota o llamada».",
  "Visto por":
    "El modelo solo guarda `seenAt` (cuándo), no quién lo vio: no se muestra «Visto por …».",
  "Paraná, ER": "La ciudad del visitante no existe en el modelo (decisión de contrato de M5).",
  "Email de confirmación enviado":
    "Solo aparece cuando el worker envió el email (leads del sitio, E2E-01); una carga manual no manda emails.",
};

test.describe.configure({ mode: "serial" });

test.describe("Q-prototipo · P4 y P5", () => {
  test("Q-prototipo · P4 · con leads, sin leads y carga manual coinciden con el prototipo salvo las diferencias declaradas", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, C } = world.tenants;
    const owner = await loginAs(api, world, A.owner);
    const nuevo = await createManualLead(api, owner, {
      name: `Laura G ${UNIQUE}`,
      phone: "+5493434000444",
    });
    await db.exec(`UPDATE "Lead" SET "seenAt" = NULL WHERE "id" = $1`, [nuevo.id]);
    const visita = await createManualLead(api, owner, {
      name: `Jorge P ${UNIQUE}`,
      phone: "+5493434000445",
    });
    await api.post(`/api/v1/leads/${visita.id}/transition`, {
      token: owner,
      data: { to: "contacted" },
    });
    await api.post(`/api/v1/leads/${visita.id}/transition`, {
      token: owner,
      data: { to: "visit_scheduled" },
    });
    const perdido = await createManualLead(api, owner, {
      name: `Pedro R ${UNIQUE}`,
      phone: "+5493434000446",
    });
    await api.post(`/api/v1/leads/${perdido.id}/transition`, {
      token: owner,
      data: { to: "lost", lostReason: "price" },
    });
    const sinAsignar = await createManualLead(api, owner, {
      name: `Carla M ${UNIQUE}`,
      phone: "+5493434000447",
    });
    await api.post(`/api/v1/leads/${sinAsignar.id}/transition`, {
      token: owner,
      data: { to: "contacted" },
    });

    await submitLogin(page, smartpropUrl, A.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await openHydrated(page, `${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    await expect(page.getByRole("link", { name: `Laura G ${UNIQUE}` })).toBeVisible();

    const data = await visibleText(page);
    const dataExpected = [
      "Leads",
      "Mis leads",
      "Todos los estados",
      "+ Cargar consulta",
      "Contacto",
      "Propiedad",
      "Origen",
      "Asignado",
      "Estado",
      "Recibido",
      "No leído",
      "Nuevo",
      "Visita agendada",
      "Contactado",
      "Perdido · precio",
      "Sin asignar",
      "WhatsApp (manual)",
    ];
    expect(missing(data, dataExpected), "textos de P4 (con leads) ausentes en la app").toEqual([]);
    expect(missing(data, ["hace 12 min"])).toEqual(["hace 12 min"]);

    // Carga manual.
    await page.getByRole("button", { name: "+ Cargar consulta" }).click();
    const manual = await visibleText(page);
    const manualMissing = missing(manual, [
      "Cargar consulta rápida",
      "Nombre",
      "Teléfono",
      "Origen",
      "WhatsApp",
      "Oficina",
      "Propiedad (opcional)",
      "Solo lo mínimo para que se use",
      "Cancelar",
      "Guardar",
      "limitación conocida de D6",
    ]);
    // El campo "Email" no está en el prototipo: la app lo suma (el schema pide email O teléfono).
    expect(await page.getByRole("dialog").getByLabel("Email").count()).toBe(1);
    await page.keyboard.press("Escape");

    // Sin leads: tenant C (activo, sin consultas).
    await page.context().clearCookies();
    await submitLogin(page, smartpropUrl, C.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await page.goto(`${smartpropUrl}/panel/leads`);
    await expect(page.getByText("Todavía no recibiste consultas")).toBeVisible();
    const empty = await visibleText(page);
    const emptyMissing = missing(empty, [
      "Todavía no recibiste consultas",
      "Cuando alguien escriba desde tu sitio, aparece acá y te avisamos por email",
      "También podés cargar consultas de WhatsApp o teléfono",
      "Cargar consulta",
    ]);

    const diffs = [...missing(data, ["hace 12 min"]), ...manualMissing, ...emptyMissing].sort();
    expect(diffs, "diferencias P4 no declaradas (o declaradas que ya no existen)").toEqual(
      Object.keys(P4_KNOWN_DIFFERENCES).sort(),
    );
  });

  test("Q-prototipo · P5 · detalle y 'marcar perdido' coinciden con el prototipo salvo las diferencias declaradas", async ({
    page,
    api,
    world,
    smartpropUrl,
  }) => {
    const { A } = world.tenants;
    const owner = await loginAs(api, world, A.owner);
    const lead = await createManualLead(api, owner, {
      name: `Laura G ${UNIQUE}`,
      phone: "+5493434000448",
      email: `laura.g.${UNIQUE}@example.com`,
      message: "Hola, ¿acepta permuta?",
    });
    await submitLogin(page, smartpropUrl, A.owner.email, world.password);
    await expect(page).toHaveURL(`${smartpropUrl}/panel`);
    await openHydrated(page, `${smartpropUrl}/panel/leads/${lead.id}`);
    await expect(page.getByRole("heading", { name: `Laura G ${UNIQUE}`, level: 1 })).toBeVisible();

    const data = await visibleText(page);
    const dataExpected = [
      "Cambiar estado",
      "Perdido…",
      "Contacto",
      "Abrir WhatsApp",
      "Interés",
      "Atribución",
      "Asignado a",
      "Línea de tiempo",
      "Consulta recibida",
      "Hola, ¿acepta permuta?",
      "Agendar visita",
      "Contactado",
      "Nuevo",
    ];
    const absent = Object.keys(P5_KNOWN_DIFFERENCES);
    const dataMissing = missing(data, [...dataExpected, ...absent]);

    await page.getByRole("button", { name: "Perdido…" }).click();
    const lost = await visibleText(page);
    const lostMissing = missing(lost, [
      "¿Por qué se perdió?",
      "Obligatorio (se usa en métricas)",
      "Precio",
      "Ubicación",
      "Financiación",
      "No respondió",
      "Operó en otro lado",
      "Otro",
      "Cancelar",
      "Marcar perdido",
    ]);
    expect(lostMissing, "textos del modal de pérdida ausentes en la app").toEqual([]);
    expect([...dataMissing].sort()).toEqual([...absent].sort());
  });
});
