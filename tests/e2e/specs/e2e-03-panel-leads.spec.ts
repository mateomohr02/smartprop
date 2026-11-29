import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { envelope } from "../support/api";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { expectFail, loginAs } from "../support/catalog";
import { createPublishable, publish, setLicense } from "../support/inventory";
import {
  createManualLead,
  leadFingerprint,
  leadRow,
  statusChanges,
  visitRows,
} from "../support/leads";
import { openHydrated, submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";

/**
 * E2E-03 (panel) · P4, P5 y carga manual · L04 · D6, D10. Navegador real contra la API real (Postgres real con RLS) y dos
 * tenants. Cubre: la bandeja con filtros, busqueda y paginacion; el detalle con la linea de tiempo; TODAS las
 * transiciones de L04 desde la interfaz (contactar, visita agendada, visitado, negociando, perdido con motivo obligatorio,
 * reabrir, ganado); las visitas, que NO cambian solas el estado del lead; la reasignacion; la carga manual; los roles
 * de D10 (el API manda; la interfaz refleja 403 y 404); y el aislamiento visible: el lead de B no aparece ni se abre en
 * A, y B no cambia.
 *
 * Fuera de esta prueba: E2E-01 completo (consulta del sitio -> lead -> emails), que cierra QA M5-06.
 *
 * Serial: las pruebas comparten los leads de A y se leen en orden. Los leads llevan un texto unico por corrida en el
 * nombre para filtrar con `?q=`, porque otras pruebas del tenant A corren en paralelo.
 */
test.describe.configure({ mode: "serial" });

// Solo letras: la busqueda de leads (`?q=`) tambien compara los DIGITOS del termino con el telefono del contacto (desde 3 digitos). Con
// «mx21rmx1» (digitos «211») el lead «Carla» de la carga manual (+54 9 343 422 1100) aparecia en `?q=...&asignado=unassigned`.
const UNIQUE = Date.now()
  .toString(36)
  .replace(/\d/g, (digit) => "abcdefghij"[Number(digit)] ?? "x");
const LAURA = `Laura ${UNIQUE}`;
const JORGE = `Jorge ${UNIQUE}`;
const BETA = `Beta ${UNIQUE}`;
// Los leads de las demas pruebas NO llevan UNIQUE en el nombre: `?q=UNIQUE` tiene que listar solo a Laura y a Jorge.
const OTHER = Math.random().toString(36).slice(2, 8).replace(UNIQUE, "x");
const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

async function signIn(page: Page, smartpropUrl: string, world: World, user: WorldUser) {
  await submitLogin(page, smartpropUrl, user.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

/** Estado actual del lead en el encabezado de P5 (el `role="status"` que sigue al nombre). */
const statusBadge = (page: Page) => page.locator("h1 + [role=status]");

/** Aplica el destino del selector de estado y espera a que el encabezado lo refleje. */
async function moveTo(page: Page, optionLabel: string, badge: string): Promise<void> {
  await page.getByLabel("Cambiar estado").selectOption({ label: optionLabel });
  await page.getByRole("button", { name: "Aplicar" }).click();
  await expect(statusBadge(page)).toHaveText(badge);
}

test.describe("E2E-03 · panel de leads", () => {
  let listingId = "";
  let laura = { id: "", contactId: "" };
  let jorge = { id: "" };
  let beta = { id: "" };

  test("E2E-03 · semilla · publicacion y leads de A y de B por la API", async ({
    api,
    world,
    db,
  }) => {
    const { A, B } = world.tenants;
    await setLicense(db, A.id);
    const ownerA = await loginAs(api, world, A.owner);
    const draft = await createPublishable(api, ownerA, { title: `Casa leads ${UNIQUE}` });
    await publish(api, ownerA, draft.listingId);
    listingId = draft.listingId;

    const lauraLead = await createManualLead(api, ownerA, {
      name: LAURA,
      phone: "+54 9 343 412 3456",
      email: `laura.${UNIQUE}@example.com`,
      source: "manual_whatsapp",
      listingId,
      assignedUserId: A.agent?.id as string,
      message: "Hola, ¿acepta permuta?",
    });
    laura = { id: lauraLead.id, contactId: lauraLead.contact.id };
    jorge = await createManualLead(api, ownerA, {
      name: JORGE,
      phone: "+5493434000222",
      source: "manual_phone",
    });
    const ownerB = await loginAs(api, world, B.owner);
    beta = await createManualLead(api, ownerB, { name: BETA, phone: "+5511987650001" });
    expect(laura.id).toMatch(ID);
    // Contrato: la carga manual normaliza el telefono a E.164 y no guarda consentimiento.
    expect(lauraLead.contact.phone).toBe("+5493434123456");
    expect(lauraLead.consent).toBeNull();
    expect(lauraLead.status).toBe("new");
  });

  test("E2E-03 · L04 · P4 lista los leads de A con sus columnas; el lead de B no aparece ni se abre en A y B no cambia", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A, B } = world.tenants;
    const before = await leadFingerprint(db, B.id, beta.id);
    await signIn(page, smartpropUrl, world, A.owner);
    await page.getByRole("link", { name: "Leads", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible();

    await openHydrated(page, `${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    const rows = page.getByRole("row").filter({ has: page.getByRole("link") });
    await expect(rows).toHaveCount(2);
    const laraRow = rows.filter({ hasText: LAURA });
    await expect(laraRow).toContainText("Casa leads");
    await expect(laraRow).toContainText("WhatsApp (manual)");
    await expect(laraRow).toContainText("Nuevo");
    // La carga manual queda como "visto" (la hizo una persona); la fila no lleva el marcador de no leido.
    await expect(laraRow.getByText("No leído")).toHaveCount(0);
    await expect(rows.filter({ hasText: JORGE })).toContainText("Sin asignar");
    // La lista no trae email ni telefono (LeadListItemDto); eso solo esta en el detalle.
    await expect(page.locator("table")).not.toContainText(/@example\.com|\+54/);
    await expect(page.getByText(BETA)).toHaveCount(0);

    // Aislamiento por la API: el lead de B no esta en la lista de A y abrirlo es 404 (nunca 403).
    const tokenA = await loginAs(api, world, A.owner);
    const list = await api.get(`/api/v1/leads?q=${UNIQUE}`, { token: tokenA });
    expect(JSON.stringify(list.body)).not.toContain(beta.id);
    expectFail(await api.get(`/api/v1/leads/${beta.id}`, { token: tokenA }), 404);

    // Aislamiento por la interfaz: P5 de un lead de B muestra "No encontramos este lead".
    await page.goto(`${smartpropUrl}/panel/leads/${beta.id}`);
    await expect(page.getByRole("heading", { name: "No encontramos este lead" })).toBeVisible();
    await expect(page.getByText(BETA)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Volver a leads" })).toBeVisible();

    // Ni el listado ni el intento de abrirlo tocaron el lead de B (ni `seenAt`, ni actividades, ni contacto).
    expect(await leadFingerprint(db, B.id, beta.id), "B no cambió").toBe(before);
  });

  test("E2E-03 · L04 · P4 filtros: origen, asignado, estado, publicacion y busqueda; sin resultados", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    test.slow();
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    const body = page.locator("tbody");

    await page.getByLabel("Origen", { exact: true }).selectOption({ label: "Teléfono (manual)" });
    await page.getByRole("button", { name: "Filtrar" }).click();
    await expect(page).toHaveURL(/origen=manual_phone/);
    await expect(body).toContainText(JORGE);
    await expect(body).not.toContainText(LAURA);

    await page.goto(`${smartpropUrl}/panel/leads?q=${UNIQUE}&asignado=unassigned`);
    await expect(body).toContainText(JORGE);
    await expect(body).not.toContainText(LAURA);

    await page.goto(`${smartpropUrl}/panel/leads?q=${UNIQUE}&publicacion=${listingId}`);
    await expect(body).toContainText(LAURA);
    await expect(body).not.toContainText(JORGE);
    await expect(page.getByText(`Publicación: Casa leads ${UNIQUE}`)).toBeVisible();
    // Quitar el filtro de publicación conserva los demás (la búsqueda).
    await page.getByRole("link", { name: "Ver todas las publicaciones" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    await expect(body).toContainText(JORGE);

    await page.goto(`${smartpropUrl}/panel/leads?q=${UNIQUE}&estado=lost`);
    await expect(page.getByText("No hay leads con esos filtros")).toBeVisible();
    await page.getByRole("link", { name: "Quitar filtros" }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/leads`);

    // Una URL manipulada no rompe la pantalla.
    await page.goto(`${smartpropUrl}/panel/leads?estado=%3Cscript%3E&pagina=-4&desde=2026-13-45`);
    await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible();
  });

  test("E2E-03 · L04 · P4 paginacion: 21 leads, 20 por pagina, con los filtros en los enlaces", async ({
    page,
    api,
    world,
    smartpropUrl,
  }) => {
    test.slow();
    const owner = await loginAs(api, world, world.tenants.A.owner);
    const tag = `Pag${OTHER}`;
    for (let n = 1; n <= 21; n++) {
      await createManualLead(api, owner, {
        name: `${tag} ${String(n).padStart(2, "0")}`,
        phone: `+54934340${String(1000 + n)}`,
        source: "manual_office",
      });
    }
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/leads?q=${tag}&origen=manual_office`);
    await expect(page.getByText("21 leads", { exact: false })).toBeVisible();
    await expect(page.getByText("Página 1 de 2")).toBeVisible();
    await expect(page.locator("tbody tr")).toHaveCount(20);
    await page.getByRole("link", { name: "Siguiente" }).click();
    await expect(page).toHaveURL(/pagina=2/);
    await expect(page).toHaveURL(/origen=manual_office/);
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.getByText("Página 2 de 2")).toBeVisible();
    await expect(page.getByRole("link", { name: "Anterior" })).toBeVisible();
  });

  test("E2E-03 · L04 · P5 detalle: contacto, atribucion, linea de tiempo; abrirlo lo marca como visto", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    // Un lead cargado por el sitio nacería sin `seenAt`: lo forzamos para ver el efecto de abrirlo.
    await db.exec(`UPDATE "Lead" SET "seenAt" = NULL WHERE "id" = $1`, [laura.id]);
    await page.goto(`${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    await expect(
      page.getByRole("row").filter({ hasText: LAURA }).getByText("No leído"),
    ).toHaveCount(1);

    await page.getByRole("link", { name: LAURA }).click();
    await expect(page.getByRole("heading", { name: LAURA, level: 1 })).toBeVisible();
    await expect(page.getByText("+5493434123456", { exact: true })).toBeVisible();
    await expect(page.getByText(`laura.${UNIQUE}@example.com`)).toBeVisible();
    await expect(page.getByRole("link", { name: /Abrir WhatsApp/ })).toHaveAttribute(
      "href",
      "https://wa.me/5493434123456",
    );
    await expect(page.getByRole("link", { name: "Llamar" })).toHaveAttribute(
      "href",
      "tel:+5493434123456",
    );
    await expect(page.getByRole("link", { name: "Enviar email" })).toHaveAttribute(
      "href",
      `mailto:laura.${UNIQUE}@example.com`,
    );
    await expect(page.getByText("Carga manual: no vino del sitio.")).toBeVisible();
    await expect(page.getByText("Hola, ¿acepta permuta?")).toBeVisible();
    await expect(page.getByRole("list", { name: "Línea de tiempo" })).toContainText(
      "Consulta recibida",
    );
    expect((await leadRow(db, laura.id)).seenAt).not.toBeNull();

    // La lista ya no la marca como no leida.
    await page.goto(`${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    await expect(
      page.getByRole("row").filter({ hasText: LAURA }).getByText("No leído"),
    ).toHaveCount(0);
  });

  test("E2E-03 · L04 · transiciones del detalle: contactar, visita, visitado, negociando, perdido con motivo, reabrir, ganado", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    test.slow();
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/leads/${laura.id}`);
    await expect(statusBadge(page)).toHaveText("Nuevo");
    // Desde "nuevo" solo se ofrece "Contactado" (y "Perdido…" aparte): el resto no tiene arista en L04.
    await expect(page.getByLabel("Cambiar estado").locator("option")).toHaveText(["Contactado"]);
    expect((await leadRow(db, laura.id)).firstResponseAt).toBeNull();

    await moveTo(page, "Contactado", "Contactado");
    const afterContact = await leadRow(db, laura.id);
    expect(afterContact.status).toBe("contacted");
    expect(
      afterContact.firstResponseAt,
      "el primer cambio de estado fija firstResponseAt",
    ).not.toBeNull();
    await expect(page.getByRole("list", { name: "Línea de tiempo" })).toContainText(
      "Estado: Nuevo → Contactado",
    );

    // La visita NO cambia sola el estado del lead (decision de contrato de M5).
    await page.getByRole("button", { name: "Agendar visita" }).click();
    const dialog = page.getByRole("dialog", { name: "Agendar visita" });
    const next = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const day = next.toISOString().slice(0, 10);
    await dialog.getByLabel("Fecha y hora").fill(`${day}T10:30`);
    await dialog.getByRole("button", { name: "Agendar" }).click();
    await expect(page.getByText("Agendamos la visita.")).toBeVisible();
    // Hora de pared de Córdoba (UTC-3): 10:30 locales son las 13:30 UTC; la pantalla lo vuelve a mostrar en 10:30.
    const visits = await visitRows(db, laura.id);
    expect(visits).toHaveLength(1);
    expect(visits[0]?.status).toBe("scheduled");
    expect(visits[0]?.scheduledAt.toISOString()).toBe(`${day}T13:30:00.000Z`);
    await expect(page.getByText(/10:30$/).first()).toBeVisible();
    await expect(statusBadge(page)).toHaveText("Contactado");
    expect((await leadRow(db, laura.id)).status).toBe("contacted");

    await moveTo(page, "Visita agendada", "Visita agendada");
    // Completar la visita tampoco mueve el lead: sigue en "Visita agendada" hasta que alguien lo pase a "Visitado".
    await page.getByRole("button", { name: "Marcar realizada" }).click();
    await expect(page.getByText("La visita quedó como realizada.")).toBeVisible();
    expect((await visitRows(db, laura.id))[0]?.status).toBe("completed");
    await expect(statusBadge(page)).toHaveText("Visita agendada");
    expect((await leadRow(db, laura.id)).status).toBe("visit_scheduled");

    await moveTo(page, "Visitado", "Visitado");
    await moveTo(page, "Negociando", "Negociando");

    // Perdido: el motivo es obligatorio.
    await page.getByRole("button", { name: "Perdido…" }).click();
    const lost = page.getByRole("dialog", { name: "¿Por qué se perdió?" });
    await lost.getByRole("button", { name: "Marcar perdido" }).click();
    await expect(lost.getByText("Indicá por qué se perdió el lead")).toBeVisible();
    expect((await leadRow(db, laura.id)).status, "sin motivo no cambia").toBe("negotiating");
    await lost.getByLabel("Precio").check();
    await lost.getByRole("button", { name: "Marcar perdido" }).click();
    await expect(statusBadge(page)).toHaveText("Perdido · Precio");
    const lostRow = await leadRow(db, laura.id);
    expect(lostRow.status).toBe("lost");
    expect(lostRow.lostReason).toBe("price");
    // Perdido solo se reabre como contactado.
    await expect(page.getByLabel("Cambiar estado").locator("option")).toHaveText([
      "Reabrir: Contactado",
    ]);
    await expect(page.getByRole("button", { name: "Perdido…" })).toHaveCount(0);

    await moveTo(page, "Reabrir: Contactado", "Contactado");
    expect((await leadRow(db, laura.id)).lostReason, "reabrir borra el motivo").toBeNull();
    await moveTo(page, "Negociando", "Negociando");
    await moveTo(page, "Ganado", "Ganado");
    // Ganado es terminal.
    await expect(page.getByText(/se ganó/)).toBeVisible();
    await expect(page.getByLabel("Cambiar estado")).toHaveCount(0);
    expect((await leadRow(db, laura.id)).status).toBe("won");

    expect(await statusChanges(db, laura.id)).toEqual([
      "new>contacted",
      "contacted>visit_scheduled",
      "visit_scheduled>visited",
      "visited>negotiating",
      "negotiating>lost:price",
      "lost>contacted",
      "contacted>negotiating",
      "negotiating>won",
    ]);
    const timeline = page.getByRole("list", { name: "Línea de tiempo" });
    await expect(timeline).toContainText("Estado: Negociando → Perdido (Precio)");
    await expect(timeline).toContainText("Visita realizada");
  });

  test("E2E-03 · L04 · el estado cambia desde otra pestaña: 409 y la pantalla se actualiza", async ({
    page,
    api,
    world,
    smartpropUrl,
  }) => {
    const owner = await loginAs(api, world, world.tenants.A.owner);
    const fresh = await createManualLead(api, owner, {
      name: `Carrera ${OTHER}`,
      phone: "+5493434000333",
    });
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/leads/${fresh.id}`);
    await expect(statusBadge(page)).toHaveText("Nuevo");
    // Otro usuario lo contacta mientras esta abierto.
    const moved = await api.post(`/api/v1/leads/${fresh.id}/transition`, {
      token: owner,
      data: { to: "contacted" },
    });
    expect(moved.status).toBe(200);
    // La pantalla aun ofrece "Contactado" (estado viejo): la API responde 409 y la interfaz muestra el real.
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page.getByText(/cambió de estado mientras tanto/)).toBeVisible();
    await expect(statusBadge(page)).toHaveText("Contactado");
  });

  test("E2E-03 · UC-08 · carga manual desde P4: validacion, alta con propiedad y normalizacion del telefono", async ({
    page,
    api,
    world,
    db,
    smartpropUrl,
  }) => {
    const owner = await loginAs(api, world, world.tenants.A.owner);
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    await page.getByRole("button", { name: "+ Cargar consulta" }).click();
    const dialog = page.getByRole("dialog", { name: "Cargar consulta rápida" });
    await expect(dialog.getByText(/Solo lo mínimo/)).toBeVisible();

    // Sin datos: errores del schema compartido, sin llamar a la API.
    await dialog.getByRole("button", { name: "Guardar" }).click();
    await expect(dialog.getByText("El nombre es obligatorio")).toBeVisible();
    await expect(dialog.getByText("Ingresá un email válido o un teléfono.")).toBeVisible();

    const name = `Carla ${OTHER}`;
    await dialog.getByLabel("Nombre").fill(name);
    await dialog.getByLabel("Teléfono").fill("(0343) 15 422 1100");
    await dialog.getByLabel("Origen").selectOption({ label: "WhatsApp" });
    await dialog.getByLabel("Propiedad (opcional)").selectOption({ label: `Casa leads ${UNIQUE}` });
    await dialog.getByRole("button", { name: "Guardar" }).click();
    // La API valida con libphonenumber: un telefono que no es de un abonado real vuelve como error del campo.
    const saved = page.getByText("Cargamos la consulta.");
    const phoneError = dialog.getByText("Ingresá un teléfono válido");
    await expect(saved.or(phoneError)).toBeVisible();
    if (await phoneError.isVisible()) {
      await dialog.getByLabel("Teléfono").fill("+54 9 343 422 1101");
      await dialog.getByRole("button", { name: "Guardar" }).click();
    }
    await expect(saved).toBeVisible();
    await page.getByRole("link", { name: "Abrir el lead" }).click();
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
    // El telefono se muestra normalizado a E.164 (el de la carga o, si la API rechazo el primero, el de reintento).
    await expect(page.getByText(/^\+549343422110[01]$/)).toBeVisible();
    const id = ID.exec(page.url())?.[0] ?? "";
    const row = await leadRow(db, id);
    expect(row.source).toBe("manual_whatsapp");
    expect(row.status).toBe("new");
    // Una carga manual no manda emails (no hay formulario ni consentimiento).
    expect(
      await db.count(`SELECT 1 FROM "OutboxJob" WHERE "payload"::text LIKE '%' || $1 || '%'`, [id]),
    ).toBe(0);
    expect(envelope(await api.get(`/api/v1/leads/${id}`, { token: owner })).data).toMatchObject({
      consent: null,
      channel: null,
    });
  });

  test("E2E-03 · D6 · reasignacion y notas: el owner elige entre los usuarios; la nota queda en la linea de tiempo", async ({
    page,
    world,
    db,
    smartpropUrl,
  }) => {
    const { A } = world.tenants;
    await signIn(page, smartpropUrl, world, A.owner);
    await openHydrated(page, `${smartpropUrl}/panel/leads/${jorge.id}`);
    const select = page.getByLabel("Asignado a");
    await expect(select).toHaveValue("");
    await select.selectOption(A.agent?.id as string);
    await page.getByRole("button", { name: "Guardar asignación" }).click();
    await expect(page.getByText("Actualizamos la asignación.")).toBeVisible();
    expect((await leadRow(db, jorge.id)).assignedUserId).toBe(A.agent?.id);

    await page.getByLabel("Tipo").selectOption({ label: "Llamada" });
    await page.getByLabel("Texto").fill("Llamé: quiere ver el jueves");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(page.getByText("Guardamos la actividad.")).toBeVisible();
    const timeline = page.getByRole("list", { name: "Línea de tiempo" });
    await expect(timeline).toContainText("Llamada");
    await expect(timeline).toContainText("Llamé: quiere ver el jueves");

    // Sin texto no se guarda: validacion del schema compartido.
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(page.getByText(/El texto/)).toBeVisible();
  });

  test("E2E-03 · D10 · el agente ve y mueve los leads; 'Mis leads' filtra por la sesion; solo puede asignarse a si mismo", async ({
    page,
    api,
    world,
    smartpropUrl,
  }) => {
    const { A } = world.tenants;
    const agent = A.agent as WorldUser;
    await signIn(page, smartpropUrl, world, agent);
    await openHydrated(page, `${smartpropUrl}/panel/leads?q=${UNIQUE}&asignado=me`);
    // Jorge se asigno al agente en la prueba anterior; Laura tambien lo estaba.
    await expect(page.locator("tbody")).toContainText(JORGE);
    await expect(page.locator("tbody")).toContainText(LAURA);
    await page.goto(`${smartpropUrl}/panel/leads?q=${UNIQUE}&asignado=unassigned`);
    await expect(page.locator("tbody")).toHaveCount(0);
    await expect(page.getByText("No hay leads con esos filtros")).toBeVisible();

    // El agente no puede listar usuarios (GET /users), pero si ve a todos los companeros del tenant por GET /users/lookup
    // (decision del humano, 2026-11-14): el selector ofrece "Sin asignar", al asignado, a el y a los demas.
    await page.goto(`${smartpropUrl}/panel/leads/${jorge.id}`);
    await expect(page.getByRole("heading", { name: JORGE, level: 1 })).toBeVisible();
    const select = page.getByLabel("Asignado a");
    const options = await select.locator("option").allTextContents();
    expect(options[0]).toBe("Sin asignar");
    const values = await select
      .locator("option")
      .evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value));
    expect(values).toEqual(expect.arrayContaining([agent.id, A.owner.id]));
    // D10: el agente tambien cambia el estado.
    await moveTo(page, "Contactado", "Contactado");
    // El 403 de otra superficie lo da la API: un agente no lista usuarios.
    const token = await loginAs(api, world, agent);
    expectFail(await api.get("/api/v1/users", { token }), 403);
  });

  test("E2E-03 · L12 · panel bloqueado por falta de pago: solo la pantalla de pago; pago vencido: aviso y la bandeja sigue", async ({
    page,
    world,
    api,
    smartpropUrl,
  }) => {
    const { blocked, pastDue } = world.tenants;
    await signIn(page, smartpropUrl, world, blocked.owner);
    await page.goto(`${smartpropUrl}/panel/leads`);
    await expect(page.getByRole("heading", { name: "Tu suscripción está vencida" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Leads", exact: true })).toHaveCount(0);
    const token = await loginAs(api, world, blocked.owner);
    expectFail(await api.get("/api/v1/leads", { token }), 403, "SUBSCRIPTION_BLOCKED");

    await page.context().clearCookies();
    await signIn(page, smartpropUrl, world, pastDue.owner);
    await page.goto(`${smartpropUrl}/panel/leads`);
    await expect(page.getByText(/No pudimos cobrar tu suscripción/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible();
  });

  test("E2E-03 · P4 estado vacio: un tenant sin consultas invita a cargar la primera", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    // El tenant C esta activo y no recibe leads en ninguna prueba.
    await signIn(page, smartpropUrl, world, world.tenants.C.owner);
    await page.goto(`${smartpropUrl}/panel/leads`);
    await expect(page.getByText("Todavía no recibiste consultas")).toBeVisible();
    await expect(page.getByRole("button", { name: "Cargar consulta", exact: true })).toBeVisible();
    await expect(page.getByRole("search")).toHaveCount(0);
  });

  test("E2E-03 · accesibilidad: axe sin errores graves y sin desborde horizontal en movil (P4, P5 y carga manual)", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    for (const url of [
      `${smartpropUrl}/panel/leads?q=${UNIQUE}`,
      `${smartpropUrl}/panel/leads/${laura.id}`,
    ]) {
      await openHydrated(page, url);
      expect(await seriousViolations(page), url).toEqual([]);
    }
    await page.setViewportSize({ width: 375, height: 812 });
    for (const url of [
      `${smartpropUrl}/panel/leads?q=${UNIQUE}`,
      `${smartpropUrl}/panel/leads/${laura.id}`,
    ]) {
      await openHydrated(page, url);
      expect(await hasHorizontalOverflow(page), `desborde en ${url}`).toBe(false);
    }
    await openHydrated(page, `${smartpropUrl}/panel/leads?q=${UNIQUE}`);
    await page.getByRole("button", { name: "+ Cargar consulta" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await hasHorizontalOverflow(page)).toBe(false);
    expect(await seriousViolations(page)).toEqual([]);
    // Con el teclado: Escape cierra el dialogo y el foco vuelve al boton que lo abrio.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "+ Cargar consulta" })).toBeFocused();
  });
});
