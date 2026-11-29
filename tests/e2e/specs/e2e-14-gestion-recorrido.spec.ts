import type { Locator, Page } from "@playwright/test";
import {
  ManagementOverviewDtoSchema,
  ManagementSettingsDtoSchema,
  ManagementStatsDtoSchema,
  type AdminTenantFeaturesDto,
  type ManagementOverviewDto,
} from "@smartprop/shared";
import { expect, exclusiveWorker, test } from "../fixtures";
import { envelope, type Api } from "../support/api";
import { loginBackoffice } from "../support/backoffice";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import { fullMailsTo } from "../support/mailpit";
import { submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import {
  apiCreateCashAccount,
  apiPay,
  createLeaseWithOwners,
  daysBetween,
  fmt,
  type CashAccountApi,
} from "../helpers/management/collections";
import { enableManagement, restoreOverrides, SETTINGS_PATH } from "../helpers/management";
import { OVERVIEW_PATH } from "../helpers/management/imports";
import {
  TZ_CORDOBA,
  dayOf,
  localDayIn,
  localDayLabel,
  localHourIn,
  shiftMonth,
  type ActiveLease,
} from "../helpers/management/installments-adjustments";
import {
  apiCreatePerson,
  fullFingerprint,
  monthStart,
  randomDni,
  today,
  uniq,
} from "../helpers/management/people-leases";

/**
 * E2E-14h · D47 · D48 (O-66, O-72, O-74, O-75) · GM6-10 · G1, G15, B4 y el menu «Gestion» · FUN-28 · SEC-19, SEC-30 · NF-08: recorrido completo
 * de la gestion con las inmobiliarias A (el actor), B (sin la feature: NO debe cambiar jamas) y una inmobiliaria limpia (`gestion1`, solo
 * para este archivo) donde el resumen G1 y la tarjeta B4 tienen numeros escritos a mano. Termina con axe y 375 px de G1 a G15.
 * (La matriz de trazabilidad lo llama «E2E-14f»; ese nombre ya lo usa GM5-12, por eso este archivo es 14h.)
 *
 * Navegador real (Chromium) + API real con Postgres real y RLS + el worker de la prueba (cron `installments-generate`, `management-alerts` y
 * `management-stats` con el reloj de la prueba). Nada depende de lo que dejen otras pruebas: la inmobiliaria limpia se prepara aca, A se
 * compara contra lo que dicen la API y la base para el mismo universo.
 *
 * Los importes estan escritos a mano (centavos). Las fechas son relativas a HOY en Cordoba; lo unico que depende del dia es si una cuota
 * del mes vence antes de hoy (dia 28): esa cuenta esta escrita a la vista, no escondida.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 20_000 });
exclusiveWorker();

const U = uniq();
const MANAGEMENT = "/api/v1/management";
const TODAY = today(TZ_CORDOBA);
const M0 = monthStart(0, TZ_CORDOBA);
const month = (offset: number): string => shiftMonth(M0, offset);
const PM1 = month(-1);
const DUE_DAY = 28;
/** La cuota del mes en curso vence el dia 28: esta vencida hoy solo si hoy es 29 o mas. */
const M0_OVERDUE = TODAY > dayOf(M0, DUE_DAY);

/** Los 13 items del grupo «Gestion» del dueño y del admin, en el orden del menu. */
const MENU_FULL = [
  "Resumen",
  "Personas",
  "Inmuebles",
  "Contratos",
  "Cobranzas",
  "Ajustes",
  "Alertas",
  "Liquidaciones",
  "Gastos",
  "Caja y bancos",
  "Reportes",
  "Importar",
  "Configuración",
];
const MENU_AGENT = ["Personas", "Inmuebles", "Contratos", "Cobranzas"];

// ---------------------------------------------------------------------------------------------------------------
// Estado compartido
// ---------------------------------------------------------------------------------------------------------------

interface Scenario {
  garciaId: string;
  lopezId: string;
  k1: ActiveLease;
  k2: ActiveLease;
  k3: ActiveLease;
  bank: CashAccountApi;
  paymentId: string;
}

interface Shared {
  previousA: AdminTenantFeaturesDto["overrides"] | null;
  previousG: AdminTenantFeaturesDto["overrides"] | null;
  bBefore: string | null;
  scenario: Scenario | null;
  /** Alertas criticas abiertas de la inmobiliaria limpia despues de correr el cron (escrito a mano segun los dias de atraso). */
  critical: number;
}

const S: Shared = { previousA: null, previousG: null, bBefore: null, scenario: null, critical: 0 };

function req<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Falta ${what}: corre antes la prueba que lo crea`);
  }
  return value;
}

test.afterAll(async ({ api, world }) => {
  // Pase lo que pase, A y la inmobiliaria limpia quedan sin `management`.
  const adminToken = await adminLogin(api, world, "gestion");
  setFeatures(world.tenants.A.id, []);
  setFeatures(world.tenants.gestion1.id, []);
  if (S.previousA !== null) {
    await restoreOverrides(api, adminToken, world.tenants.A.id, S.previousA);
  }
  if (S.previousG !== null) {
    await restoreOverrides(api, adminToken, world.tenants.gestion1.id, S.previousG);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Ayudas de interfaz
// ---------------------------------------------------------------------------------------------------------------

async function signIn(page: Page, smartpropUrl: string, world: World, user: WorldUser) {
  // Cambiar de persona en la misma pestaña: se cierra la sesion anterior (si no, `/ingresar` redirige al panel).
  await page.context().clearCookies();
  await submitLogin(page, smartpropUrl, user.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

/** Espera a que React haya hidratado un elemento (un clic antes de eso no hace nada o dispara el submit nativo). */
async function whenHydrated(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible();
  await locator.evaluate(async (element) => {
    const hydrated = () => Object.keys(element).some((key) => key.startsWith("__reactProps$"));
    for (let i = 0; i < 200 && !hydrated(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!hydrated()) throw new Error("El elemento no se hidrato");
  });
}

/** Espera a que terminen las animaciones de entrada: axe no evalua un elemento casi transparente. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
  );
}

/** El valor de un dato rotulado (`<dt>`/`<dd>`) dentro de un bloque. */
const fact = (scope: Locator, label: string): Locator =>
  scope.locator("dt", { hasText: label }).locator("xpath=following-sibling::dd[1]");

const panelUrl = (base: string, path = ""): string => `${base}/panel/gestion${path}`;

/** Los items del grupo «Gestion» del menu (los que se ven: el cajon del movil esta cerrado). */
async function menuItems(page: Page): Promise<string[]> {
  const group = page.getByRole("list", { name: "Gestión" });
  await expect(group.first()).toBeVisible();
  // «Alertas» lleva el contador de las abiertas («12 abiertas», «99+ abiertas»): con las alertas que dejan otros E2E-14 en A siempre hay. Se
  // compara el nombre del item, sin el contador (su valor lo prueba la bandeja de alertas).
  const texts = await group.first().getByRole("link").allInnerTexts();
  return texts.map((text) => text.replace(/\s+\d+\+?\s+abiertas?$/, ""));
}

/** Corre el cron de alertas de una inmobiliaria hoy: a partir de las 07:00 de Cordoba (si es mas temprano, el reloj de la prueba avanza). */
async function runAlertsToday(
  worker: { clock: { now(): Date; advanceTo(d: Date): void } },
  run: () => Promise<unknown>,
): Promise<void> {
  const now = worker.clock.now();
  if (localHourIn(TZ_CORDOBA, now) < 7) {
    worker.clock.advanceTo(new Date(`${localDayIn(TZ_CORDOBA, now)}T10:10:00Z`));
  }
  await run();
}

// ---------------------------------------------------------------------------------------------------------------
// R0 · Preparacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14h · R0 · el superadmin habilita `management` en A y en la inmobiliaria limpia y se fija la configuracion", async ({
  api,
  world,
  db,
}) => {
  const { A, B, gestion1: G } = world.tenants;
  S.bBefore = await fullFingerprint(db, B.id);
  const adminToken = await adminLogin(api, world, "gestion");
  S.previousA = await enableManagement(api, adminToken, A.id);
  S.previousG = await enableManagement(api, adminToken, G.id);
  setFeatures(A.id, ["management"]);
  setFeatures(G.id, ["management"]);
  // La configuracion de las dos: no se supone nada de lo que dejaron otras pruebas.
  for (const owner of [A.owner, G.owner]) {
    const token = await loginAs(api, world, owner);
    const settings = await api.put(SETTINGS_PATH, {
      token,
      data: {
        receiptPointOfSale: 1,
        agentsCanCollect: false,
        unsettledOwnerAlertDays: 30,
        contractEndAlertDays: 60,
        adjustmentLeadDays: 15,
        alertDigestEnabled: true,
      },
    });
    expect(settings.status, JSON.stringify(settings.body)).toBe(200);
  }
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// R1 · El menu «Gestion»
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14h · R1 · el menu «Gestión» lista Resumen y Configuración para el dueño y el administrador, no para el agente, y no existe en B", async ({
  page,
  world,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;

  // El dueño: los 13 items en orden; «Resumen» lleva a G1 y «Configuración» a G15.
  await signIn(page, smartpropUrl, world, A.owner);
  expect(await menuItems(page)).toEqual(MENU_FULL);
  const group = page.getByRole("list", { name: "Gestión" }).first();
  await group.getByRole("link", { name: "Resumen" }).click();
  await expect(page).toHaveURL(panelUrl(smartpropUrl));
  await expect(page.getByRole("heading", { level: 1, name: "Resumen de gestión" })).toBeVisible();
  await group.getByRole("link", { name: "Configuración" }).click();
  await expect(page).toHaveURL(panelUrl(smartpropUrl, "/configuracion"));
  await expect(
    page.getByRole("heading", { level: 1, name: "Configuración de la gestión" }),
  ).toBeVisible();

  // El administrador ve los mismos 13.
  await signIn(page, smartpropUrl, world, req(A.admin, "el admin de A"));
  expect(await menuItems(page)).toEqual(MENU_FULL);

  // El agente: solo 4, y las pantallas del dueño le dicen que no tiene permiso (la API responde 403).
  await signIn(page, smartpropUrl, world, req(A.agent, "el agente de A"));
  expect(await menuItems(page)).toEqual(MENU_AGENT);
  for (const path of ["", "/configuracion", "/alertas", "/importar"]) {
    await page.goto(panelUrl(smartpropUrl, path));
    await expect(
      page.getByRole("heading", { level: 1, name: "No tenés permiso para ver esta pantalla" }),
    ).toBeVisible();
  }

  // B no tiene la feature: ni el grupo en el menu ni las pantallas.
  await signIn(page, smartpropUrl, world, B.owner);
  await expect(page.getByRole("list", { name: "Gestión" })).toHaveCount(0);
  await page.goto(panelUrl(smartpropUrl));
  await expect(
    page.getByRole("heading", { level: 1, name: "La gestión inmobiliaria no está habilitada" }),
  ).toBeVisible();
  await page.goto(panelUrl(smartpropUrl, "/configuracion"));
  await expect(
    page.getByRole("heading", { level: 1, name: "La gestión inmobiliaria no está habilitada" }),
  ).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// R2 · G1 sin datos y con datos
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14h · R2 · G1 de una inmobiliaria sin datos muestra el estado vacio con los dos caminos para empezar", async ({
  page,
  world,
  api,
  smartpropUrl,
}) => {
  const { gestion1: G } = world.tenants;
  await signIn(page, smartpropUrl, world, G.owner);
  await page.goto(panelUrl(smartpropUrl));
  await expect(page.getByRole("heading", { level: 1, name: "Resumen de gestión" })).toBeVisible();
  await expect(page.getByText("Todavía no hay nada para resumir")).toBeVisible();
  await expect(page.getByRole("link", { name: "Cargar un contrato" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cargar una persona" })).toBeVisible();
  // El «Al <dia> · cuotas de <mes>» sale del dia de la inmobiliaria.
  await expect(page.getByText(`Al ${localDayLabel(TODAY)}`)).toBeVisible();
  // La API dice lo mismo: todo en cero.
  const ownerG = await loginAs(api, world, G.owner);
  const result = await api.get(OVERVIEW_PATH, { token: ownerG });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const overview = ManagementOverviewDtoSchema.parse(envelope(result).data);
  expect(overview).toEqual({
    asOf: TODAY,
    period: M0,
    activeContracts: 0,
    installments: {
      byStatus: { draft: 0, issued: 0, partial: 0, paid: 0, void: 0 },
      byCurrency: [],
    },
    overdue: [],
    toSettle: [],
    criticalAlerts: 0,
  });
});

/** La API de resumen de la inmobiliaria limpia, validada contra el contrato. */
async function apiOverview(api: Api, token: string): Promise<ManagementOverviewDto> {
  const result = await api.get(OVERVIEW_PATH, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return ManagementOverviewDtoSchema.parse(envelope(result).data);
}

test("E2E-14h · R3 · G1 con tres contratos, cinco cuotas y un cobro: cada numero es el que sale de las cuentas escritas a mano", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
  worker,
}) => {
  const { B, gestion1: G } = world.tenants;
  const ownerG = await loginAs(api, world, G.owner);

  // Datos: dos propietarios, una caja de terceros y tres contratos de pesos que vencen el dia 28 (sin punitorios ni honorarios).
  const person = async (name: string) =>
    (
      await apiCreatePerson(api, ownerG, {
        kind: "natural",
        name: `${name} ${U}`,
        roles: ["owner"],
        documentType: "dni",
        documentNumber: randomDni(),
      })
    ).id;
  const garciaId = await person("García");
  const lopezId = await person("López");
  const bank = await apiCreateCashAccount(api, ownerG, {
    name: `Banco terceros ${U}`,
    kind: "bank",
    custody: "third_party",
    currency: "ARS",
  });
  const make = (
    key: string,
    ownerId: string,
    rent: number,
    startDate: string,
  ): Promise<ActiveLease> =>
    createLeaseWithOwners(api, {
      token: ownerG,
      owners: [{ personId: ownerId, shareBp: 10_000 }],
      address: `Calle ${key} ${U} 100`,
      lesseeName: `Inquilino ${key} ${U}`,
      terms: {
        startDate,
        endDate: month(22),
        dueDay: DUE_DAY,
        baseRentAmount: rent,
        adminFeeBp: 0,
        adminFeeBase: "rent",
        lateFeeDailyBp: 0,
      },
    });
  const k1 = await make("K1", garciaId, 10_000_000, PM1);
  const k2 = await make("K2", lopezId, 20_000_000, PM1);
  const k3 = await make("K3", garciaId, 5_000_000, M0);

  // Las cuotas las emite el cron real: K1 y K2 (M-1 y este mes) y K3 (este mes): cinco en total.
  const run = await worker.runInstallmentsGenerate({ tenantIds: [G.id] });
  expect(run.contractErrors + run.tenantErrors, JSON.stringify(run)).toBe(0);
  expect(
    await db.count(`SELECT 1 FROM "Installment" WHERE "tenantId" = $1 AND "status" = 'issued'`, [
      G.id,
    ]),
  ).toBe(5);
  // K1 paga la cuota de M-1 completa (100.000,00): el cobro va a la cuota mas vieja.
  const payment = await apiPay(api, ownerG, {
    contractId: k1.id,
    cashAccountId: bank.id,
    amount: 10_000_000,
    receivedOn: dayOf(PM1, 10),
  });
  S.scenario = { garciaId, lopezId, k1, k2, k3, bank, paymentId: payment.id };

  // El cron de alertas (L21): la cuota de K2 de M-1 esta vencida desde el dia 28 de M-1; critica con 31 dias o mas de atraso.
  await runAlertsToday(worker, () => worker.runManagementAlerts({ tenantIds: [G.id] }));
  const lateDays = daysBetween(dayOf(PM1, DUE_DAY), TODAY);
  S.critical = lateDays >= 31 ? 1 : 0;

  // Lo que el resumen tiene que decir, escrito a mano: 3 contratos; 3 cuotas emitidas este mes por 350.000,00 y nada cobrado de esas;
  // deuda vencida = 200.000,00 de K2 de M-1 (+ las del mes si hoy es 29 o mas); a liquidar: 100.000,00 de Garcia.
  const expected: ManagementOverviewDto = {
    asOf: TODAY,
    period: M0,
    activeContracts: 3,
    installments: {
      byStatus: { draft: 0, issued: 3, partial: 0, paid: 0, void: 0 },
      byCurrency: [{ currency: "ARS", billedAmount: 35_000_000, collectedAmount: 0 }],
    },
    overdue: [
      {
        currency: "ARS",
        contracts: M0_OVERDUE ? 3 : 1,
        installments: M0_OVERDUE ? 4 : 1,
        capitalOverdue: M0_OVERDUE ? 20_000_000 + 35_000_000 : 20_000_000,
        lateFeeAccrued: 0,
      },
    ],
    toSettle: [{ currency: "ARS", owners: 1, amount: 10_000_000 }],
    criticalAlerts: S.critical,
  };
  expect(await apiOverview(api, ownerG)).toEqual(expected);

  // La pantalla muestra exactamente eso.
  await signIn(page, smartpropUrl, world, G.owner);
  await page.goto(panelUrl(smartpropUrl));
  await expect(page.getByRole("heading", { level: 1, name: "Resumen de gestión" })).toBeVisible();
  await expect(page.getByText(`Al ${localDayLabel(TODAY)}`)).toBeVisible();
  const kpis = page.getByRole("region", { name: "Indicadores" });
  const kpi = (label: string): Locator => kpis.locator("div.card").filter({ hasText: label });
  await expect(kpi("Contratos activos").locator("p").nth(1)).toHaveText("3");
  await expect(kpi("Cuotas del mes").locator("p").nth(1)).toHaveText("3");
  await expect(kpi("Cuotas del mes")).toContainText("Todas vigentes");
  await expect(kpi("Alertas críticas").locator("p").nth(1)).toHaveText(String(S.critical));
  if (S.critical === 0) await expect(kpi("Alertas críticas")).toContainText("Ninguna abierta");
  else
    await expect(
      kpi("Alertas críticas").getByRole("link", { name: "Ver las críticas" }),
    ).toBeVisible();

  const billed = page.getByRole("region", { name: "Facturado y cobrado" });
  await expect(fact(billed, "Emitida")).toHaveText("3");
  await expect(fact(billed, "Facturado")).toHaveText(fmt(35_000_000));
  await expect(fact(billed, "Cobrado")).toHaveText(fmt(0));
  await expect(billed).toContainText("0 % cobrado");
  const overdue = page.getByRole("region", { name: "Deuda vencida" });
  await expect(fact(overdue, "Capital vencido")).toHaveText(
    fmt(M0_OVERDUE ? 20_000_000 + 35_000_000 : 20_000_000),
  );
  await expect(fact(overdue, "Punitorios devengados")).toHaveText(fmt(0));
  await expect(overdue).toContainText(
    M0_OVERDUE ? "4 cuotas en 3 contratos" : "1 cuota en 1 contrato",
  );
  const toSettle = page.getByRole("region", { name: "A liquidar a propietarios" });
  await expect(fact(toSettle, "Saldo a favor")).toHaveText(fmt(10_000_000));
  await expect(toSettle).toContainText("1 propietario");
  const coverage = page.getByRole("region", { name: "Fondos de terceros" });
  await expect(coverage).toContainText("Cubiertos");
  await expect(coverage).toContainText(
    "Lo que hay en cajas de terceros alcanza para lo que se debe.",
  );
  // Cada bloque lleva a donde se resuelve.
  await expect(page.getByRole("link", { name: "Ver las cobranzas" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver el informe de morosidad" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver las liquidaciones" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver la cobertura" })).toBeVisible();
  // Y la cobertura de la API coincide: 100.000,00 en caja contra 100.000,00 de Garcia.
  const cov = await api.get(`${MANAGEMENT}/cash/coverage`, { token: ownerG });
  expect(cov.status).toBe(200);
  const currencies = (
    envelope(cov).data as {
      currencies: Array<{ currency: string; surplus: number; covered: boolean }>;
    }
  ).currencies;
  expect(currencies).toEqual([
    expect.objectContaining({ currency: "ARS", surplus: 0, covered: true }),
  ]);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// R4 · G15 · dueño, administrador y agente
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14h · R4 · G15 · el dueño cambia la configuracion y queda guardada; el administrador la ve de solo lectura y la API le niega el cambio; el agente no entra", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
}) => {
  const { B, gestion1: G } = world.tenants;
  const ownerG = await loginAs(api, world, G.owner);
  const adminG = await loginAs(api, world, req(G.admin, "el admin"));
  const readSettings = async () => {
    const result = await api.get(SETTINGS_PATH, { token: ownerG });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    return ManagementSettingsDtoSchema.parse(envelope(result).data);
  };
  expect(await readSettings()).toMatchObject({
    receiptPointOfSale: 1,
    agentsCanCollect: false,
    unsettledOwnerAlertDays: 30,
    contractEndAlertDays: 60,
    adjustmentLeadDays: 15,
    alertDigestEnabled: true,
  });

  // El dueño: la pantalla trae los valores, valida el rango y guarda.
  await signIn(page, smartpropUrl, world, G.owner);
  await page.goto(panelUrl(smartpropUrl, "/configuracion"));
  await expect(
    page.getByRole("heading", { level: 1, name: "Configuración de la gestión" }),
  ).toBeVisible();
  const save = page.getByRole("button", { name: "Guardar la configuración" });
  await whenHydrated(save);
  await expect(save).toBeDisabled();
  await expect(page.getByText("No hay cambios para guardar.")).toBeVisible();
  await expect(page.getByLabel("Propietario sin liquidar")).toHaveValue("30");
  await expect(page.getByLabel("Contrato por vencer")).toHaveValue("60");
  await expect(page.getByLabel("Anticipación del ajuste")).toHaveValue("15");
  await expect(page.getByLabel("Punto de numeración")).toHaveValue("1");
  await expect(page.getByLabel("Los agentes pueden registrar cobros")).not.toBeChecked();
  await expect(page.getByLabel("Enviar un resumen diario de alertas por email")).toBeChecked();
  await expect(page.getByText("Así se va a ver un recibo: R 0001-00000123")).toBeVisible();

  // Un valor fuera de rango no se guarda y se explica junto al campo.
  await page.getByLabel("Propietario sin liquidar").fill("0");
  await save.click();
  await expect(page.locator("#cfg-liquidar-error")).toHaveText(
    "Los días de aviso de liquidación pendiente deben ser al menos 1",
  );
  expect((await readSettings()).unsettledOwnerAlertDays).toBe(30);

  // Los valores buenos se guardan: lo dice la pantalla y lo dice la API.
  await page.getByLabel("Propietario sin liquidar").fill("45");
  await page.getByLabel("Contrato por vencer").fill("90");
  await page.getByLabel("Anticipación del ajuste").fill("20");
  await page.getByLabel("Punto de numeración").fill("7");
  await page.getByLabel("Los agentes pueden registrar cobros").check();
  await page.getByLabel("Enviar un resumen diario de alertas por email").uncheck();
  await expect(page.getByText("Así se va a ver un recibo: R 0007-00000123")).toBeVisible();
  await save.click();
  await expect(page.getByText("Guardamos la configuración.")).toBeVisible();
  expect(await readSettings()).toMatchObject({
    receiptPointOfSale: 7,
    agentsCanCollect: true,
    unsettledOwnerAlertDays: 45,
    contractEndAlertDays: 90,
    adjustmentLeadDays: 20,
    alertDigestEnabled: false,
  });
  await page.reload();
  await expect(page.getByLabel("Propietario sin liquidar")).toHaveValue("45");
  await expect(page.getByLabel("Los agentes pueden registrar cobros")).toBeChecked();
  await expect(page.getByLabel("Enviar un resumen diario de alertas por email")).not.toBeChecked();
  // La pantalla muestra cuando corrio el cron de alertas por ultima vez (hoy, en la inmobiliaria limpia).
  await expect(page.getByText(localDayLabel(TODAY)).first()).toBeVisible();

  // El administrador: ve la configuracion pero no puede cambiarla (campos apagados, sin boton) y la API le responde 403.
  await signIn(page, smartpropUrl, world, req(G.admin, "el admin"));
  await page.goto(panelUrl(smartpropUrl, "/configuracion"));
  await expect(
    page.getByText(
      "Solo el dueño de la inmobiliaria puede cambiar la configuración. Acá la podés consultar.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Propietario sin liquidar")).toBeDisabled();
  await expect(page.getByLabel("Propietario sin liquidar")).toHaveValue("45");
  await expect(page.getByLabel("Los agentes pueden registrar cobros")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Guardar la configuración" })).toHaveCount(0);
  expectFail(
    await api.put(SETTINGS_PATH, { token: adminG, data: { agentsCanCollect: false } }),
    403,
    "FORBIDDEN",
  );
  expect((await readSettings()).agentsCanCollect).toBe(true);
  // El admin si LEE la configuracion por la API.
  expect((await api.get(SETTINGS_PATH, { token: adminG })).status).toBe(200);

  // El agente no entra a la pantalla y B (sin la feature) tampoco.
  await signIn(page, smartpropUrl, world, req(G.agent, "el agente"));
  await page.goto(panelUrl(smartpropUrl, "/configuracion"));
  await expect(
    page.getByRole("heading", { level: 1, name: "No tenés permiso para ver esta pantalla" }),
  ).toBeVisible();
  const ownerB = await loginAs(api, world, B.owner);
  expectFail(await api.get(SETTINGS_PATH, { token: ownerB }), 403, "FEATURE_NOT_AVAILABLE");

  // Se deja como estaba (otras pantallas del recorrido suponen estos valores).
  const restore = await api.put(SETTINGS_PATH, {
    token: ownerG,
    data: {
      receiptPointOfSale: 1,
      agentsCanCollect: false,
      unsettledOwnerAlertDays: 30,
      contractEndAlertDays: 60,
      adjustmentLeadDays: 15,
      alertDigestEnabled: true,
    },
  });
  expect(restore.status).toBe(200);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// R5 · B4 · la tarjeta «Gestion» del backoffice (solo conteos)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14h · R5 · B4 · la tarjeta «Gestión» del backoffice muestra solo conteos (los de la base), sin nombres ni importes, y B figura como no activa", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
  worker,
}) => {
  const { A, B, gestion1: G } = world.tenants;
  const adminToken = await adminLogin(api, world, "gestion");

  // Antes de que corra el cron: la feature esta activa pero todavia no hay conteos.
  const early = await api.get(`/api/v1/admin/tenants/${G.id}/management`, { token: adminToken });
  expect(early.status, JSON.stringify(early.body)).toBe(200);
  expect(ManagementStatsDtoSchema.parse(envelope(early).data)).toEqual({
    featureEnabled: true,
    stats: null,
  });

  // El cron `management-stats` recorre A y la limpia; B no tiene la feature y no se toca.
  const stats = await worker.runManagementStats({ tenantIds: [A.id, B.id, G.id] });
  expect(stats).toMatchObject({ tenants: 3, skippedNoFeature: 1, refreshed: 2, tenantErrors: 0 });
  expect(await worker.runManagementStats({ tenantIds: [G.id] })).toMatchObject({
    skippedFresh: 1,
    refreshed: 0,
  });

  // Inmobiliaria limpia (escrito a mano): 5 personas (2 propietarios y 3 inquilinos), 3 inmuebles con titulares, 3 contratos activos,
  // ningun documento y 6 asientos (5 cuotas emitidas y 1 cobro).
  const result = await api.get(`/api/v1/admin/tenants/${G.id}/management`, { token: adminToken });
  const dto = ManagementStatsDtoSchema.parse(envelope(result).data);
  expect(dto.featureEnabled).toBe(true);
  expect(dto.stats).toMatchObject({
    peopleCount: 5,
    managedPropertiesCount: 3,
    activeContractsCount: 3,
    documentsCount: 0,
    ledgerTransactionsCount: 6,
  });
  expect(dto.stats?.lastLedgerActivityAt).not.toBeNull();
  // Solo conteos: la respuesta no lleva nombres, documentos ni importes.
  const text = JSON.stringify(result.body);
  for (const forbidden of [U, "García", "Inquilino", "Calle", "10000000"]) {
    expect(text).not.toContain(forbidden);
  }
  // A: lo que dice el backoffice es lo que cuenta la base para ese tenant.
  const a = ManagementStatsDtoSchema.parse(
    envelope(await api.get(`/api/v1/admin/tenants/${A.id}/management`, { token: adminToken })).data,
  );
  const count = (sql: string) => db.count(sql, [A.id]);
  expect(a.stats).toMatchObject({
    peopleCount: await count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`),
    managedPropertiesCount: await count(
      `SELECT 1 FROM "Property" p WHERE p."tenantId" = $1 AND EXISTS (SELECT 1 FROM "PropertyOwner" o WHERE o."propertyId" = p."id")`,
    ),
    activeContractsCount: await count(
      `SELECT 1 FROM "LeaseContract" WHERE "tenantId" = $1 AND "status" = 'active'`,
    ),
    documentsCount: await count(
      `SELECT 1 FROM "Document" WHERE "tenantId" = $1 AND "status" = 'available'`,
    ),
    ledgerTransactionsCount: await count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1`),
  });
  // B: la feature no esta activa y no hay conteos.
  expect(
    ManagementStatsDtoSchema.parse(
      envelope(await api.get(`/api/v1/admin/tenants/${B.id}/management`, { token: adminToken }))
        .data,
    ),
  ).toEqual({ featureEnabled: false, stats: null });
  // El superadmin NO lee los datos de gestion (D20, SEC-19): ni el resumen ni las personas.
  expectFail(await api.get(OVERVIEW_PATH, { token: adminToken }), 403);
  expectFail(await api.get(`${MANAGEMENT}/people`, { token: adminToken }), 403);

  // La interfaz del backoffice (B4): la tarjeta de la limpia con los mismos conteos; la de B dice que no esta activa.
  await loginBackoffice(page, smartpropUrl, world, "recorrido");
  await page.goto(`${smartpropUrl}/admin/inmobiliarias/${G.id}`);
  const card = page.getByRole("region", { name: "Gestión inmobiliaria" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Activa");
  await expect(fact(card, "Personas cargadas")).toHaveText("5");
  await expect(fact(card, "Inmuebles administrados")).toHaveText("3");
  await expect(fact(card, "Contratos activos")).toHaveText("3");
  await expect(fact(card, "Documentos")).toHaveText("0");
  await expect(fact(card, "Movimientos del libro")).toHaveText("6");
  await expect(fact(card, "Último movimiento")).toContainText(String(new Date().getFullYear()));
  await expect(card).toContainText(
    "Solo conteos: el backoffice no ve nombres, documentos ni importes de la inmobiliaria.",
  );
  const page1 = await page.locator("main").innerText();
  for (const forbidden of [U, "García", "Inquilino", "$"]) {
    expect(page1, `B4 no muestra «${forbidden}»`).not.toContain(forbidden);
  }
  // NF-08: la tarjeta a 375 px.
  await settle(page);
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${smartpropUrl}/admin/inmobiliarias/${G.id}`);
  await expect(page.getByRole("region", { name: "Gestión inmobiliaria" })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await settle(page);
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${smartpropUrl}/admin/inmobiliarias/${B.id}`);
  const cardB = page.getByRole("region", { name: "Gestión inmobiliaria" });
  await expect(cardB).toContainText("No activa");
  await expect(cardB).toContainText("La gestión no está activada para esta inmobiliaria.");
  await expect(cardB.locator("dt")).toHaveCount(0);

  // El resumen diario de alertas de la limpia: solo conteos.
  await worker.runOnce({ tenantIds: [G.id] });
  let digest = "";
  await expect
    .poll(async () => {
      const mails = (await fullMailsTo(G.owner.email)).filter(
        (m) => m.Subject === "Resumen diario de alertas de gestión",
      );
      digest = mails.at(-1)?.Text ?? "";
      return mails.length;
    })
    .toBeGreaterThanOrEqual(1);
  expect(digest).toContain(`al ${localDayLabel(TODAY)}.`);
  expect(digest).toContain("este resumen no incluye nombres ni montos");
  expect(digest).toContain(`Cuotas vencidas: ${M0_OVERDUE ? "4" : "1"}`);
  for (const forbidden of [U, "García", "Inquilino", "$"]) expect(digest).not.toContain(forbidden);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// R6 · NF-08 · axe y 375 px de G1 a G15
// ---------------------------------------------------------------------------------------------------------------

/** Las pantallas de G1 a G15 con datos: la ruta, el titulo del `h1` y de que pantalla es (G1..G15). */
function screens(sc: Scenario): Array<{ screen: string; path: string; heading: string | RegExp }> {
  return [
    { screen: "G1", path: "", heading: "Resumen de gestión" },
    { screen: "G2", path: "/personas", heading: "Personas" },
    { screen: "G2", path: `/personas/${sc.garciaId}`, heading: new RegExp(`García ${U}`) },
    { screen: "G2", path: "/personas/nueva", heading: /Nueva persona|Cargar una persona/ },
    { screen: "G3", path: "/inmuebles", heading: "Inmuebles administrados" },
    { screen: "G3", path: `/inmuebles/${sc.k1.propertyId}`, heading: new RegExp(sc.k1.address) },
    { screen: "G4", path: "/contratos", heading: "Contratos" },
    { screen: "G4", path: "/contratos/nuevo", heading: /Nuevo contrato|Cargar un contrato/ },
    { screen: "G5", path: `/contratos/${sc.k1.id}`, heading: sc.k1.address },
    { screen: "G5", path: `/contratos/${sc.k1.id}/cuotas`, heading: sc.k1.address },
    { screen: "G5", path: `/contratos/${sc.k1.id}/cobros`, heading: sc.k1.address },
    { screen: "G6", path: "/cobranzas", heading: /Cobranzas/ },
    { screen: "G6", path: "/cobranzas/nuevo", heading: "Registrar cobro" },
    { screen: "G6", path: `/cobranzas/${sc.paymentId}`, heading: /Cobro|Recibo/ },
    { screen: "G7", path: "/ajustes", heading: /Ajustes/ },
    { screen: "G8", path: "/liquidaciones", heading: /Liquidaciones/ },
    { screen: "G8", path: "/liquidaciones/nueva", heading: /Nueva liquidación|Liquidaciones/ },
    { screen: "G9", path: "/gastos", heading: /Gastos/ },
    { screen: "G9", path: "/gastos/nuevo", heading: "Registrar gasto" },
    { screen: "G10", path: "/caja", heading: "Caja y bancos" },
    { screen: "G10", path: `/caja/${sc.bank.id}`, heading: new RegExp(`Banco terceros ${U}`) },
    { screen: "G10", path: "/caja/traspasos", heading: /Traspasos|Caja y bancos/ },
    { screen: "G10", path: "/caja/cobertura", heading: /Cobertura|Fondos de terceros/ },
    {
      screen: "G11",
      path: `/cuenta-corriente/inquilino/${sc.k1.id}`,
      heading: "Cuenta corriente del inquilino",
    },
    {
      screen: "G11",
      path: `/cuenta-corriente/propietario/${sc.garciaId}`,
      heading: "Cuenta corriente del propietario",
    },
    { screen: "G12", path: "/alertas", heading: "Alertas" },
    { screen: "G13", path: "/reportes", heading: /Reportes/ },
    { screen: "G14", path: "/importar", heading: "Importar desde una planilla" },
    { screen: "G15", path: "/configuracion", heading: "Configuración de la gestión" },
  ];
}

test("E2E-14h · R6 · NF-08 · G1 a G15 (29 pantallas con datos) sin violaciones graves de axe y sin desborde horizontal a 375 px", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { B, gestion1: G } = world.tenants;
  const sc = req(S.scenario, "el escenario");
  await signIn(page, smartpropUrl, world, G.owner);
  const failures: string[] = [];
  const check = async (label: string): Promise<void> => {
    await settle(page);
    const violations = await seriousViolations(page);
    if (violations.length > 0) failures.push(`${label} · axe: ${violations.join(" ; ")}`);
    if (await hasHorizontalOverflow(page)) failures.push(`${label} · desborde horizontal`);
  };
  const list = screens(sc);
  expect(list).toHaveLength(29);
  for (const viewport of [
    { width: 1280, height: 720, name: "escritorio" },
    { width: 375, height: 812, name: "375 px" },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const screen of list) {
      await page.goto(panelUrl(smartpropUrl, screen.path));
      const heading = page.getByRole("heading", { level: 1, name: screen.heading });
      try {
        await expect(heading.first()).toBeVisible();
      } catch {
        failures.push(
          `${screen.screen} ${screen.path} (${viewport.name}) · no se vio el titulo ${String(screen.heading)}`,
        );
        continue;
      }
      await check(`${screen.screen} ${screen.path || "/"} (${viewport.name})`);
    }
  }
  expect(failures).toEqual([]);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});
