import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { URLS } from "../environment";
import { expect, test } from "../fixtures";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import { createPublishable, publish, setLicense } from "../support/inventory";
import { createManualLead } from "../support/leads";
import { dayAgo, seedSummary, summaryFingerprint, totals, type Summary } from "../support/metrics";
import { openHydrated, submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";

/**
 * E2E-07 (panel) · P1, P6, P7 y la columna "Visitas 30d" de P2 · D3, D5, RT-12. Navegador real contra la API real
 * (Postgres real con RLS) y tres inmobiliarias: A (plan Base: sin features), F (plan completo: `metrics.segmented`,
 * `metrics.funnel` y `search.unmet.full` por la fuente de features inyectada del arnes) y B (otra inmobiliaria con numeros
 * distintos, para verificar que los suyos NO aparecen en A y que su resumen no cambia).
 *
 * El resumen diario se siembra directamente (ver `support/metrics.ts`): el crudo solo existe para el dia de HOY y el panel
 * solo muestra dias ya resumidos. La prueba de punta a punta beacon -> resumen -> panel (E2E-07 completo, con el worker y
 * los cortes de dia) es de QA M6-06. Aca se prueba lo del panel: numeros exactos, planes, RT-12, estados, textos del
 * prototipo, teclado/axe y movil.
 *
 * Serial: las pruebas comparten la siembra. Los numeros de cada tenant son ficticios y distintos entre si.
 */
test.describe.configure({ mode: "serial" });

const UNIQUE = Date.now().toString(36);
const TITLE_A = `Casa metricas A ${UNIQUE}`;
const TITLE_F = `Casa metricas F ${UNIQUE}`;
const LAURA = `Laura F ${UNIQUE}`;
const JORGE = `Jorge F ${UNIQUE}`;
const FULL_PLAN = ["i18n", "metrics.segmented", "metrics.funnel", "search.unmet.full"] as const;

const PROTOTYPE_P6_TEXT = {
  premium: [
    "Métricas",
    "Período",
    "Últimos 30 días",
    "Visitas",
    "Visitantes únicos/día (suma)",
    "Leads",
    "Conversión",
    "Intención de contacto",
    "Blog",
    "Origen del tráfico",
    "Canal",
    "Plataforma",
    "Ganados",
    "El canal de IA es un piso, no el total",
    "Embudo",
    "Búsquedas sin resultados",
    "Por combinación, zona, precio y dormitorios",
  ],
  base: ["Disponible en Premium"],
};

/** Diferencias conocidas (prototipo -> app), con su motivo. Una nueva o una que deja de existir hace fallar la prueba. */
const KNOWN_DIFFERENCES: Record<string, string> = {
  "El canal de IA es un piso, no el total":
    "El texto aclara que se mide la página de entrada y nombra a los asistentes de IA («El canal de asistentes de IA es un piso, no el total»).",
  "Por combinación, zona, precio y dormitorios":
    "Es una tabla con esas columnas, no una frase; el detalle completo (con paginación) es de `search.unmet.full`.",
  "Disponible en Premium":
    "Los planes no se nombran en la pantalla: «Disponible en otro plan» con un enlace a la suscripción (el catálogo de planes llega con M8).",
};

const P1_TEXT = [
  "Publicaciones activas",
  "Visitas (7 días)",
  "Consultas nuevas",
  "1.ª respuesta (prom.)",
  "Visitas",
  "Diario · Semanal · Mensual",
  "Últimas consultas",
  "Contacto",
  "Propiedad",
  "Origen",
  "Estado",
];
const P1_DIFFERENCES: Record<string, string> = {
  "Diario · Semanal · Mensual":
    "Son tres enlaces («Diario», «Semanal», «Mensual») sin separadores: el elegido lleva `aria-current`.",
};
const P1_NEW = [
  "Todavía no hay datos",
  "Cargá tu primera propiedad y compartí tu sitio para empezar a ver visitas y consultas.",
  "Cargar propiedad",
  "Crear link para Instagram",
];
const P1_PASTDUE = [
  "No pudimos cobrar tu suscripción",
  "Regularizá",
  "evitar el bloqueo del panel",
];
const P1_PASTDUE_DIFFERENCES: Record<string, string> = {
  "Regularizá antes del 18/11":
    "La fecha límite de pago llega con M8 (suscripciones): hoy el aviso no la conoce.",
  "Pagar ahora": "El aviso enlaza a «Ver mi suscripción» (P8), donde está el pago.",
};

const P7_TEXT = [
  "Crear link para compartir",
  "Destino",
  "¿Dónde lo vas a compartir?",
  "Campaña (opcional)",
  "ej. loteo-norte",
  "Bio de Instagram",
  "Historia de Instagram",
  "TikTok",
  "Estado de WhatsApp",
  "Email",
  "Home del sitio",
  "Copiar",
  "Sin este link, las visitas desde la app de Instagram o TikTok suelen aparecer como",
];
const P7_DIFFERENCES: Record<string, string> = {
  "Crear link para compartir":
    "El título de la pantalla es «Links con UTM» (nombre del menú) con una frase de ayuda.",
  Copiar:
    "El botón «Copiar» aparece junto al link, que se arma al pulsar «Generar link»: el dominio y la URL de la publicación los pone la API, así que el link no se actualiza mientras se elige.",
};

async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const parts: string[] = [document.body.innerText];
    for (const el of document.querySelectorAll(
      "[aria-label],[placeholder],option,label,legend,th,button,summary",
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

/** Compara una pantalla con el prototipo: lo que falta debe ser EXACTAMENTE lo declarado. */
function expectOnlyKnownDifferences(
  text: string,
  expected: readonly string[],
  known: Record<string, string>,
): void {
  expect(
    missing(text, expected).sort(),
    "diferencias con el prototipo (declaradas en KNOWN_DIFFERENCES)",
  ).toEqual(
    Object.keys(known)
      .filter((key) => expected.includes(key))
      .sort(),
  );
}

const dm = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

async function signIn(page: Page, smartpropUrl: string, world: World, user: WorldUser) {
  await submitLogin(page, smartpropUrl, user.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const kpis = (page: Page) => page.locator("main .grid").first();
/** Valor de la tarjeta de KPI con ese rotulo (el primer texto de la tarjeta). */
const kpiValue = (page: Page, label: string) =>
  page
    .locator("main .grid > div")
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator("p")
    .first();

interface Seeded {
  today: { A: string; B: string; F: string };
  listingA: string;
  listingF: string;
  summaryA: Summary;
  summaryF: Summary;
  summaryB: Summary;
  leadF: string[];
}
const seeded = {} as Seeded;
const before = { B: "" };

// El tenant del panel de metricas (M, que el spec llama «F» por su plan completo) es PROPIO de este archivo: ningun otro
// spec escribe en el (el sitio de Omega, F real, recibe consultas y cambia de features en otros specs en paralelo).

function buildSummaries(days: (n: number) => string, listingA: string, listingF: string) {
  const summaryA: Summary = {
    pageViews: [
      {
        day: days(6),
        channel: "organic_search",
        platform: "google",
        device: "mobile",
        country: "AR",
        count: 60,
        uniqueVisitors: 40,
        entries: 60,
      },
      {
        day: days(5),
        channel: "direct",
        device: "desktop",
        country: "AR",
        count: 20,
        uniqueVisitors: 15,
        entries: 20,
      },
      { day: days(5), device: "mobile", country: "AR", count: 30, uniqueVisitors: 25 },
      {
        day: days(4),
        channel: "paid_social",
        platform: "instagram",
        campaign: "loteo-norte",
        device: "desktop",
        country: "AR",
        count: 50,
        uniqueVisitors: 30,
        entries: 50,
      },
      {
        day: days(3),
        channel: "organic_search",
        platform: "google",
        device: "mobile",
        country: "AR",
        count: 40,
        uniqueVisitors: 33,
        entries: 40,
      },
    ],
    events: [
      {
        day: days(4),
        eventType: "property_view",
        pageType: "property_detail",
        entityId: listingA,
        count: 120,
        uniqueVisitors: 80,
      },
      {
        day: days(4),
        eventType: "whatsapp_click",
        entityId: listingA,
        count: 12,
        uniqueVisitors: 12,
      },
      { day: days(4), eventType: "phone_click", entityId: listingA, count: 5, uniqueVisitors: 5 },
      { day: days(4), eventType: "contact_click", count: 3, uniqueVisitors: 3 },
      { day: days(4), eventType: "lead_submit", count: 7, uniqueVisitors: 7 },
      {
        day: days(3),
        eventType: "post_view",
        pageType: "post_detail",
        count: 40,
        uniqueVisitors: 30,
      },
      {
        day: days(3),
        eventType: "post_share",
        pageType: "post_detail",
        count: 6,
        uniqueVisitors: 6,
      },
    ],
    searches: [
      { day: days(4), operation: "rent", bedroomsBucket: "2", searches: 50, zeroResults: 38 },
      { day: days(4), operation: "sale", bedroomsBucket: "any", searches: 40, zeroResults: 21 },
      {
        day: days(4),
        operation: "temporary",
        bedroomsBucket: "any",
        searches: 30,
        zeroResults: 14,
      },
      { day: days(3), operation: "rent", bedroomsBucket: "3", searches: 20, zeroResults: 9 },
      { day: days(3), operation: "sale", bedroomsBucket: "1", searches: 10, zeroResults: 6 },
      { day: days(3), operation: "rent", bedroomsBucket: "any", searches: 8, zeroResults: 4 },
      { day: days(3), operation: "sale", bedroomsBucket: "3", searches: 5, zeroResults: 2 },
    ],
    uniquePerDay: { [days(6)]: 40, [days(5)]: 60, [days(4)]: 30, [days(3)]: 33 },
    rejections: [
      { day: days(4), reason: "bot_user_agent", count: 9 },
      { day: days(4), reason: "duplicate", count: 4 },
      { day: days(3), reason: "spam_referrer", count: 2 },
    ],
  };
  const summaryF: Summary = {
    pageViews: [
      {
        day: days(6),
        channel: "organic_search",
        platform: "google",
        device: "mobile",
        country: "AR",
        count: 90,
        uniqueVisitors: 60,
        entries: 90,
      },
      {
        day: days(5),
        channel: "paid_social",
        platform: "instagram",
        campaign: "campana-f",
        device: "desktop",
        country: "AR",
        count: 70,
        uniqueVisitors: 50,
        entries: 70,
      },
      {
        day: days(5),
        channel: "ai_assistant",
        platform: "chatgpt",
        device: "mobile",
        country: "AR",
        count: 10,
        uniqueVisitors: 8,
        entries: 10,
      },
      // Un solo pais con menos de 3 visitantes unicos ese dia: RT-12 lo oculta del cruce pais x dispositivo.
      { day: days(4), device: "mobile", country: "BR", count: 6, uniqueVisitors: 2 },
      {
        day: days(4),
        channel: "direct",
        device: "desktop",
        country: "AR",
        count: 30,
        uniqueVisitors: 20,
        entries: 30,
      },
    ],
    events: [
      {
        day: days(4),
        eventType: "property_view",
        pageType: "property_detail",
        entityId: listingF,
        count: 412,
        uniqueVisitors: 300,
      },
      {
        day: days(4),
        eventType: "whatsapp_click",
        entityId: listingF,
        count: 20,
        uniqueVisitors: 20,
      },
      { day: days(4), eventType: "phone_click", entityId: listingF, count: 7, uniqueVisitors: 7 },
      { day: days(4), eventType: "contact_click", entityId: listingF, count: 5, uniqueVisitors: 5 },
      {
        day: days(4),
        eventType: "property_share",
        entityId: listingF,
        count: 5,
        uniqueVisitors: 5,
      },
      { day: days(4), eventType: "lead_submit", count: 6, uniqueVisitors: 6 },
      {
        day: days(3),
        eventType: "post_view",
        pageType: "post_detail",
        count: 11,
        uniqueVisitors: 9,
      },
    ],
    searches: [
      { day: days(4), operation: "rent", bedroomsBucket: "2", searches: 60, zeroResults: 44 },
      { day: days(4), operation: "sale", bedroomsBucket: "any", searches: 40, zeroResults: 30 },
      {
        day: days(4),
        operation: "temporary",
        bedroomsBucket: "any",
        searches: 30,
        zeroResults: 20,
      },
      { day: days(3), operation: "rent", bedroomsBucket: "3", searches: 20, zeroResults: 11 },
      { day: days(3), operation: "sale", bedroomsBucket: "1", searches: 10, zeroResults: 8 },
      { day: days(3), operation: "rent", bedroomsBucket: "any", searches: 8, zeroResults: 5 },
      { day: days(3), operation: "sale", bedroomsBucket: "3", searches: 5, zeroResults: 3 },
    ],
    uniquePerDay: { [days(6)]: 60, [days(5)]: 58, [days(4)]: 50 },
    rejections: [{ day: days(5), reason: "duplicate", count: 11 }],
  };
  // B: numeros que NO tienen que aparecer en A ni en F (7.777 visitas, 6.000 unicos, 999 busquedas sin resultados, ...).
  const summaryB: Summary = {
    pageViews: [
      {
        day: days(3),
        channel: "email",
        platform: null,
        device: "desktop",
        country: "BR",
        count: 7777,
        uniqueVisitors: 6000,
        entries: 7777,
      },
    ],
    events: [
      {
        day: days(3),
        eventType: "property_view",
        entityId: randomUUID(),
        count: 555,
        uniqueVisitors: 400,
      },
      { day: days(3), eventType: "whatsapp_click", count: 321, uniqueVisitors: 300 },
    ],
    searches: [
      { day: days(3), operation: "sale", bedroomsBucket: "any", searches: 1000, zeroResults: 999 },
    ],
    uniquePerDay: { [days(3)]: 6000 },
    rejections: [{ day: days(3), reason: "bot_user_agent", count: 888 }],
  };
  return { summaryA, summaryF, summaryB };
}

test.describe("E2E-07 · panel de métricas", () => {
  test("E2E-07 · semilla · resumen diario de A, F y B, publicaciones y consultas por la API", async ({
    api,
    world,
    db,
  }) => {
    const { N: A, B, M: F } = world.tenants;
    setFeatures(F.id, [...FULL_PLAN]);
    await setLicense(db, A.id);
    await setLicense(db, F.id);
    const ownerA = await loginAs(api, world, A.owner);
    const ownerF = await loginAs(api, world, F.owner);
    const draftA = await createPublishable(api, ownerA, { title: TITLE_A });
    await publish(api, ownerA, draftA.listingId);
    const draftF = await createPublishable(api, ownerF, { title: TITLE_F });
    await publish(api, ownerF, draftF.listingId);

    seeded.today = {
      A: await dayAgo(db, A.id, 0),
      B: await dayAgo(db, B.id, 0),
      F: await dayAgo(db, F.id, 0),
    };
    // Los tres tenants comparten calendario (-03:00): las ventanas coinciden.
    const days = (n: number) => dayDelta(seeded.today.A, n);
    const built = buildSummaries(days, draftA.listingId, draftF.listingId);
    Object.assign(seeded, built, { listingA: draftA.listingId, listingF: draftF.listingId });
    await seedSummary(db, A.id, built.summaryA);
    await seedSummary(db, F.id, built.summaryF);
    await seedSummary(db, B.id, built.summaryB);

    // Consultas de F: una contactada (primera respuesta) y otra perdida por precio. La de B es de otra inmobiliaria.
    const laura = await createManualLead(api, ownerF, {
      name: LAURA,
      phone: "+5493434111001",
      listingId: draftF.listingId,
    });
    const jorge = await createManualLead(api, ownerF, {
      name: JORGE,
      phone: "+5493434111002",
      listingId: draftF.listingId,
    });
    expect(
      (
        await api.post(`/api/v1/leads/${laura.id}/transition`, {
          token: ownerF,
          data: { to: "contacted" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api.post(`/api/v1/leads/${jorge.id}/transition`, {
          token: ownerF,
          data: { to: "lost", lostReason: "price" },
        })
      ).status,
    ).toBe(200);
    seeded.leadF = [laura.id, jorge.id];
    await createManualLead(api, await loginAs(api, world, B.owner), {
      name: `Beta ${UNIQUE}`,
      phone: "+5511987650002",
    });
    before.B = await summaryFingerprint(db, B.id);
  });

  test("E2E-07 · P6 plan Base (A) · números exactos, secciones bloqueadas por plan y B no aparece", async ({
    page,
    browser,
    world,
    db,
    smartpropUrl,
  }) => {
    const { N: A, B } = world.tenants;
    await signIn(page, smartpropUrl, world, A.owner);
    await page.getByRole("link", { name: "Métricas", exact: true }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/metricas`);
    await expect(page.getByRole("heading", { name: "Métricas", level: 1 })).toBeVisible();

    // KPIs: visitas, únicos/día (suma de los días) y conversión (leads sobre visitas).
    await expect(kpiValue(page, "Visitas")).toHaveText(`${totals.pageViews(seeded.summaryA)}`); // 200
    await expect(kpiValue(page, "Visitantes únicos/día (suma)")).toHaveText(
      `${totals.uniquePerDay(seeded.summaryA)}`,
    ); // 163
    await expect(kpiValue(page, "Conversión")).toHaveText(/^(\d+(,\d)?%|—)$/);
    await expect(kpis(page)).toContainText("Leads sobre visitas");

    // El aviso de que los datos son en tiempo real (el día de hoy ya cuenta); nada de "llegan con demora".
    await expect(page.getByText(/en tiempo real, incluido el día de hoy/)).toBeVisible();
    await expect(page.getByText(/demora/)).toHaveCount(0);
    await expect(page.getByText(/días de America\/Argentina\/Cordoba/)).toBeVisible();

    // Gráfico: el alto de las barras no es el único dato; la tabla trae cada día con su cantidad.
    const visitas = region(page, "Visitas por período");
    await expect(visitas.getByRole("img")).toHaveAttribute("aria-label", /Visitas: 200 entre/);
    await visitas.getByText("Ver los datos en una tabla").click();
    const row = (day: string) => visitas.getByRole("row", { name: new RegExp(`^${dm(day)} `) });
    await expect(row(dayDelta(seeded.today.A, 6))).toContainText("60");
    await expect(row(dayDelta(seeded.today.A, 5))).toContainText("50"); // 20 + 30
    await expect(row(dayDelta(seeded.today.A, 2))).toContainText("0");

    // Intención de contacto: 12 / 7 / 5 / 3 de 27.
    const intencion = region(page, "Intención de contacto");
    await expect(intencion.getByRole("row", { name: /WhatsApp 12 44,4%/ })).toBeVisible();
    await expect(intencion.getByRole("row", { name: /Formulario 7 25,9%/ })).toBeVisible();
    await expect(intencion.getByRole("row", { name: /Llamada 5 18,5%/ })).toBeVisible();
    await expect(intencion.getByText("40 lecturas · 6 compartidos")).toBeVisible();

    // Más vistas: la publicación de A con 120 visitas.
    await expect(
      region(page, "Publicaciones más vistas").getByRole("row", {
        name: new RegExp(`${TITLE_A} 120`),
      }),
    ).toBeVisible();

    // Origen, geografía y embudo: «Disponible en otro plan» (estado de pantalla, no error) con enlace a la suscripción.
    for (const name of [
      "Origen del tráfico",
      "Visitas por país y dispositivo",
      "Embudo por publicación",
    ]) {
      const card = region(page, name);
      await expect(card.getByText("Disponible en otro plan")).toBeVisible();
      await expect(card.getByRole("link", { name: "Ver mi suscripción" })).toHaveAttribute(
        "href",
        "/smartprop/panel/suscripcion",
      );
    }
    // Leads: tiempo de primera respuesta y motivos de pérdida no incluidos en el plan.
    await expect(region(page, "Leads").getByText("No incluido en tu plan.")).toHaveCount(2);

    // Demanda insatisfecha: solo el top 5 (sin páginas) y lo dice.
    const demanda = region(page, "Búsquedas sin resultados");
    await expect(
      demanda.getByText(/Tu plan muestra las 5 combinaciones principales/),
    ).toBeVisible();
    await expect(demanda.getByRole("row")).toHaveCount(6); // encabezado + 5
    await expect(
      demanda.getByRole("row", {
        name: /Alquiler Cualquier tipo Cualquier zona 2 dormitorios Cualquier precio 50 38/,
      }),
    ).toBeVisible();
    await expect(demanda.getByRole("navigation")).toHaveCount(0);

    // Eventos descartados.
    const rechazos = region(page, "Eventos descartados");
    await expect(rechazos.getByRole("row", { name: /Robots conocidos 9/ })).toBeVisible();
    await expect(rechazos.getByRole("row", { name: /Total 15/ })).toBeVisible();

    // Ningún error crudo ni alerta, y NADA de B (7.777 visitas, 6.000 únicos, 999 búsquedas, 888 rechazos, su canal Email).
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    const text = await page.locator("main").innerText();
    expect(text).not.toMatch(/403|FEATURE_NOT_AVAILABLE|undefined|NaN/);
    for (const leak of ["7.777", "6.000", "999", "888"]) expect(text).not.toContain(leak);

    // B: su resumen no cambió y su panel muestra SUS números (la siembra funciona y no se mezcla).
    expect(await summaryFingerprint(db, B.id), "B no cambió").toBe(before.B);
    const contextB = await browser.newContext();
    const pageB = await contextB.newPage();
    await signIn(pageB, smartpropUrl, world, B.owner);
    await pageB.goto(`${smartpropUrl}/panel/metricas`);
    await expect(kpiValue(pageB, "Visitas")).toHaveText("7.777");
    await expect(pageB.locator("main")).not.toContainText(TITLE_A);
    await expect(pageB.locator("main")).not.toContainText("Robots conocidos 9");
    await contextB.close();
  });

  test("E2E-07 · P6 plan completo (F) · origen, geografía con RT-12, embudo, leads, demanda y rechazos", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.M.owner);
    await page.goto(`${smartpropUrl}/panel/metricas`);
    await expect(page.getByRole("heading", { name: "Métricas", level: 1 })).toBeVisible();
    await expect(page.locator("[data-locked]")).toHaveCount(0);
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);

    // KPIs: 206 visitas (incluye la celda oculta por RT-12: el total no se recorta), 168 únicos/día y 2 leads de hoy.
    await expect(kpiValue(page, "Visitas")).toHaveText("206");
    await expect(kpiValue(page, "Visitantes únicos/día (suma)")).toHaveText("168");
    await expect(kpiValue(page, "Leads")).toHaveText("2");

    // Origen del tráfico: canal, plataforma y campaña con textos en español.
    const trafico = region(page, "Origen del tráfico");
    await expect(
      trafico.getByRole("row", { name: /Redes pagas Instagram campana-f 70 70/ }),
    ).toBeVisible();
    await expect(
      trafico.getByRole("row", { name: /Asistente de IA ChatGPT Sin dato 10 10/ }),
    ).toBeVisible();
    await expect(
      trafico.getByRole("row", { name: /Búsqueda orgánica Google Sin dato 90 90/ }),
    ).toBeVisible();
    await expect(trafico.getByText(/El canal de asistentes de IA es un piso/)).toBeVisible();

    // RT-12: la celda Brasil/celular (2 únicos ese día) no se muestra y la pantalla avisa que hay celdas ocultas.
    const geo = region(page, "Visitas por país y dispositivo");
    await expect(geo.getByRole("row", { name: /Argentina Celular 100/ })).toBeVisible();
    await expect(geo.getByRole("row", { name: /Argentina Computadora 100/ })).toBeVisible();
    await expect(geo.getByText("Brasil")).toHaveCount(0);
    await expect(geo.getByTestId("hidden-cells-notice")).toContainText(
      "menos de 3 visitantes únicos",
    );

    // Embudo de la publicación más vista: 412 → 37 → 2 → 0 → 0.
    const embudo = region(page, "Embudo por publicación");
    await expect(embudo.getByLabel("Publicación", { exact: true })).toHaveValue(seeded.listingF);
    await expect(embudo.getByRole("row", { name: /^Vistas 412/ })).toBeVisible();
    await expect(embudo.getByRole("row", { name: /^Interacciones .* 37 9%/ })).toBeVisible();
    await expect(embudo.getByRole("row", { name: /^Leads 2 5,4%/ })).toBeVisible();
    await expect(embudo.getByRole("row", { name: /^Visitas agendadas 0/ })).toBeVisible();
    await expect(embudo.getByText(/día(s)? publicada/)).toBeVisible();

    // Leads: 2 recibidos, 1 abierto, 0 ganados, 1 perdido; primera respuesta de la contactada; motivo de pérdida.
    const leads = region(page, "Leads");
    await expect(leads.getByText(/Promedio .* · mediana .* \(sobre 1 lead\)/)).toBeVisible();
    await expect(leads.getByRole("row", { name: /Precio 1/ })).toBeVisible();
    await expect(leads.getByText("No incluido en tu plan.")).toHaveCount(0);

    // Demanda completa: las 7 combinaciones, sin paginación.
    const demanda = region(page, "Búsquedas sin resultados");
    await expect(demanda.getByRole("row")).toHaveCount(8);
    await expect(demanda.getByText("7 combinaciones")).toBeVisible();
    await expect(demanda.getByText(/combinaciones principales/)).toHaveCount(0);
    await expect(
      region(page, "Eventos descartados").getByRole("row", { name: /Eventos repetidos 11/ }),
    ).toBeVisible();
    expect(await page.locator("main").innerText()).not.toMatch(/7\.777|6\.000|Robots conocidos/);
  });

  test("E2E-07 · P6 selector de período en la URL · preset, rango propio, rango inválido y embudo de otra publicación", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.M.owner);
    await page.goto(`${smartpropUrl}/panel/metricas`);
    await expect(region(page, "Visitas por período")).toBeVisible();

    // «Últimos 7 días»: el día de hoy menos 6 es el más viejo con datos de F (90 visitas).
    await page.getByLabel("Período", { exact: true }).selectOption("7");
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page).toHaveURL(/periodo=7/);
    await expect(kpiValue(page, "Visitas")).toHaveText("206");
    await expect(page.getByText(/Del \d\d\/\d\d\/\d{4} al \d\d\/\d\d\/\d{4}/)).toBeVisible();

    // Rango propio: solo el día del que sacamos 90 visitas (el resto queda afuera).
    const only = dayDelta(seeded.today.F, 6);
    await page.getByLabel("Desde").fill(only);
    await page.getByLabel("Hasta").fill(only);
    await page.getByRole("button", { name: "Aplicar" }).click();
    await expect(page).toHaveURL(new RegExp(`desde=${only}&hasta=${only}`));
    await expect(kpiValue(page, "Visitas")).toHaveText("90");

    // Rango invertido: se avisa y se vuelve al período por defecto (30 días).
    await page.goto(
      `${smartpropUrl}/panel/metricas?desde=${seeded.today.F}&hasta=${dayDelta(seeded.today.F, 3)}`,
    );
    await expect(page.locator("main").getByRole("alert")).toContainText("El período no es válido");
    await expect(kpiValue(page, "Visitas")).toHaveText("206");

    // Una publicación de otra inmobiliaria en la URL no se usa: queda el embudo de la publicación más vista de F.
    await page.goto(`${smartpropUrl}/panel/metricas?publicacion=${seeded.listingA}`);
    await expect(
      region(page, "Embudo por publicación").getByLabel("Publicación", { exact: true }),
    ).toHaveValue(seeded.listingF);
    await expect(page.locator("main")).not.toContainText(TITLE_A);
  });

  test("E2E-07 · P6 la API manda · 403 por feature en A, 200 y hiddenCells 0/1 en F, 404 entre tenants", async ({
    api,
    world,
    request,
  }) => {
    const tokenA = await loginAs(api, world, world.tenants.N.owner);
    const tokenF = await loginAs(api, world, world.tenants.M.owner);
    const get = (base: string, path: string, token: string) =>
      request.get(`${base}/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } });
    const traffic = "/metrics/traffic?preset=last_30_days&groupBy=country,device";

    // A (sin features): la API rechaza con 403 por feature, sea quien sea el que llama (el panel no es el control).
    for (const base of [URLS.api, URLS.apiFeatures]) {
      const denied = await get(base, traffic, tokenA);
      expect(denied.status(), base).toBe(403);
      expect(((await denied.json()) as { code?: string }).code).toBe("FEATURE_NOT_AVAILABLE");
      expect(((await denied.json()) as { status?: string }).status).toBe("fail");
    }
    const deniedFunnel = await get(
      URLS.apiFeatures,
      `/metrics/listings/${seeded.listingA}/funnel?preset=last_30_days`,
      tokenA,
    );
    expect(deniedFunnel.status()).toBe(403);

    // F (plan completo): 200; hiddenCells vale 0 o 1 (no es un conteo) y 1 solo cuando se cruza la geografía.
    const crossed = await get(URLS.apiFeatures, traffic, tokenF);
    expect(crossed.status()).toBe(200);
    expect(((await crossed.json()) as { data: { hiddenCells: number } }).data.hiddenCells).toBe(1);
    const flat = await get(
      URLS.apiFeatures,
      "/metrics/traffic?preset=last_30_days&groupBy=country",
      tokenF,
    );
    expect(((await flat.json()) as { data: { hiddenCells: number } }).data.hiddenCells).toBe(0);

    // Entre tenants: la publicación de A no existe para F (404, nunca 403), aunque F tenga la feature.
    const foreign = await get(
      URLS.apiFeatures,
      `/metrics/listings/${seeded.listingA}/funnel?preset=last_30_days`,
      tokenF,
    );
    expect(foreign.status()).toBe(404);
  });

  test("E2E-07 · P1 plan completo (F) · KPIs de 7 días, gráfico con tabla, top 5, últimas consultas y accesos", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.M.owner);
    await expect(page.getByRole("heading", { name: /^Hola/, level: 1 })).toBeVisible();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);

    await expect(kpiValue(page, "Visitas (7 días)")).toHaveText("206");
    await expect(kpiValue(page, "Consultas nuevas (7 días)")).toHaveText("2");
    await expect(kpiValue(page, "1.ª respuesta (prom.)")).toHaveText(/^\d+ (s|min|h)/);
    await expect(kpiValue(page, "Publicaciones activas")).toHaveText(/^\d+$/);

    // Gráfico de 14 días: el selector de agrupación marca el actual y la tabla trae cada día.
    const visitas = region(page, "Visitas");
    await visitas.getByText("Ver los datos en una tabla").click();
    // D39: plan segmentado = barras apiladas; la tabla trae una columna por origen y el total del dia.
    const headers = visitas.getByRole("columnheader");
    await expect(headers.first()).toHaveText("Período");
    await expect(headers.last()).toHaveText("Total");
    expect(await headers.count(), "al menos un origen entre Período y Total").toBeGreaterThan(2);
    const dia = visitas.getByRole("row", {
      name: new RegExp(`^${dm(dayDelta(seeded.today.F, 6))} `),
    });
    await expect(dia).toBeVisible();
    await expect(dia.getByRole("cell").last()).toHaveText("90");
    await expect(page.getByRole("link", { name: "Diario" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await page.getByRole("link", { name: "Semanal" }).click();
    await expect(page).toHaveURL(/granularidad=week/);
    await expect(page.getByRole("link", { name: "Semanal" })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // D39: en el plan segmentado el resumen del gráfico va en el grupo de barras (cada barra es una imagen con su desglose).
    await expect(
      region(page, "Visitas").getByRole("group", { name: /Visitas: 206 entre/ }),
    ).toBeVisible();
    await expect(region(page, "Visitas").getByTestId("stacked-bar").first()).toHaveAttribute(
      "aria-label",
      /^Sem\. \d{2}\/\d{2}: \d+ en total/,
    );

    // D35: la demanda insatisfecha ya no está en Inicio (sigue en Métricas).
    await expect(page.getByText("Lo que buscan y no tenés")).toHaveCount(0);

    // Últimas consultas: las dos de F, con origen manual y estado; las de otras inmobiliarias no están.
    const consultas = region(page, "Últimas consultas");
    await expect(consultas.getByRole("link", { name: LAURA })).toBeVisible();
    await expect(
      consultas.getByRole("row", { name: new RegExp(`${JORGE} .* Perdido · Precio`) }),
    ).toBeVisible();
    await expect(
      consultas.getByRole("row", { name: new RegExp(`${LAURA} .* Contactado`) }),
    ).toBeVisible();
    await expect(consultas.getByText(`Beta ${UNIQUE}`)).toHaveCount(0);
    // D35: antigüedad de cada consulta y enlace al listado completo.
    await expect(consultas.getByRole("columnheader", { name: "Recibida" })).toBeVisible();
    await expect(consultas.getByRole("link", { name: "Ver todas las consultas" })).toHaveAttribute(
      "href",
      "/smartprop/panel/leads",
    );
    await consultas.getByRole("link", { name: LAURA }).click();
    await expect(page).toHaveURL(new RegExp(`/panel/leads/${seeded.leadF[0]}$`));

    // Accesos.
    await page.goto(`${smartpropUrl}/panel`);
    const accesos = page.getByRole("navigation", { name: "Accesos" });
    for (const name of [
      "Cargar propiedad",
      "Ver leads",
      "Ver métricas",
      "Crear link para Instagram",
    ]) {
      await expect(accesos.getByRole("link", { name })).toBeVisible();
    }
  });

  test("E2E-07 · P1 plan Base (A) · la 1.ª respuesta es de otro plan, sin error", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.N.owner);
    await expect(page.getByRole("heading", { name: /^Hola/, level: 1 })).toBeVisible();
    await expect(kpiValue(page, "Visitas (7 días)")).toHaveText("200");
    await expect(kpiValue(page, "1.ª respuesta (prom.)")).toHaveText("—");
    await expect(kpis(page)).toContainText("No incluido en tu plan");
    await expect(page.getByText("Lo que buscan y no tenés")).toHaveCount(0);
    await expect(region(page, "Últimas consultas")).toBeVisible();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    const text = await page.locator("main").innerText();
    for (const leak of ["7.777", "6.000", "888"]) expect(text).not.toContain(leak);
  });

  test("E2E-07 · P1 estados «recién creada» y «pago vencido» (tenant past_due) · el panel sigue y avisa", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.pastDue.owner);
    const main = page.locator("main");
    await expect(main.getByRole("alert")).toContainText("No pudimos cobrar tu suscripción");
    await expect(page.getByRole("heading", { name: /^Hola/, level: 1 })).toBeVisible();
    // Sin publicaciones, visitas ni consultas: estado vacío con los dos accesos de arranque.
    await expect(main.getByText("Todavía no hay datos")).toBeVisible();
    await expect(main.getByRole("link", { name: "Cargar propiedad" })).toHaveAttribute(
      "href",
      "/smartprop/panel/propiedades/nueva",
    );
    await expect(main.getByRole("link", { name: "Crear link para Instagram" })).toHaveAttribute(
      "href",
      "/smartprop/panel/links",
    );

    // Comparación con el prototipo (estados «Inmobiliaria recién creada» y «Pago vencido»).
    const text = await visibleText(page);
    expect(missing(text, P1_NEW)).toEqual([]);
    expectOnlyKnownDifferences(
      text,
      ["No pudimos cobrar tu suscripción", "Regularizá antes del 18/11", "Pagar ahora"],
      P1_PASTDUE_DIFFERENCES,
    );
    expect(missing(text, P1_PASTDUE)).toEqual([]);
  });

  test("E2E-07 · SUBSCRIPTION_BLOCKED · con el panel bloqueado por falta de pago solo queda la pantalla de pago, también en métricas y links", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await submitLogin(page, smartpropUrl, world.tenants.blocked.owner.email, world.password);
    for (const path of ["/panel", "/panel/metricas", "/panel/links"]) {
      await page.goto(`${smartpropUrl}${path}`);
      await expect(
        page.getByRole("heading", { name: "Tu suscripción está vencida" }),
      ).toBeVisible();
      await expect(page.getByRole("heading", { name: "Métricas" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Links con UTM" })).toHaveCount(0);
    }
    await expect(page.getByRole("link", { name: "Métricas", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Links con UTM", exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Suscripción" })).toBeVisible();
  });

  test("E2E-07 · P2 · columna «Visitas 30d» con el número exacto de A y sin los de otras inmobiliarias", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.N.owner);
    await page.goto(`${smartpropUrl}/panel/propiedades?q=${UNIQUE}`);
    await expect(page.getByRole("columnheader", { name: "Visitas 30d" })).toBeVisible();
    const row = page.getByRole("row", { name: new RegExp(TITLE_A) });
    await expect(row.locator('[data-column="views30d"]')).toHaveText("120");
    // La API manda `visits30d` exacto por publicacion: ya no hay nota de "las 10 mas vistas".
    await expect(page.getByText(/Mostramos las 10 publicaciones más vistas/)).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("555");
  });

  test("E2E-07 · P7 · links con UTM: parámetros según el lugar, campaña validada y la respuesta de la API como texto", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await signIn(page, smartpropUrl, world, world.tenants.N.owner);
    await page.getByRole("link", { name: "Links con UTM", exact: true }).click();
    await expect(page).toHaveURL(`${smartpropUrl}/panel/links`);
    await expect(page.getByRole("heading", { name: "Links con UTM", level: 1 })).toBeVisible();
    await openHydrated(page, `${smartpropUrl}/panel/links`);

    // Destino: la home y las publicaciones ACTIVAS de A (nunca las de otras inmobiliarias).
    const destino = page.getByLabel("Destino");
    await expect(destino.getByRole("option", { name: "Home del sitio" })).toHaveCount(1);
    await expect(destino.getByRole("option", { name: TITLE_A })).toHaveCount(1);
    await expect(destino.getByRole("option", { name: TITLE_F })).toHaveCount(0);

    // Vista previa de los parámetros: bio de Instagram y, al cambiar de lugar y escribir campaña, los de TikTok.
    const params = page.getByRole("region", { name: "Parámetros que se agregan", exact: true });
    await expect(params).toContainText(/utm_source\s*instagram/);
    await expect(params).toContainText(/utm_content\s*bio/);
    await page.getByLabel("¿Dónde lo vas a compartir?").selectOption({ label: "TikTok" });
    await page.getByLabel("Campaña (opcional)").fill("Loteo-Norte");
    await expect(params).toContainText(/utm_source\s*tiktok/);
    await expect(params).toContainText(/utm_campaign\s*loteo-norte/);
    await expect(params).not.toContainText("utm_content");

    // Campaña inválida: error en el campo y no se manda nada a la API.
    await page.getByLabel("Campaña (opcional)").fill("<img src=x onerror=alert(1)>");
    await page.getByRole("button", { name: "Generar link" }).click();
    await expect(page.getByText(/La campaña solo admite letras, números, guiones/)).toBeVisible();
    await expect(page.getByLabel("Campaña (opcional)")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("utm-url")).toHaveCount(0);

    // Campaña válida: `POST /utm-links` arma el link con el dominio de A (home) y los UTM; se muestra como texto.
    await page.getByLabel("Campaña (opcional)").fill("loteo-norte");
    await page.getByRole("button", { name: "Generar link" }).click();
    const url = page.getByTestId("utm-url");
    await expect(url).toContainText("utm_source=tiktok");
    await expect(url).toContainText("utm_campaign=loteo-norte");
    await expect(url).toContainText("metricasbase.example.com");
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Copiar" })).toBeVisible();
  });

  test("E2E-07 · prototipo P1, P2, P6 y P7 · textos del prototipo y diferencias declaradas", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    test.slow();
    await signIn(page, smartpropUrl, world, world.tenants.M.owner);
    // P1 con datos.
    await page.goto(`${smartpropUrl}/panel`);
    await expect(region(page, "Últimas consultas")).toBeVisible();
    const p1 = await visibleText(page);
    expectOnlyKnownDifferences(p1, P1_TEXT, P1_DIFFERENCES);
    // P6 plan completo y plan Base (A).
    await page.goto(`${smartpropUrl}/panel/metricas`);
    await expect(region(page, "Origen del tráfico")).toBeVisible();
    expectOnlyKnownDifferences(
      await visibleText(page),
      PROTOTYPE_P6_TEXT.premium,
      Object.fromEntries(
        Object.entries(KNOWN_DIFFERENCES).filter(([key]) =>
          PROTOTYPE_P6_TEXT.premium.includes(key),
        ),
      ),
    );
    await page.context().clearCookies();
    await signIn(page, smartpropUrl, world, world.tenants.N.owner);
    await page.goto(`${smartpropUrl}/panel/metricas`);
    await expect(
      region(page, "Origen del tráfico").getByText("Disponible en otro plan"),
    ).toBeVisible();
    expectOnlyKnownDifferences(await visibleText(page), PROTOTYPE_P6_TEXT.base, {
      "Disponible en Premium": KNOWN_DIFFERENCES["Disponible en Premium"] ?? "",
    });
    // P7.
    await page.goto(`${smartpropUrl}/panel/links`);
    await expect(page.getByRole("heading", { name: "Links con UTM", level: 1 })).toBeVisible();
    expectOnlyKnownDifferences(
      await visibleText(page),
      P7_TEXT.filter((item) => item !== "Copiar"),
      { "Crear link para compartir": P7_DIFFERENCES["Crear link para compartir"] ?? "" },
    );
    // P2: la columna del prototipo.
    await page.goto(`${smartpropUrl}/panel/propiedades?q=${UNIQUE}`);
    expect(
      missing(await visibleText(page), ["Visitas 30d", "Leads", "Estado", "Operación"]),
    ).toEqual([]);
  });

  test("E2E-07 · teclado, axe y móvil (375 px) · P1, P2, P6 (completo y Base) y P7 sin desborde ni violaciones graves", async ({
    page,
    world,
    smartpropUrl,
  }) => {
    test.slow();
    await page.setViewportSize({ width: 375, height: 812 });
    const check = async (path: string, ready: () => Promise<void>) => {
      await page.goto(`${smartpropUrl}${path}`);
      await ready();
      const overflow = await hasHorizontalOverflow(page);
      const offenders = overflow
        ? await page.evaluate(() =>
            [...document.querySelectorAll("body *")]
              .filter((el) => {
                if (el.getBoundingClientRect().right <= document.documentElement.clientWidth + 1)
                  return false;
                // Lo que queda dentro de un contenedor desplazable (tablas) no desborda la pagina.
                for (let up = el.parentElement; up; up = up.parentElement) {
                  const overflowX = getComputedStyle(up).overflowX;
                  if (overflowX === "auto" || overflowX === "scroll" || overflowX === "hidden")
                    return false;
                }
                return true;
              })
              .slice(0, 6)
              .map(
                (el) =>
                  `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} w=${Math.round(el.getBoundingClientRect().width)}`,
              ),
          )
        : [];
      expect(overflow, `${path} sin desborde horizontal: ${offenders.join(" | ")}`).toBe(false);
      expect(await seriousViolations(page), `${path} axe`).toEqual([]);
    };

    await signIn(page, smartpropUrl, world, world.tenants.M.owner);
    await check("/panel", () => expect(region(page, "Visitas")).toBeVisible());
    await check("/panel/metricas", () =>
      expect(region(page, "Embudo por publicación").getByRole("row").first()).toBeVisible(),
    );
    // Teclado: el selector de período y el botón se alcanzan y accionan sin mouse; el foco es visible.
    await page.goto(`${smartpropUrl}/panel/metricas`);
    await page.getByLabel("Período", { exact: true }).focus();
    await page.getByLabel("Período", { exact: true }).selectOption("7");
    for (let step = 0; step < 25; step += 1) {
      if (
        await page
          .getByRole("button", { name: "Aplicar" })
          .evaluate((el) => el === document.activeElement)
      )
        break;
      await page.keyboard.press("Tab");
    }
    await expect(page.getByRole("button", { name: "Aplicar" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/periodo=7/);
    // La tabla alternativa del gráfico se abre con el teclado.
    const summary = region(page, "Visitas por período").getByText("Ver los datos en una tabla");
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(region(page, "Visitas por período").getByRole("table")).toBeVisible();

    await page.context().clearCookies();
    await signIn(page, smartpropUrl, world, world.tenants.N.owner);
    await check("/panel", () => expect(region(page, "Visitas")).toBeVisible());
    await check("/panel/metricas", () =>
      expect(region(page, "Origen del tráfico").getByText("Disponible en otro plan")).toBeVisible(),
    );
    // A 375 px la tabla pasa a tarjetas sin encabezado (D40): la columna sigue disponible en la hoja «Ordenar»
    // (STG-02: una sola fila con «Filtros» y «Ordenar» en lugar de un chip por columna).
    await check("/panel/propiedades", async () => {
      await page
        .getByTestId("table-toolbar-mobile")
        .getByRole("button", { name: /^Ordenar/ })
        .click();
      const sheet = page.getByRole("dialog", { name: "Ordenar por" });
      await expect(sheet.getByText("Visitas 30d")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
    });
    await check("/panel/links", () =>
      expect(page.getByRole("button", { name: "Generar link" })).toBeVisible(),
    );
  });

  test("E2E-07 · aislamiento · el resumen de B no cambió con todo lo anterior", async ({
    db,
    world,
  }) => {
    expect(await summaryFingerprint(db, world.tenants.B.id), "B no cambió").toBe(before.B);
  });
});

/** Suma `delta` dias (negativo si es hacia atras) a un dia `AAAA-MM-DD` del calendario; `delta` positivo = N dias ANTES. */
function dayDelta(day: string, back: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - back)).toISOString().slice(0, 10);
}
