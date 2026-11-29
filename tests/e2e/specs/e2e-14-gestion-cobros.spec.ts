import type { Locator, Page } from "@playwright/test";
import {
  ContractDebtDtoSchema,
  LeasePaymentListDtoSchema,
  RECEIPT_LEGEND,
  ReceiptDtoSchema,
  type AdminTenantFeaturesDto,
  type LeasePaymentDto,
} from "@smartprop/shared";
import { expect, exclusiveWorker, test } from "../fixtures";
import {
  INSTALLMENTS_PATH,
  TZ_CORDOBA,
  addDays,
  alertRows,
  dayOf,
  entriesOf,
  expectedIssueEntries,
  installmentRows,
  lastDayBefore,
  localHourIn,
  periodLabel,
  shiftMonth,
  transactionCount,
  type ActiveLease,
} from "../helpers/management/installments-adjustments";
import {
  CASH_ACCOUNTS_PATH,
  PAYMENTS_PATH,
  RECEIPTS_PATH,
  STATEMENTS_PATH,
  TRIAL_BALANCE,
  apiCashAccounts,
  apiCreateCashAccount,
  apiPay,
  apiPayment,
  collectionsFootprint,
  contractTransactions,
  createLeaseWithOwners,
  daysBetween,
  debtPath,
  fmt,
  inputAmount,
  installmentCollections,
  lateFee,
  line,
  netOfPayments,
  newKey,
  paymentRows,
  pdfPeriod,
  postPayment,
  receiptLabel,
  receiptOf,
  receiptStorageKey,
  sortedLines,
  statementPeriod,
  storedPdfText,
  sumKey,
  sumLines,
  type CashAccountApi,
  type PaymentBody,
} from "../helpers/management/collections";
import { enableManagement, restoreOverrides, SETTINGS_PATH } from "../helpers/management";
import {
  apiCreatePerson,
  CONTRACTS_PATH,
  fullFingerprint,
  ledgerBalance,
  ledgerTotals,
  monthStart,
  randomDni,
  today,
  uniq,
} from "../helpers/management/people-leases";
import { envelope, type ApiResult } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import type { TestDb } from "../support/db";
import { clickAndWaitAction, submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";

/**
 * E2E-14d · D47 · D48 (O-42 a O-55) · GM4-11 · L17 (L17-01 a L17-26) · L22 (L22-01 a L22-10, L22-14 a L22-17) · L21 (L21-02, L21-03) ·
 * FUN-19 a FUN-21, FUN-29, FUN-32 · SEC-20, SEC-21, SEC-27, SEC-29, SEC-37, SEC-41: gestion inmobiliaria v1, hito de cobranzas, recibos,
 * reversas, cajas y cuentas corrientes. Navegador real (Chromium) + API real con Postgres real y RLS + el worker de la prueba (el MISMO job
 * `management-alerts`) con el reloj de prueba. Dos inmobiliarias con la gestion: A (el actor) y C (el espectador del 404). B (sin la
 * feature) NO debe cambiar jamas: se compara su huella completa (con las tablas de cobros) en cada prueba.
 *
 * Los PDF de los recibos se bajan con el navegador (el enlace firmado del almacen falso) y se lee su TEXTO con `pdfjs-dist`: el cargador
 * `support/documents-loader` vuelca a disco lo que guarda el almacen falso de la API (vive en su memoria y no se puede pedir de afuera).
 *
 * Fechas: todo es relativo a HOY en la zona de A (Cordoba). Las cuotas del mes pasado (M-1) vencen el dia 5 y los cobros se fechan el
 * dia 15 y el 25 de M-1: siempre pasados, a menos de 62 dias y con 10 dias de diferencia, como CO-03. Los importes se escriben a mano en
 * centavos (CO-03, CO-05, CO-06 de `docs/gestion-casos-de-oro.md`): NO se calculan con el codigo bajo prueba.
 *
 * Ramas de L17 cubiertas: 01 a 26 (L17-21 con dos cobros simultaneos por la API). Ramas de L22 cubiertas: 01 a 05, 06 (con la parte marcada
 * en una liquidacion, que GM5 todavia no crea), 09, 10, 14, 15, 16 y 17. NO cubiertas aca: L22-07 y L22-08 (piden liquidaciones pagadas y
 * retiros de fondos propios: llegan con GM5), L22-04 (no hay ruta para revertir un asiento de reversa en GM4), L22-11 a L22-13 y
 * L22-18/19 (gastos, liquidaciones, traspasos e importacion: GM5 y GM6).
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 20_000 });
exclusiveWorker();

const U = uniq();

// ---------------------------------------------------------------------------------------------------------------
// Constantes del escenario (centavos, escritos a mano)
// ---------------------------------------------------------------------------------------------------------------

const TODAY = today(TZ_CORDOBA);
const SETTLEMENTS_PATH = "/api/v1/management/settlements";
const M0 = monthStart(0, TZ_CORDOBA);
const month = (offset: number): string => shiftMonth(M0, offset);
const PM1 = month(-1);
/** Los cobros de CO-03: 10 y 20 dias despues del vencimiento (dia 5 de M-1). */
const PAY1_DAY = dayOf(PM1, 15);
const PAY2_DAY = dayOf(PM1, 25);
const DUE_DAY = 5;
const RENT_CO03 = 50_000_000;
const BP_LATE = 10;
const BP_FEE = 600;

// CO-03 (tabla de `docs/gestion-casos-de-oro.md`): cobro 1 de 20.000.000 con 10 dias de atraso, cobro 2 de 30.805.000 con 10 dias mas.
const CO03 = {
  pay1: 20_000_000,
  lateFee1: 500_000,
  capital1: 19_500_000,
  fee1: 1_170_000,
  net1: 18_330_000,
  pay2: 30_805_000,
  lateFee2: 305_000,
  capital2: 30_500_000,
  fee2: 1_830_000,
  net2: 28_670_000,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Estado compartido de la corrida (cada prueba usa lo que dejaron las anteriores)
// ---------------------------------------------------------------------------------------------------------------

interface Shared {
  previousA: AdminTenantFeaturesDto["overrides"] | null;
  previousC: AdminTenantFeaturesDto["overrides"] | null;
  bBefore: string | null;
  bCollections: string | null;
  people: Record<string, { id: string; name: string }>;
  leases: Record<string, ActiveLease>;
  accounts: Record<string, CashAccountApi>;
  payments: Record<string, LeasePaymentDto>;
}

const S: Shared = {
  previousA: null,
  previousC: null,
  bBefore: null,
  bCollections: null,
  people: {},
  leases: {},
  accounts: {},
  payments: {},
};

function req<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Falta ${what}: corre antes la prueba que lo crea`);
  }
  return value;
}

const lease = (key: string): ActiveLease => req(S.leases[key], `el contrato ${key}`);
const account = (key: string): CashAccountApi => req(S.accounts[key], `la caja ${key}`);
const person = (key: string): { id: string; name: string } =>
  req(S.people[key], `la persona ${key}`);
const payment = (key: string): LeasePaymentDto => req(S.payments[key], `el cobro ${key}`);

test.afterAll(async ({ api, world, db }) => {
  // Pase lo que pase, A y C quedan como estaban: sin `management`, sin `agentsCanCollect`.
  const adminToken = await adminLogin(api, world, "gestion");
  setFeatures(world.tenants.A.id, []);
  if (S.previousA !== null) {
    await restoreOverrides(api, adminToken, world.tenants.A.id, S.previousA);
  }
  if (S.previousC !== null) {
    await restoreOverrides(api, adminToken, world.tenants.C.id, S.previousC);
  }
  await db.exec(
    `UPDATE "ManagementSettings" SET "agentsCanCollect" = false WHERE "tenantId" = $1`,
    [world.tenants.A.id],
  );
});

// ---------------------------------------------------------------------------------------------------------------
// Ayudas de interfaz
// ---------------------------------------------------------------------------------------------------------------

async function signIn(page: Page, smartpropUrl: string, world: World, user: WorldUser) {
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

/** La bandeja de alertas (G12) pagina de a 20, de lo mas grave a lo menos grave. */
const ALERTS_PAGE_SIZE = 20;

/**
 * Cuantos enlaces «Contrato N.º <numero>» hay en TODA la bandeja de abiertas (recorre cada pagina por la URL `?pagina=`). Con la mora
 * (O-55) y las alertas de otros proyectos (E2E-14c deja decenas de `overdue` en A) las alertas de un contrato pueden no caer en la
 * primera pagina: mirar solo esa daria un falso negativo (o un falso verde al exigir que no haya ninguna).
 */
async function contractAlertLinks(
  page: Page,
  db: TestDb,
  smartpropUrl: string,
  tenantId: string,
  contractNumber: number,
): Promise<number> {
  const open = await db.count(`SELECT 1 FROM "Alert" WHERE "tenantId" = $1 AND "status" = 'open'`, [
    tenantId,
  ]);
  const pages = Math.max(1, Math.ceil(open / ALERTS_PAGE_SIZE));
  const link = page.getByRole("link", {
    name: new RegExp(`^Contrato N\\.º ${String(contractNumber)}$`),
  });
  let found = 0;
  for (let current = 1; current <= pages; current += 1) {
    await page.goto(
      `${smartpropUrl}/panel/gestion/alertas${current > 1 ? `?pagina=${current}` : ""}`,
    );
    await expect(page.getByRole("heading", { level: 1, name: "Alertas" })).toBeVisible();
    found += await link.count();
  }
  return found;
}

const paymentPageUrl = (base: string, paymentId: string): string =>
  `${base}/panel/gestion/cobranzas/${paymentId}`;
const newPaymentUrl = (base: string, leaseId: string): string =>
  `${base}/panel/gestion/cobranzas/nuevo?contrato=${leaseId}`;

interface UiPay {
  leaseId: string;
  accountName: string;
  /** Centavos, o `"all"` para el boton «Cobrar toda la deuda». */
  amount: number | "all";
  receivedOn?: string;
  method?: "Efectivo" | "Transferencia" | "Cheque" | "Otro medio";
  reference?: string;
}

/** Abre «Registrar cobro» de un contrato y completa el formulario (sin enviarlo). */
async function fillPaymentForm(page: Page, base: string, pay: UiPay): Promise<void> {
  await page.goto(newPaymentUrl(base, pay.leaseId));
  await expect(page.getByRole("heading", { level: 1, name: "Registrar cobro" })).toBeVisible();
  await whenHydrated(page.getByRole("button", { name: "Revisar y cobrar" }));
  if (pay.receivedOn)
    await page.getByLabel("Fecha del cobro", { exact: true }).fill(pay.receivedOn);
  if (pay.method)
    await page.getByLabel("Medio de pago", { exact: true }).selectOption({ label: pay.method });
  if (pay.amount === "all") {
    await page.getByRole("button", { name: "Cobrar toda la deuda" }).click();
  } else {
    await page.getByLabel("Monto", { exact: true }).fill(inputAmount(pay.amount));
  }
  await page.getByLabel("Caja", { exact: true }).selectOption({ label: pay.accountName });
  if (pay.reference) await page.getByLabel("Referencia (opcional)").fill(pay.reference);
}

/** Del formulario ya completo: «Revisar y cobrar», confirmar y esperar la pantalla de exito. */
async function submitPayment(page: Page): Promise<{ label: string; paymentId: string }> {
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "¿Registrar este cobro?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Registrar cobro" }).click();
  await expect(page.getByText("Cobro registrado", { exact: true })).toBeVisible();
  return readSuccess(page);
}

async function readSuccess(page: Page): Promise<{ label: string; paymentId: string }> {
  const label = (
    await page
      .getByText(/^R \d{4}-\d{8}$/)
      .first()
      .innerText()
  ).trim();
  const href = await page.getByRole("link", { name: "Ver el cobro" }).getAttribute("href");
  const paymentId = /\/cobranzas\/([0-9a-f-]{36})/.exec(href ?? "")?.[1];
  if (!paymentId) throw new Error(`No se encontro el id del cobro en ${String(href)}`);
  return { label, paymentId };
}

/** Registra un cobro por la interfaz hasta la pantalla de exito. Devuelve el numero del recibo y el id del cobro. */
async function uiPay(
  page: Page,
  base: string,
  pay: UiPay,
): Promise<{ label: string; paymentId: string }> {
  await fillPaymentForm(page, base, pay);
  return submitPayment(page);
}

/** `2026-10-15` -> `15/10/2026`. */
const dmy = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/** Espacios normalizados: el texto de un PDF sale con saltos y espacios irregulares. */
const flat = (text: string): string => text.replace(/\s+/g, " ");

/**
 * «Ver recibo (PDF)» desde el detalle del cobro: el navegador pide el enlace firmado y lo abre (la prueba intercepta el destino, que es
 * el almacen falso) y despues se lee el PDF que guardo la API. Devuelve la clave del objeto y su texto.
 */
async function downloadReceiptPdf(
  page: Page,
  base: string,
  paymentId: string,
  label: string,
): Promise<{ key: string; text: string; url: URL }> {
  const requested: string[] = [];
  await page.route("https://fake-r2.test/**", async (route) => {
    requested.push(route.request().url());
    await route.fulfill({ status: 204 });
  });
  try {
    await page.goto(paymentPageUrl(base, paymentId));
    const button = page.getByRole("button", { name: `Ver el recibo ${label} en PDF` });
    await whenHydrated(button);
    await button.click();
    await expect.poll(() => requested.length).toBe(1);
  } finally {
    await page.unroute("https://fake-r2.test/**");
  }
  const url = new URL(requested[0] ?? "");
  const key = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const { text } = await storedPdfText(key);
  return { key, text: flat(text), url };
}

/**
 * Espera a que terminen las animaciones de entrada (opacidad, desplazamiento): axe no evalua un elemento mientras es casi
 * transparente, y la misma pantalla daba resultados distintos segun el momento en que se la midiera.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
  );
}

/** Texto visible de una fila de una tabla (por su contenido). */
const rowWith = (page: Page, text: string | RegExp): Locator =>
  page.getByRole("row").filter({ hasText: text });

// ---------------------------------------------------------------------------------------------------------------
// P0 · Preparacion: features, personas, contratos, cuotas
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P0 · el superadmin habilita `management` en A y C y se dan de alta los contratos con sus cuotas emitidas", async ({
  api,
  world,
  db,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  S.bBefore = await fullFingerprint(db, B.id);
  S.bCollections = await collectionsFootprint(db, B.id);
  const adminToken = await adminLogin(api, world, "gestion");
  S.previousA = await enableManagement(api, adminToken, A.id);
  // El panel habla con la API que toma las features de un archivo (ver `environment.ts`): la interfaz de A necesita la feature ahi.
  setFeatures(A.id, ["management"]);
  S.previousC = await enableManagement(api, adminToken, C.id);

  const ownerA = await loginAs(api, world, A.owner);
  // Los ajustes de A son compartidos con los proyectos que corren antes (E2E-14 libro deja el punto de venta en 7): la prueba fija
  // los suyos en vez de suponer los valores por defecto, asi no depende del orden de los proyectos.
  const settings = await api.put(SETTINGS_PATH, {
    token: ownerA,
    data: { agentsCanCollect: false, receiptPointOfSale: 1 },
  });
  expect(settings.status, JSON.stringify(settings.body)).toBe(200);

  const owner = async (key: string, name: string): Promise<void> => {
    const created = await apiCreatePerson(api, ownerA, {
      kind: "natural",
      name: `${name} ${U}`,
      roles: ["owner"],
      documentType: "dni",
      documentNumber: randomDni(),
    });
    S.people[key] = { id: created.id, name: `${name} ${U}` };
  };
  await owner("garcia", "García Uno");
  await owner("garciaOwner", "García Propietario");
  await owner("pereyra", "Pereyra");
  await owner("lopez", "López");
  await owner("martin", "Martín");
  await owner("usd", "Dólar");
  await owner("co06", "Ledesma");
  await owner("multi60", "Sosa Sesenta");
  await owner("multi40", "Sosa Cuarenta");
  await owner("misc", "Varios");

  const make = async (
    key: string,
    owners: Array<{ personId: string; shareBp: number }>,
    terms: Record<string, unknown>,
    opts: { draft?: boolean; firstInstallmentPeriod?: string } = {},
  ): Promise<void> => {
    S.leases[key] = await createLeaseWithOwners(api, {
      token: ownerA,
      owners,
      address: `Calle ${key} ${U} 100`,
      lesseeName: `Inquilino ${key} ${U}`,
      terms: { dueDay: DUE_DAY, endDate: month(22), ...terms },
      ...opts,
    });
  };
  const full = (key: string): Array<{ personId: string; shareBp: number }> => [
    { personId: person(key).id, shareBp: 10_000 },
  ];

  // CO-03 · punitorios a la inmobiliaria, honorarios 6 % sobre el alquiler; dos cuotas (M-1 vencida y M0).
  await make("co03", full("garcia"), {
    startDate: PM1,
    baseRentAmount: RENT_CO03,
    lateFeeDailyBp: BP_LATE,
    lateFeeDestination: "agency",
    adminFeeBp: BP_FEE,
    adminFeeBase: "rent",
  });
  // CO-03c · lo mismo con los punitorios para el propietario.
  await make("co03c", full("garciaOwner"), {
    startDate: PM1,
    baseRentAmount: RENT_CO03,
    lateFeeDailyBp: BP_LATE,
    lateFeeDestination: "owner",
    adminFeeBp: BP_FEE,
    adminFeeBase: "rent",
  });
  // CO-03b · un cobro menor que los punitorios.
  await make("co03b", full("pereyra"), {
    startDate: PM1,
    baseRentAmount: RENT_CO03,
    lateFeeDailyBp: BP_LATE,
    lateFeeDestination: "agency",
    adminFeeBp: BP_FEE,
    adminFeeBase: "rent",
  });
  // Varias cuotas: cuatro cuotas de 10.000.000 (M-3 a M0), sin punitorios ni honorarios.
  await make("multi", full("lopez"), {
    startDate: month(-3),
    baseRentAmount: 10_000_000,
    dueDay: 10,
  });
  // CO-05 · USD, honorarios 7 %, sin punitorios.
  await make("usd", full("usd"), {
    startDate: PM1,
    currency: "USD",
    baseRentAmount: 80_000,
    adminFeeBp: 700,
    adminFeeBase: "rent",
  });
  // CO-06 · una sola cuota (M0) de 50.000.000, honorarios 6 %.
  await make("co06", full("co06"), {
    startDate: M0,
    baseRentAmount: RENT_CO03,
    adminFeeBp: BP_FEE,
    adminFeeBase: "rent",
  });
  // Dos propietarios 60/40, honorarios 6 %, una cuota (M0) de 10.000.000.
  await make(
    "multiowner",
    [
      { personId: person("multi60").id, shareBp: 6_000 },
      { personId: person("multi40").id, shareBp: 4_000 },
    ],
    { startDate: M0, baseRentAmount: 10_000_000, adminFeeBp: BP_FEE, adminFeeBase: "rent" },
  );
  // Honorarios sobre lo cobrado al propietario vs sobre el alquiler: alquiler 10.000.000 + expensas fijas 2.000.000.
  const expenses = [
    {
      kind: "expenses",
      description: "Expensas",
      amount: 2_000_000,
      fromPeriod: M0,
      toPeriod: null,
    },
  ];
  await make("feeOwner", full("misc"), {
    startDate: M0,
    baseRentAmount: 10_000_000,
    adminFeeBp: BP_FEE,
    adminFeeBase: "owner_collected",
    lineTemplates: expenses,
  });
  await make("feeRent", full("misc"), {
    startDate: M0,
    baseRentAmount: 10_000_000,
    adminFeeBp: BP_FEE,
    adminFeeBase: "rent",
    lineTemplates: expenses,
  });
  // Cobros de contratos chicos sin punitorios ni honorarios (errores, idempotencia, roles, simultaneos, alertas, rescindido).
  const plain = { baseRentAmount: 10_000_000 };
  await make("errors", full("misc"), { startDate: M0, ...plain });
  await make("idem", full("misc"), { startDate: M0, ...plain });
  await make("double", full("misc"), { startDate: M0, ...plain });
  await make("cut", full("misc"), { startDate: M0, ...plain });
  await make("old", full("misc"), { startDate: month(-3), ...plain, dueDay: 10 });
  await make("race", full("misc"), { startDate: PM1, ...plain });
  await make("void", full("misc"), { startDate: M0, ...plain });
  await make("cash", full("misc"), { startDate: M0, ...plain });
  await make("overdue", full("misc"), { startDate: month(-2), ...plain });
  await make("ended", full("misc"), { startDate: month(-2), ...plain });
  await make("agent", full("misc"), {
    startDate: M0,
    baseRentAmount: 10_000_000,
    adminFeeBp: BP_FEE,
    adminFeeBase: "rent",
  });
  await make("admin", full("misc"), { startDate: M0, ...plain });
  // Sin deuda: empieza el mes que viene, asi que no tiene cuotas emitidas (L17-09).
  await make("future", full("misc"), { startDate: month(1), ...plain });
  // En borrador (L17-05).
  await make("draft", full("misc"), { startDate: M0, ...plain }, { draft: true });

  // El contrato `ended` se rescinde al final del mes M-2: solo tiene cuota de M-2 y sigue debiendola (L17-25).
  const terminated = await api.post(`${CONTRACTS_PATH}/${lease("ended").id}/terminate`, {
    token: ownerA,
    data: { terminatedOn: lastDayBefore(month(-1)), reason: "mutual_agreement" },
  });
  expect(terminated.status, JSON.stringify(terminated.body)).toBe(200);

  // C (la otra inmobiliaria con la gestion): una caja y un contrato con cuota vencida, para probar el 404 entre inmobiliarias.
  const ownerC = await loginAs(api, world, C.owner);
  const personC = await apiCreatePerson(api, ownerC, {
    kind: "natural",
    name: `Propietario C ${U}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  S.leases.c = await createLeaseWithOwners(api, {
    token: ownerC,
    owners: [{ personId: personC.id, shareBp: 10_000 }],
    address: `Calle C ${U} 200`,
    lesseeName: `Inquilino C ${U}`,
    terms: { dueDay: DUE_DAY, endDate: month(22), startDate: PM1, baseRentAmount: 10_000_000 },
  });
  S.accounts.c = await apiCreateCashAccount(api, ownerC, {
    name: `Banco C ${U}`,
    kind: "bank",
    custody: "third_party",
    currency: "ARS",
  });

  // Las cuotas emitidas (catch-up del job real con el reloj de la prueba).
  const run = await worker.runInstallmentsGenerate({ tenantIds: [A.id, C.id] });
  expect(run.contractErrors + run.tenantErrors, JSON.stringify(run)).toBe(0);
  for (const [key, count] of [
    ["co03", 2],
    ["multi", 4],
    ["usd", 2],
    ["co06", 1],
    ["race", 2],
    ["ended", 1],
    ["overdue", 3],
  ] as const) {
    const rows = await installmentCollections(db, lease(key).id);
    expect(
      rows.filter((r) => r.status === "issued"),
      `cuotas emitidas de ${key}`,
    ).toHaveLength(count);
  }
  expect(await installmentCollections(db, lease("future").id)).toHaveLength(0);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P1 · G10 · cajas y bancos: alta, nombre repetido, desactivar
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P1 · G10 · el dueño da de alta las cajas por la interfaz (nombre repetido 409, desactivar con saldo 409) y quedan con saldo cero", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/caja`);
  await expect(page.getByRole("heading", { level: 1, name: "Caja y bancos" })).toBeVisible();

  const create = async (
    name: string,
    kind: "Efectivo" | "Banco",
    custody: "De terceros" | "Propios",
    currency: "Pesos (ARS)" | "Dólares (USD)",
  ): Promise<void> => {
    await page.getByRole("button", { name: "Nueva caja" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Nueva caja" })).toBeVisible();
    await whenHydrated(dialog.getByRole("button", { name: "Guardar" }));
    await dialog.getByLabel("Nombre", { exact: true }).fill(name);
    await dialog.getByLabel("Clase", { exact: true }).selectOption({ label: kind });
    await dialog.getByLabel("De quién es la plata").selectOption({ label: custody });
    await dialog.getByLabel("Moneda", { exact: true }).selectOption({ label: currency });
    if (kind === "Banco") {
      await dialog.getByLabel("Banco", { exact: true }).fill("Banco Ficticio");
      await dialog.getByLabel("Últimos 4 dígitos de la cuenta").fill("1234");
    }
    await clickAndWaitAction(page, dialog.getByRole("button", { name: "Guardar" }));
  };
  await create(`Banco terceros ${U}`, "Banco", "De terceros", "Pesos (ARS)");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(rowWith(page, `Banco terceros ${U}`)).toContainText(fmt(0));
  await create(`Efectivo terceros ${U}`, "Efectivo", "De terceros", "Pesos (ARS)");
  await create(`Banco USD ${U}`, "Banco", "De terceros", "Dólares (USD)");
  await create(`Caja propia ${U}`, "Banco", "Propios", "Pesos (ARS)");
  await expect(rowWith(page, `Banco USD ${U}`)).toContainText(fmt(0, "USD"));
  await expect(rowWith(page, `Caja propia ${U}`)).toContainText("Propios");

  // Nombre repetido entre cajas activas: 409 y el texto junto al campo.
  await page.getByRole("button", { name: "Nueva caja" }).click();
  const dialog = page.getByRole("dialog");
  await whenHydrated(dialog.getByRole("button", { name: "Guardar" }));
  await dialog.getByLabel("Nombre", { exact: true }).fill(`Banco terceros ${U}`);
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Guardar" }));
  await expect(dialog.getByText("Ya hay una caja activa con ese nombre")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancelar" }).click();

  const owner = await loginAs(api, world, A.owner);
  for (const [key, name] of [
    ["bank", `Banco terceros ${U}`],
    ["cash", `Efectivo terceros ${U}`],
    ["usd", `Banco USD ${U}`],
    ["own", `Caja propia ${U}`],
  ] as const) {
    const found = (await apiCashAccounts(api, owner)).find((a) => a.name === name);
    S.accounts[key] = req(found, `la caja ${name}`);
    expect(S.accounts[key]!.balance).toBe(0);
  }
  expect(account("bank")).toMatchObject({ kind: "bank", custody: "third_party", currency: "ARS" });
  expect(account("cash")).toMatchObject({ kind: "cash", custody: "third_party", currency: "ARS" });
  expect(account("usd")).toMatchObject({ kind: "bank", custody: "third_party", currency: "USD" });
  expect(account("own")).toMatchObject({ kind: "bank", custody: "own", currency: "ARS" });
  // Cajas dedicadas para saldos exactos (por la API: el alta ya se probo por la interfaz).
  S.accounts.co06 = await apiCreateCashAccount(api, owner, {
    name: `Banco CO-06 ${U}`,
    kind: "bank",
    custody: "third_party",
    currency: "ARS",
  });
  S.accounts.co03 = await apiCreateCashAccount(api, owner, {
    name: `Banco CO-03 ${U}`,
    kind: "bank",
    custody: "third_party",
    currency: "ARS",
  });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P2 · CO-03 · cobro parcial con punitorios a la inmobiliaria (L17-12, L17-13, L17-14, L17-18)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P2 · CO-03 · L17-12/13/14/18 · cobro 1 parcial con punitorios a la inmobiliaria: vista previa, recibo, asiento B+G, reparto y honorarios al centavo", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const co03 = lease("co03");
  const owner = person("garcia");
  await signIn(page, smartpropUrl, world, A.owner);

  // Pestaña «Cobros» del contrato: la deuda a hoy con la cuota vencida y el acceso a «Registrar cobro».
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${co03.id}/cobros`);
  await expect(page.getByRole("heading", { level: 2, name: "Deuda a hoy" })).toBeVisible();
  const debtTable = page.getByRole("table", { name: /Cuotas con deuda/ });
  const overdueDays = daysBetween(dayOf(PM1, DUE_DAY), TODAY);
  await expect(
    rowWith(page, new RegExp(`Vencida hace ${String(overdueDays)} días?`)),
  ).toBeVisible();
  await expect(debtTable).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Cobros registrados" })).toBeVisible();
  await expect(page.getByText("Este contrato todavía no tiene cobros.")).toBeVisible();

  // Antes: el cobro no deja correos ni avisos en la cola (O-51); se cuenta la cola de A antes y despues.
  const outboxBefore = await db.count(`SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1`, [A.id]);
  // Las constantes de CO-03 siguen la regla del diseno: 10 dias de atraso x 10 bp diarios sobre el saldo (mitad arriba).
  expect(daysBetween(dayOf(PM1, DUE_DAY), PAY1_DAY)).toBe(10);
  expect(lateFee(RENT_CO03, 10, BP_LATE)).toBe(CO03.lateFee1);
  expect(daysBetween(PAY1_DAY, PAY2_DAY)).toBe(10);
  expect(lateFee(CO03.capital2, 10, BP_LATE)).toBe(CO03.lateFee2);

  await page.getByRole("link", { name: "Registrar cobro" }).click();
  await expect(page).toHaveURL(new RegExp(`/cobranzas/nuevo\\?contrato=${co03.id}$`));
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: co03.id,
    accountName: account("co03").name,
    amount: CO03.pay1,
    receivedOn: PAY1_DAY,
    reference: `TRF-${U}`,
  });
  // Vista previa de la imputacion (O-42): el punitorio primero y el resto al alquiler.
  const preview = page.getByRole("region", { name: "Así se imputa el cobro" });
  await expect(preview).toContainText(fmt(CO03.capital1));
  await expect(preview).toContainText(fmt(CO03.lateFee1));
  await expect(preview).toContainText("Cuota con saldo");
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(fmt(CO03.pay1));
  await dialog.getByRole("button", { name: "Registrar cobro" }).click();
  await expect(page.getByText("Cobro registrado", { exact: true })).toBeVisible();
  const label1 = (
    await page
      .getByText(/^R \d{4}-\d{8}$/)
      .first()
      .innerText()
  ).trim();
  const id1 = /\/cobranzas\/([0-9a-f-]{36})/.exec(
    (await page.getByRole("link", { name: "Ver el cobro" }).getAttribute("href")) ?? "",
  )?.[1];
  expect(id1).toBeTruthy();

  // Efecto en los datos: cuota partial, interestFromDate avanza, punitorio imputado primero, asiento B+G al centavo.
  const p1 = await apiPayment(api, await loginAs(api, world, A.owner), id1!);
  S.payments.co03a = p1;
  expect(p1).toMatchObject({
    amount: CO03.pay1,
    principalAmount: CO03.capital1,
    lateFeeAmount: CO03.lateFee1,
    lateFeeDestination: "agency",
    status: "posted",
    receivedOn: PAY1_DAY,
    method: "bank_transfer",
    reference: `TRF-${U}`,
  });
  expect(label1).toBe(p1.receipt!.label);
  // Una imputacion al punitorio y otra a la linea del alquiler: 500.000 + 19.500.000, el punitorio primero.
  expect(p1.allocations.map((a) => [a.kind, a.amount])).toEqual([
    ["late_fee", CO03.lateFee1],
    ["line", CO03.capital1],
  ]);
  expect(p1.ownerShares).toHaveLength(1);
  expect(p1.ownerShares[0]).toMatchObject({
    grossAmount: CO03.capital1,
    lateFeeAmount: 0,
    feeAmount: CO03.fee1,
    netAmount: CO03.net1,
  });
  const installments = await installmentCollections(db, co03.id);
  const first = installments.find((i) => i.periodMonth === PM1)!;
  expect(first).toMatchObject({ status: "partial", interestFromDate: PAY1_DAY, lateFeeUnpaid: 0 });
  expect(installments.find((i) => i.periodMonth === M0)!.status).toBe("issued");
  const row = (await paymentRows(db, co03.id))[0]!;
  expect(
    sortedLines(await entriesOf(db, row.transactionId)),
    "asiento B + G de CO-03 (cobro 1)",
  ).toEqual(
    sortedLines([
      line("1.2", "debit", CO03.pay1),
      line("1.4", "debit", CO03.lateFee1, { contractId: co03.id }),
      line("4.4", "credit", CO03.lateFee1),
      line("1.4", "credit", CO03.pay1, { contractId: co03.id }),
      line("2.2", "debit", CO03.capital1, { personId: owner.id }),
      line("2.1", "credit", CO03.net1, { personId: owner.id }),
      line("2.7", "credit", CO03.fee1),
    ]),
  );
  // O-51: sin correos ni avisos; AuditLog con el cobro (sin la referencia: es texto libre).
  expect(await db.count(`SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1`, [A.id])).toBe(
    outboxBefore,
  );
  const audit = await db.rows<{ row: string }>(
    `SELECT to_jsonb(t)::text AS row FROM "AuditLog" t WHERE t."tenantId" = $1 AND t."entityId" = $2 AND t."action" = 'management.payment.created'`,
    [A.id, p1.id],
  );
  expect(audit).toHaveLength(1);
  expect(audit[0]!.row).not.toContain(`TRF-${U}`);
  expect(await receiptOf(db, p1.id)).toMatchObject({ pointOfSale: 1, voidedAt: null });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

test("E2E-14d · P3 · CO-03 · L17-11/18/20 · cobro 2 que cancela la cuota: punitorios solo por los dias desde el ultimo cobro, honorarios acumulados y caja al centavo", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const co03 = lease("co03");
  const owner = person("garcia");
  await signIn(page, smartpropUrl, world, A.owner);
  // El segundo cobro dice 30.805.000: punitorio 305.000 por 10 dias sobre el saldo de 30.500.000 (CO-03).
  const { paymentId } = await uiPay(page, smartpropUrl, {
    leaseId: co03.id,
    accountName: account("co03").name,
    amount: CO03.pay2,
    receivedOn: PAY2_DAY,
  });
  const token = await loginAs(api, world, A.owner);
  const p2 = await apiPayment(api, token, paymentId);
  S.payments.co03b = p2;
  expect(p2).toMatchObject({
    amount: CO03.pay2,
    principalAmount: CO03.capital2,
    lateFeeAmount: CO03.lateFee2,
  });
  expect(p2.allocations.map((a) => [a.kind, a.amount])).toEqual([
    ["late_fee", CO03.lateFee2],
    ["line", CO03.capital2],
  ]);
  expect(p2.ownerShares[0]).toMatchObject({
    grossAmount: CO03.capital2,
    feeAmount: CO03.fee2,
    netAmount: CO03.net2,
  });
  const installments = await installmentCollections(db, co03.id);
  expect(installments.find((i) => i.periodMonth === PM1)).toMatchObject({
    status: "paid",
    lateFeeUnpaid: 0,
  });
  const rows = await paymentRows(db, co03.id);
  expect(rows).toHaveLength(2);
  expect(
    sortedLines(await entriesOf(db, rows[1]!.transactionId)),
    "asiento B + G de CO-03 (cobro 2)",
  ).toEqual(
    sortedLines([
      line("1.2", "debit", CO03.pay2),
      line("1.4", "debit", CO03.lateFee2, { contractId: co03.id }),
      line("4.4", "credit", CO03.lateFee2),
      line("1.4", "credit", CO03.pay2, { contractId: co03.id }),
      line("2.2", "debit", CO03.capital2, { personId: owner.id }),
      line("2.1", "credit", CO03.net2, { personId: owner.id }),
      line("2.7", "credit", CO03.fee2),
    ]),
  );
  // Saldos (CO-03): punitorios 805.000 a la inmobiliaria, honorarios 3.000.000 acumulados, a pagar a García 47.000.000.
  expect(await netOfPayments(db, A.id, co03.id, "4.4")).toBe(-805_000);
  expect(await netOfPayments(db, A.id, co03.id, "2.7")).toBe(-3_000_000);
  expect((await ledgerBalance(db, A.id, { code: "2.1", personId: owner.id })).net).toBe(
    -47_000_000,
  );
  // Caja: 20.000.000 + 30.805.000 = 50.805.000, tambien en la pantalla de movimientos (entradas y saldo).
  const caja = (await apiCashAccounts(api, token)).find((a) => a.id === account("co03").id)!;
  expect(caja.balance).toBe(CO03.pay1 + CO03.pay2);
  await page.goto(`${smartpropUrl}/panel/gestion/caja/${account("co03").id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Movimientos de ${account("co03").name}` }),
  ).toBeVisible();
  await expect(page.getByText("Saldo actual").locator("..")).toContainText(
    fmt(CO03.pay1 + CO03.pay2),
  );
  await expect(
    rowWith(page, "Cobro de alquiler").filter({ hasText: fmt(CO03.pay1) }),
  ).toBeVisible();
  await expect(
    rowWith(page, "Cobro de alquiler").filter({ hasText: fmt(CO03.pay2) }),
  ).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(A.id).not.toBe(B.id);
});

// ---------------------------------------------------------------------------------------------------------------
// P4 · CO-03c y CO-03b · punitorios al propietario, fecha anterior al ultimo cobro y cobro menor que los punitorios
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P4 · CO-03c · L17-15 · punitorios al propietario: Haber 2.1 sin honorarios sobre ellos; y L17-08 una fecha anterior al ultimo cobro de la cuota se rechaza", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const lc = lease("co03c");
  const owner = person("garciaOwner");
  await signIn(page, smartpropUrl, world, A.owner);
  const { paymentId } = await uiPay(page, smartpropUrl, {
    leaseId: lc.id,
    accountName: account("co03").name,
    amount: CO03.pay1,
    receivedOn: PAY1_DAY,
  });
  const token = await loginAs(api, world, A.owner);
  const p = await apiPayment(api, token, paymentId);
  S.payments.co03c = p;
  expect(p).toMatchObject({
    lateFeeAmount: CO03.lateFee1,
    principalAmount: CO03.capital1,
    lateFeeDestination: "owner",
  });
  // CO-03c: neto 18.830.000 = bruto 19.500.000 + punitorios 500.000 - honorarios 1.170.000 (los punitorios no son base).
  expect(p.ownerShares[0]).toMatchObject({
    grossAmount: CO03.capital1,
    lateFeeAmount: CO03.lateFee1,
    feeAmount: CO03.fee1,
    netAmount: 18_830_000,
  });
  const row = (await paymentRows(db, lc.id))[0]!;
  const sums = sumLines(await entriesOf(db, row.transactionId));
  expect(sums).toEqual({
    [sumKey("1.2", "debit")]: CO03.pay1,
    [sumKey("1.4", "debit", { contractId: lc.id })]: CO03.lateFee1,
    [sumKey("1.4", "credit", { contractId: lc.id })]: CO03.pay1,
    [sumKey("2.2", "debit", { personId: owner.id })]: CO03.capital1,
    [sumKey("2.1", "credit", { personId: owner.id })]: 18_830_000,
    [sumKey("2.7", "credit")]: CO03.fee1,
  });
  expect(
    Object.keys(sums).some((k) => k.startsWith("4.4|")),
    "los punitorios del propietario no van a 4.4",
  ).toBe(false);

  // La pantalla del cobro muestra el reparto al propietario (el dueño ve los honorarios).
  await page.goto(paymentPageUrl(smartpropUrl, paymentId));
  const shares = page.getByRole("table", { name: "Reparto a propietarios" });
  const ownerRow = shares.getByRole("row").filter({ hasText: owner.name });
  for (const amount of [CO03.capital1, CO03.lateFee1, CO03.fee1, 18_830_000]) {
    await expect(ownerRow).toContainText(fmt(amount));
  }

  // L17-08 · el cobro ya registrado esta fechado el 15: uno del 14 es anterior al ultimo cobro de la cuota.
  const before = await transactionCount(db, A.id);
  const day14 = dayOf(PM1, 14);
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: lc.id,
    accountName: account("co03").name,
    amount: 100_000,
    receivedOn: day14,
  });
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  await expect(
    page.getByText("La fecha es anterior al último cobro de una cuota del contrato"),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const rejected = await postPayment(api, token, {
    contractId: lc.id,
    cashAccountId: account("co03").id,
    amount: 100_000,
    receivedOn: day14,
  });
  expectFail(rejected, 422, "BACKDATE_NOT_ALLOWED");
  expect(await paymentRows(db, lc.id)).toHaveLength(1);
  expect(await transactionCount(db, A.id)).toBe(before);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

test("E2E-14d · P4b · CO-03b · L17-16 · un cobro menor que los punitorios paga punitorios, no toca el capital y deja el resto en `lateFeeUnpaid`", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  const lb = lease("co03b");
  await signIn(page, smartpropUrl, world, A.owner);
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: lb.id,
    accountName: account("co03").name,
    amount: 300_000,
    receivedOn: PAY1_DAY,
  });
  const preview = page.getByRole("region", { name: "Así se imputa el cobro" });
  await expect(preview).toContainText(fmt(300_000));
  await expect(preview).toContainText(fmt(200_000));
  const { paymentId } = await submitPayment(page);
  const p = await apiPayment(api, await loginAs(api, world, A.owner), paymentId);
  expect(p).toMatchObject({ amount: 300_000, principalAmount: 0, lateFeeAmount: 300_000 });
  expect(p.allocations.map((a) => [a.kind, a.amount])).toEqual([["late_fee", 300_000]]);
  expect(
    p.ownerShares.reduce((sum, share) => sum + share.feeAmount, 0),
    "sin capital no hay honorarios",
  ).toBe(0);
  const installments = await installmentCollections(db, lb.id);
  expect(installments.find((i) => i.periodMonth === PM1)).toMatchObject({
    status: "issued",
    interestFromDate: PAY1_DAY,
    lateFeeUnpaid: 200_000,
  });
  const row = (await paymentRows(db, lb.id))[0]!;
  expect(sortedLines(await entriesOf(db, row.transactionId))).toEqual(
    sortedLines([
      line("1.2", "debit", 300_000),
      line("1.4", "debit", 300_000, { contractId: lb.id }),
      line("4.4", "credit", 300_000),
      line("1.4", "credit", 300_000, { contractId: lb.id }),
    ]),
  );
});

// ---------------------------------------------------------------------------------------------------------------
// P5 · varias cuotas, exceso de monto, cobro total y contrato sin deuda
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P5 · L17-17/10/11/09 · un cobro cubre varias cuotas de la mas vieja a la mas nueva; el exceso se rechaza; «cobrar toda la deuda» deja el contrato sin deuda", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const m = lease("multi");
  await signIn(page, smartpropUrl, world, A.owner);
  const token = await loginAs(api, world, A.owner);

  // 25.000.000 sobre cuatro cuotas de 10.000.000: paga las dos primeras y 5.000.000 de la tercera.
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: m.id,
    accountName: account("bank").name,
    amount: 25_000_000,
  });
  const preview = page.getByRole("region", { name: "Así se imputa el cobro" });
  await expect(preview).toContainText("Cuota pagada");
  await expect(preview).toContainText("Cuota con saldo");
  const { paymentId } = await submitPayment(page);
  const p = await apiPayment(api, token, paymentId);
  S.payments.multi = p;
  expect(p.allocations.map((a) => [a.periodMonth, a.kind, a.amount])).toEqual([
    [month(-3), "line", 10_000_000],
    [month(-2), "line", 10_000_000],
    [month(-1), "line", 5_000_000],
  ]);
  expect((await installmentCollections(db, m.id)).map((i) => [i.periodMonth, i.status])).toEqual([
    [month(-3), "paid"],
    [month(-2), "paid"],
    [month(-1), "partial"],
    [M0, "issued"],
  ]);
  await page.goto(paymentPageUrl(smartpropUrl, paymentId));
  await expect(page.getByRole("table", { name: "Imputación" }).getByRole("rowheader")).toHaveText([
    periodLabel(month(-3)),
    periodLabel(month(-2)),
    periodLabel(month(-1)),
  ]);

  // L17-10 · lo que queda de deuda es 15.000.000: un centavo mas se rechaza en la pantalla y en la API, sin crear nada.
  const before = await transactionCount(db, A.id);
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: m.id,
    accountName: account("bank").name,
    amount: 15_000_001,
  });
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  await expect(
    page.getByText("El monto supera la deuda más los punitorios a esa fecha").first(),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const exceeded = await postPayment(api, token, {
    contractId: m.id,
    cashAccountId: account("bank").id,
    amount: 15_000_001,
    receivedOn: TODAY,
  });
  expectFail(exceeded, 422, "PAYMENT_EXCEEDS_DEBT");
  expect(await paymentRows(db, m.id)).toHaveLength(1);
  expect(await transactionCount(db, A.id)).toBe(before);

  // Cobro total de lo que queda con el boton «Cobrar toda la deuda».
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: m.id,
    accountName: account("bank").name,
    amount: "all",
  });
  await expect(page.getByLabel("Monto", { exact: true })).toHaveValue(/^150\.?000,00$/);
  const total = await submitPayment(page);
  expect((await installmentCollections(db, m.id)).every((i) => i.status === "paid")).toBe(true);
  const final = await apiPayment(api, token, total.paymentId);
  expect(final).toMatchObject({ amount: 15_000_000, lateFeeAmount: 0 });

  // L17-09 · sin deuda: la pantalla lo explica y la API responde 409.
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${m.id}/cobros`);
  await expect(page.getByText("Este contrato no tiene deuda a hoy.")).toBeVisible();
  await page.goto(newPaymentUrl(smartpropUrl, m.id));
  await expect(page.getByText("No hay nada para cobrar")).toBeVisible();
  const nothing = await postPayment(api, token, {
    contractId: m.id,
    cashAccountId: account("bank").id,
    amount: 100,
    receivedOn: TODAY,
  });
  expectFail(nothing, 409, "NOTHING_TO_ALLOCATE");
  const debt = ContractDebtDtoSchema.parse(envelope(await api.get(debtPath(m.id), { token })).data);
  expect(debt).toMatchObject({ installments: [], totalDue: 0, capitalPending: 0 });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P6 · CO-05 · contrato en USD
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P6 · CO-05 · L17-06/11 · contrato en USD: una caja en pesos se rechaza (CURRENCY_MISMATCH) sin crear nada y la pantalla solo ofrece cajas en dolares; el cobro entra al banco en USD", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const lu = lease("usd");
  const owner = person("usd");
  const token = await loginAs(api, world, A.owner);
  const receiptsBefore = await db.count(`SELECT 1 FROM "Receipt" WHERE "tenantId" = $1`, [A.id]);
  const txBefore = await transactionCount(db, A.id);
  expectFail(
    await postPayment(api, token, {
      contractId: lu.id,
      cashAccountId: account("bank").id,
      amount: 80_000,
      receivedOn: TODAY,
    }),
    422,
    "CURRENCY_MISMATCH",
  );
  expect(await paymentRows(db, lu.id)).toHaveLength(0);
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  expect(await db.count(`SELECT 1 FROM "Receipt" WHERE "tenantId" = $1`, [A.id])).toBe(
    receiptsBefore,
  );

  await signIn(page, smartpropUrl, world, A.owner);
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: lu.id,
    accountName: account("usd").name,
    amount: 80_000,
  });
  const options = await page
    .getByLabel("Caja", { exact: true })
    .locator("option")
    .allTextContents();
  expect(options).toContain(account("usd").name);
  expect(options, "ninguna caja en pesos").not.toContain(account("bank").name);
  expect(options, "ni la propia").not.toContain(account("own").name);
  await expect(page.getByText(fmt(80_000, "USD")).first()).toBeVisible();
  const { paymentId } = await submitPayment(page);
  await expect(page.getByText(`Registramos ${fmt(80_000, "USD")}`)).toBeVisible();
  const p = await apiPayment(api, token, paymentId);
  S.payments.usd = p;
  expect(p).toMatchObject({ currency: "USD", amount: 80_000, principalAmount: 80_000 });
  expect(p.ownerShares[0]).toMatchObject({ feeAmount: 5_600, netAmount: 74_400 });
  const row = (await paymentRows(db, lu.id))[0]!;
  expect(sortedLines(await entriesOf(db, row.transactionId))).toEqual(
    sortedLines([
      line("1.2", "debit", 80_000),
      line("1.4", "credit", 80_000, { contractId: lu.id }),
      line("2.2", "debit", 80_000, { personId: owner.id }),
      line("2.1", "credit", 74_400, { personId: owner.id }),
      line("2.7", "credit", 5_600),
    ]),
  );
  const currencies = await db.rows<{ currency: string }>(
    `SELECT DISTINCT "currency" FROM "LedgerEntry" WHERE "transactionId" = $1`,
    [row.transactionId],
  );
  expect(currencies.map((c) => c.currency)).toEqual(["USD"]);
  expect((await apiCashAccounts(api, token)).find((a) => a.id === account("usd").id)!.balance).toBe(
    80_000,
  );
  await page.goto(`${smartpropUrl}/panel/gestion/caja`);
  await expect(rowWith(page, account("usd").name)).toContainText(fmt(80_000, "USD"));
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P7 · recibo y PDF con el texto verificado
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P7 · L17-23 · el recibo tiene su numero correlativo y el PDF que baja el navegador lleva los importes al centavo, sin honorarios ni propietarios; se guarda una sola vez", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);

  const p1 = payment("co03a");
  const co03 = lease("co03");
  const receipt1 = await receiptOf(db, p1.id);
  const label1 = receiptLabel(receipt1);
  expect(p1.receipt!.label).toBe(label1);
  expect(p1.receipt!.label).toMatch(/^R 0001-\d{8}$/);
  expect(
    receipt1.documentId,
    "el PDF todavia no se genero: se guarda la primera vez que se pide",
  ).toBeNull();

  // El enlace firmado lo pide la pantalla al tocar; el PDF queda en el almacen y se lee.
  const first = await downloadReceiptPdf(page, smartpropUrl, p1.id, label1);
  expect(first.url.pathname).toMatch(new RegExp(`^/tenants/${A.id}/documents/[0-9a-f-]{36}$`));
  expect(first.url.searchParams.get("type")).toBe("application/pdf");
  expect(first.url.searchParams.get("signature")).toMatch(/^[0-9a-f]{64}$/);
  expect(first.url.search, "el nombre del inquilino no viaja en la URL").not.toContain(U);
  const text = first.text;
  expect(text).toContain(label1);
  expect(text).toContain(`Fecha de emisión: ${dmy(TODAY)}`);
  expect(text).toContain(`Fecha de cobro ${dmy(PAY1_DAY)}`);
  expect(text).toContain(`Contrato N.º ${String(co03.number)}`);
  expect(text).toContain(`Inquilino co03 ${U}`);
  expect(text).toContain(`Calle co03 ${U} 100`);
  expect(text).toContain(`Alquiler ${pdfPeriod(PM1)} ${fmt(CO03.capital1)}`);
  expect(text).toContain(`Punitorios ${pdfPeriod(PM1)} ${fmt(CO03.lateFee1)}`);
  expect(text).toContain(`Alquiler y cargos: ${fmt(CO03.capital1)}`);
  expect(text).toContain(`Punitorios: ${fmt(CO03.lateFee1)}`);
  expect(text).toContain(`Total recibido: ${fmt(CO03.pay1)}`);
  expect(text).toContain("Transferencia bancaria");
  expect(text).toContain(`Referencia TRF-${U}`);
  expect(text).toContain(RECEIPT_LEGEND);
  expect(text, "un recibo vigente no lleva la marca").not.toContain("ANULADO");
  // El recibo es para el inquilino: nada de honorarios ni del reparto a propietarios (O-46).
  expect(text).not.toContain("Honorarios");
  expect(text).not.toContain(fmt(CO03.fee1));
  expect(text).not.toContain(fmt(CO03.net1));
  expect(text).not.toContain(person("garcia").name);

  // Se guarda la primera vez: el segundo pedido usa el mismo documento (un solo `Document` y la misma clave).
  const docs = async (): Promise<number> =>
    db.count(`SELECT 1 FROM "Document" WHERE "tenantId" = $1 AND "kind" = 'receipt'`, [A.id]);
  const docsAfterFirst = await docs();
  const second = await downloadReceiptPdf(page, smartpropUrl, p1.id, label1);
  expect(second.key).toBe(first.key);
  expect(await docs()).toBe(docsAfterFirst);
  const stored = await receiptOf(db, p1.id);
  expect(stored.documentId).not.toBeNull();
  expect(await receiptStorageKey(db, stored.id)).toBe(first.key);
  const dto = ReceiptDtoSchema.parse(
    envelope(await api.get(`${PAYMENTS_PATH}/${p1.id}/receipt`, { token })).data,
  );
  expect(dto).toMatchObject({
    hasDocument: true,
    voidedAt: null,
    amount: CO03.pay1,
    label: label1,
  });

  // El recibo del cobro en USD lleva «US$» y su importe.
  const pu = payment("usd");
  const labelU = pu.receipt!.label;
  const usd = await downloadReceiptPdf(page, smartpropUrl, pu.id, labelU);
  expect(usd.text).toContain(`Total recibido: ${fmt(80_000, "USD")}`);
  expect(usd.text).toContain(`Alquiler ${pdfPeriod(PM1)} ${fmt(80_000, "USD")}`);
  expect(usd.text).not.toContain("ANULADO");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P8 · CO-06 · correccion de un cobro por reversa
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P8 · CO-06 · L22-05/15/17 · un cobro cargado por error se revierte con motivo: recibo ANULADO con su numero, cuota otra vez abierta, cobro correcto y el libro conserva las cuatro transacciones", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const lc = lease("co06");
  const owner = person("co06");
  const bank = account("co06");
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);

  // Cobro cargado por error: 5.000.000 en lugar de 50.000.000.
  const wrong = await uiPay(page, smartpropUrl, {
    leaseId: lc.id,
    accountName: bank.name,
    amount: 5_000_000,
  });
  const pWrong = await apiPayment(api, token, wrong.paymentId);
  S.payments.co06wrong = pWrong;
  const wrongRow = (await paymentRows(db, lc.id))[0]!;
  const wrongLines = [
    line("1.2", "debit", 5_000_000),
    line("1.4", "credit", 5_000_000, { contractId: lc.id }),
    line("2.2", "debit", 5_000_000, { personId: owner.id }),
    line("2.1", "credit", 4_700_000, { personId: owner.id }),
    line("2.7", "credit", 300_000),
  ];
  expect(sortedLines(await entriesOf(db, wrongRow.transactionId))).toEqual(sortedLines(wrongLines));
  expect((await installmentCollections(db, lc.id))[0]).toMatchObject({ status: "partial" });

  // El PDF del recibo vigente se genera antes de revertir (el anulado sera otro documento).
  const vigent = await downloadReceiptPdf(page, smartpropUrl, wrong.paymentId, wrong.label);
  expect(vigent.text).not.toContain("ANULADO");
  const receiptWrong = await receiptOf(db, wrong.paymentId);
  const docBefore = receiptWrong.documentId;
  expect(docBefore).not.toBeNull();

  // Revertir por la interfaz: primero sin motivo (L22-17), despues con motivo y nota.
  await page.goto(paymentPageUrl(smartpropUrl, wrong.paymentId));
  const open = page.getByRole("button", { name: "Revertir cobro", exact: true });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Revertir el cobro" })).toBeVisible();
  await dialog.getByRole("button", { name: "Revertir cobro", exact: true }).click();
  await expect(dialog.getByText("Elegí el motivo de la reversa.")).toBeVisible();
  expect((await paymentRows(db, lc.id))[0]!.status, "sin motivo no se revierte").toBe("posted");
  await dialog.getByLabel("Motivo", { exact: true }).selectOption({ label: "El monto estaba mal" });
  await dialog.getByLabel("Nota (opcional)").fill("Carga equivocada");
  await dialog.getByRole("button", { name: "Revertir cobro", exact: true }).click();
  await expect(page.getByText("Cobro revertido. El recibo quedó anulado.")).toBeVisible();
  await expect(page.getByText("ANULADO").first()).toBeVisible();
  await expect(page.getByText("Revertido", { exact: true }).first()).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(page.getByText("El monto estaba mal")).toBeVisible();
  await expect(page.getByText("Carga equivocada")).toBeVisible();

  // En los datos: cobro reversed, reversa del asiento B con los lados invertidos, recibo anulado con su numero, cuota otra vez abierta.
  const reversed = (await paymentRows(db, lc.id))[0]!;
  expect(reversed).toMatchObject({
    status: "reversed",
    reversalReasonCode: "wrong_amount",
    reversalNote: "Carga equivocada",
  });
  expect(reversed.reversalTransactionId).not.toBeNull();
  expect(sortedLines(await entriesOf(db, reversed.reversalTransactionId!))).toEqual(
    sortedLines(
      wrongLines.map((l) => ({ ...l, direction: l.direction === "debit" ? "credit" : "debit" })),
    ),
  );
  const kind = await db.one<{ kind: string; reasonCode: string; reverses: string }>(
    `SELECT "kind", "reasonCode", "reversesTransactionId" AS reverses FROM "LedgerTransaction" WHERE "id" = $1`,
    [reversed.reversalTransactionId],
  );
  expect(kind).toMatchObject({
    kind: "reversal",
    reasonCode: "wrong_amount",
    reverses: wrongRow.transactionId,
  });
  expect(await receiptOf(db, wrong.paymentId)).toMatchObject({
    number: receiptWrong.number,
    documentId: docBefore,
  });
  expect((await receiptOf(db, wrong.paymentId)).voidedAt).not.toBeNull();
  expect((await installmentCollections(db, lc.id))[0]).toMatchObject({ status: "issued" });
  const debt = ContractDebtDtoSchema.parse(
    envelope(await api.get(debtPath(lc.id), { token })).data,
  );
  expect(debt.capitalPending).toBe(RENT_CO03);

  // Reintento de la misma reversa (L22-14, O-48): 200 con la misma reversa; con otro motivo, 409 ALREADY_REVERSED (L22-03).
  const again = await api.post(`${PAYMENTS_PATH}/${wrong.paymentId}/reverse`, {
    token,
    data: { reasonCode: "wrong_amount", note: "Carga equivocada" },
  });
  expect(again.status, JSON.stringify(again.body)).toBe(200);
  expect(await paymentRows(db, lc.id)).toHaveLength(1);
  expect(
    await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`, [
      wrongRow.transactionId,
    ]),
    "una sola reversa",
  ).toBe(1);
  expectFail(
    await api.post(`${PAYMENTS_PATH}/${wrong.paymentId}/reverse`, {
      token,
      data: { reasonCode: "duplicate" },
    }),
    409,
    "ALREADY_REVERSED",
  );

  // El PDF del recibo anulado es OTRO documento con la marca ANULADO; el recibo conserva su documento y su numero (O-52).
  const voided = await downloadReceiptPdf(page, smartpropUrl, wrong.paymentId, wrong.label);
  expect(voided.key).not.toBe(vigent.key);
  expect(voided.text).toContain("ANULADO");
  expect(voided.text).toContain(`Recibo anulado el ${dmy(TODAY)}. El número no se reutiliza.`);
  expect(voided.text).toContain(wrong.label);
  expect(voided.text).toContain(`Total recibido: ${fmt(5_000_000)}`);
  expect((await receiptOf(db, wrong.paymentId)).documentId).toBe(docBefore);

  // La lista muestra el recibo tachado con «ANULADO» y el filtro «Revertido» solo trae los revertidos.
  await page.goto(`${smartpropUrl}/panel/gestion/cobranzas`);
  await expect(rowWith(page, wrong.label)).toContainText("ANULADO");
  await expect(rowWith(page, wrong.label)).toContainText("Revertido");

  // Cobro correcto: 50.000.000. El numero del recibo es el siguiente: el anulado conserva el suyo (sin saltos ni reutilizacion).
  const right = await uiPay(page, smartpropUrl, {
    leaseId: lc.id,
    accountName: bank.name,
    amount: RENT_CO03,
  });
  const pRight = await apiPayment(api, token, right.paymentId);
  S.payments.co06right = pRight;
  expect((await receiptOf(db, right.paymentId)).number).toBe(receiptWrong.number + 1);
  expect(right.label).not.toBe(wrong.label);
  // L22-17 · la reversa sin codigo de motivo se rechaza (422) y el cobro vigente no cambia.
  expectFail(
    await api.post(`${PAYMENTS_PATH}/${right.paymentId}/reverse`, {
      token,
      data: { note: "sin motivo" },
    }),
    422,
    "VALIDATION_ERROR",
  );
  expectFail(
    await api.post(`${PAYMENTS_PATH}/${right.paymentId}/reverse`, {
      token,
      data: { reasonCode: "no_existe" },
    }),
    422,
    "VALIDATION_ERROR",
  );
  expect((await paymentRows(db, lc.id)).find((r) => r.id === right.paymentId)!.status).toBe(
    "posted",
  );
  expect(await contractTransactions(db, lc.id)).toEqual([
    "installment_issue",
    "lease_payment",
    "reversal",
    "lease_payment",
  ]);
  // Saldos finales de CO-06: banco 50.000.000 · 2.1 García 47.000.000 · 2.7 3.000.000 · 1.4 y 2.2 en cero.
  expect((await apiCashAccounts(api, token)).find((a) => a.id === bank.id)!.balance).toBe(
    RENT_CO03,
  );
  expect((await ledgerBalance(db, A.id, { code: "1.2", cashAccountId: bank.id })).net).toBe(
    RENT_CO03,
  );
  expect((await ledgerBalance(db, A.id, { code: "2.1", personId: owner.id })).net).toBe(
    -47_000_000,
  );
  expect(await netOfPayments(db, A.id, lc.id, "2.7")).toBe(-3_000_000);
  expect((await ledgerBalance(db, A.id, { code: "1.4", contractId: lc.id })).net).toBe(0);
  expect((await ledgerBalance(db, A.id, { code: "2.2", personId: owner.id })).net).toBe(0);
  expect((await installmentCollections(db, lc.id))[0]).toMatchObject({ status: "paid" });

  // Ningun asiento se edita ni se borra (L22-16, SEC-22): un trigger lo impide aun con el rol dueño de las tablas.
  await expect(
    db.exec(`UPDATE "LedgerTransaction" SET "occurredOn" = "occurredOn" + 1 WHERE "id" = $1`, [
      wrongRow.transactionId,
    ]),
  ).rejects.toThrow();
  await expect(
    db.exec(`DELETE FROM "LedgerEntry" WHERE "transactionId" = $1`, [wrongRow.transactionId]),
  ).rejects.toThrow();
  await expect(
    db.exec(`DELETE FROM "LedgerTransaction" WHERE "id" = $1`, [reversed.reversalTransactionId]),
  ).rejects.toThrow();

  // Los movimientos de la caja muestran los tres asientos (entra, reversa que sale, entra) y su saldo.
  await page.goto(`${smartpropUrl}/panel/gestion/caja/${bank.id}`);
  await expect(page.getByText("Saldo actual").locator("..")).toContainText(fmt(RENT_CO03));
  await expect(rowWith(page, "Reversa").filter({ hasText: fmt(5_000_000) })).toBeVisible();
  await expect(rowWith(page, "Cobro de alquiler")).toHaveCount(2);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P9 · varios propietarios (L17-19) y reversa con una parte en una liquidacion (L22-06)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P9 · L17-19 · L22-06 · dos propietarios 60/40: reparto, honorarios por propietario y asientos; con una parte en una liquidacion la reversa se rechaza (409 IN_ISSUED_SETTLEMENT)", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const lm = lease("multiowner");
  const o60 = person("multi60");
  const o40 = person("multi40");
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const { paymentId } = await uiPay(page, smartpropUrl, {
    leaseId: lm.id,
    accountName: account("bank").name,
    amount: 10_000_000,
  });
  const p = await apiPayment(api, token, paymentId);
  S.payments.multiowner = p;
  const byOwner = new Map(p.ownerShares.map((s) => [s.owner.id, s]));
  expect(byOwner.get(o60.id)).toMatchObject({
    grossAmount: 6_000_000,
    feeAmount: 360_000,
    netAmount: 5_640_000,
  });
  expect(byOwner.get(o40.id)).toMatchObject({
    grossAmount: 4_000_000,
    feeAmount: 240_000,
    netAmount: 3_760_000,
  });
  const row = (await paymentRows(db, lm.id))[0]!;
  expect(sumLines(await entriesOf(db, row.transactionId))).toEqual({
    [sumKey("1.2", "debit")]: 10_000_000,
    [sumKey("1.4", "credit", { contractId: lm.id })]: 10_000_000,
    [sumKey("2.2", "debit", { personId: o60.id })]: 6_000_000,
    [sumKey("2.2", "debit", { personId: o40.id })]: 4_000_000,
    [sumKey("2.1", "credit", { personId: o60.id })]: 5_640_000,
    [sumKey("2.1", "credit", { personId: o40.id })]: 3_760_000,
    [sumKey("2.7", "credit")]: 600_000,
  });
  await page.goto(paymentPageUrl(smartpropUrl, paymentId));
  const shares = page.getByRole("table", { name: "Reparto a propietarios" });
  await expect(shares.getByRole("row").filter({ hasText: o60.name })).toContainText(fmt(5_640_000));
  await expect(shares.getByRole("row").filter({ hasText: o40.name })).toContainText(fmt(3_760_000));

  // L22-06 · una parte ya entro a una liquidacion EMITIDA (la crea y emite la API real de GM5-04, con su numero, sus lineas y las
  // partes marcadas): la reversa se rechaza.
  const settlementDraft = envelope(
    await api.post(SETTLEMENTS_PATH, {
      token,
      data: { ownerPersonId: o60.id, currency: "ARS", cutoffDate: TODAY },
    }),
  ).data as { id: string };
  const settlementIssued = envelope(
    await api.post(`${SETTLEMENTS_PATH}/${settlementDraft.id}/issue`, { token }),
  ).data as { id: string; status: string };
  expect(settlementIssued.status).toBe("issued");
  const txBefore = await transactionCount(db, A.id);
  await page.goto(paymentPageUrl(smartpropUrl, paymentId));
  const open = page.getByRole("button", { name: "Revertir cobro", exact: true });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Motivo", { exact: true }).selectOption({ label: "Se cargó dos veces" });
  await dialog.getByRole("button", { name: "Revertir cobro", exact: true }).click();
  await expect(
    dialog.getByText("Este cobro ya está incluido en una liquidación emitida"),
  ).toBeVisible();
  expectFail(
    await api.post(`${PAYMENTS_PATH}/${paymentId}/reverse`, {
      token,
      data: { reasonCode: "duplicate" },
    }),
    409,
    "IN_ISSUED_SETTLEMENT",
  );
  expect((await paymentRows(db, lm.id))[0]!.status).toBe("posted");
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  // Se libera anulando la liquidacion (las partes quedan libres en la misma transaccion).
  expect(
    envelope(await api.post(`${SETTLEMENTS_PATH}/${settlementDraft.id}/void`, { token })).data,
  ).toMatchObject({ status: "void" });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

test("E2E-14d · P10 · L17-20 · los honorarios los fija el contrato: sobre el alquiler (600.000) o sobre todo lo cobrado al propietario (720.000); los punitorios nunca son base", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const owner = person("misc");
  const own = await apiPay(api, token, {
    contractId: lease("feeOwner").id,
    cashAccountId: account("bank").id,
    amount: 12_000_000,
    receivedOn: TODAY,
  });
  const rent = await apiPay(api, token, {
    contractId: lease("feeRent").id,
    cashAccountId: account("bank").id,
    amount: 12_000_000,
    receivedOn: TODAY,
  });
  for (const p of [own, rent]) {
    expect(p.allocations.map((a) => [a.lineKind, a.amount])).toEqual([
      ["rent", 10_000_000],
      ["expenses", 2_000_000],
    ]);
  }
  expect(own.ownerShares[0]).toMatchObject({ feeAmount: 720_000, netAmount: 11_280_000 });
  expect(rent.ownerShares[0]).toMatchObject({ feeAmount: 600_000, netAmount: 11_400_000 });
  expect(owner.id).toBe(own.ownerShares[0]!.owner.id);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(A.id).not.toBe(B.id);
});

// ---------------------------------------------------------------------------------------------------------------
// P11 · errores de L17: nada se crea cuando se rechaza
// ---------------------------------------------------------------------------------------------------------------

/** Cobros, asientos y recibos de A: si un pedido se rechaza, ninguno de los tres cambia. */
async function ledgerSnapshot(db: TestDb, tenantId: string) {
  return {
    transactions: await transactionCount(db, tenantId),
    payments: await db.count(`SELECT 1 FROM "LeasePayment" WHERE "tenantId" = $1`, [tenantId]),
    receipts: await db.count(`SELECT 1 FROM "Receipt" WHERE "tenantId" = $1`, [tenantId]),
    allocations: await db.count(`SELECT 1 FROM "PaymentAllocation" WHERE "tenantId" = $1`, [
      tenantId,
    ]),
  };
}

test("E2E-14d · P11 · L17-05/07/08/09/10/22/26 · cada error de la API (404, 409, 422) se rechaza sin crear cobro, asiento ni recibo; el dueño puede fechar mas de 62 dias atras y el admin no", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const adminToken = await loginAs(api, world, req(A.admin, "el admin de A"));
  const tokenC = await loginAs(api, world, world.tenants.C.owner);
  const base: PaymentBody = {
    contractId: lease("errors").id,
    cashAccountId: account("bank").id,
    amount: 1_000_000,
    receivedOn: TODAY,
  };
  const before = await ledgerSnapshot(db, A.id);

  // L17-05 · borrador, contrato de otra inmobiliaria y caja de otra inmobiliaria: 404 (nunca 403).
  expectFail(await postPayment(api, token, { ...base, contractId: lease("draft").id }), 404);
  expectFail(await postPayment(api, token, { ...base, contractId: lease("c").id }), 404);
  expectFail(await postPayment(api, token, { ...base, cashAccountId: account("c").id }), 404);
  expectFail(await postPayment(api, tokenC, { ...base, cashAccountId: account("c").id }), 404); // contrato de A visto desde C
  // L17-07 · caja propia de la inmobiliaria: el alquiler cobrado es plata de los propietarios.
  expectFail(
    await postPayment(api, token, { ...base, cashAccountId: account("own").id }),
    422,
    "CASH_ACCOUNT_CUSTODY_INVALID",
  );
  // L17-22 · cobro en efectivo contra una caja de banco: 422 sobre el campo `method` (O-45).
  const cashOnBank = await postPayment(api, token, { ...base, method: "cash" });
  expectFail(cashOnBank, 422, "VALIDATION_ERROR");
  expect(JSON.stringify(cashOnBank.body)).toContain("method");
  // L17-08 · fecha futura.
  expectFail(
    await postPayment(api, token, { ...base, receivedOn: addDays(TODAY, 1) }),
    422,
    "BACKDATE_NOT_ALLOWED",
  );
  // L17-10 · mas que la deuda (10.000.000 de la unica cuota).
  expectFail(
    await postPayment(api, token, { ...base, amount: 10_000_001 }),
    422,
    "PAYMENT_EXCEEDS_DEBT",
  );
  // L17-09 · contrato sin deuda (empieza el mes que viene).
  expectFail(
    await postPayment(api, token, { ...base, contractId: lease("future").id }),
    409,
    "NOTHING_TO_ALLOCATE",
  );
  // Forma del cuerpo y de la cabecera: monto no positivo, con decimales y sin `Idempotency-Key`.
  expectFail(await postPayment(api, token, { ...base, amount: 0 }), 422, "VALIDATION_ERROR");
  expectFail(await postPayment(api, token, { ...base, amount: 100.5 }), 422, "VALIDATION_ERROR");
  expectFail(await postPayment(api, token, base, null), 422, "VALIDATION_ERROR");
  expect(await ledgerSnapshot(db, A.id), "ningun rechazo deja rastro").toEqual(before);

  // L17-26 · un cobro de otra inmobiliaria por id: 404.
  const foreign = payment("co03a");
  expectFail(await api.get(`${PAYMENTS_PATH}/${foreign.id}`, { token: tokenC }), 404);
  expectFail(await api.get(`${PAYMENTS_PATH}/${foreign.id}/receipt`, { token: tokenC }), 404);

  // L17-08 · mas de 62 dias atras: el admin recibe 422; el dueño puede (CO: «salvo owner»).
  const old = lease("old");
  const oldDay = addDays(TODAY, -70);
  const oldBody: PaymentBody = {
    contractId: old.id,
    cashAccountId: account("bank").id,
    amount: 10_000_000,
    receivedOn: oldDay,
  };
  expectFail(await postPayment(api, adminToken, oldBody), 422, "BACKDATE_NOT_ALLOWED");
  expect(await paymentRows(db, old.id)).toHaveLength(0);
  const ownerOld = await apiPay(api, token, oldBody);
  expect(ownerOld).toMatchObject({ receivedOn: oldDay, status: "posted" });
  expect(await paymentRows(db, old.id)).toHaveLength(1);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

test("E2E-14d · P11b · L17-10/22 · la deuda cambio mientras la pantalla estaba abierta: el servidor rechaza el exceso (422) y el texto sale junto al monto; el cobro en efectivo exige una caja de efectivo", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const le = lease("errors");
  await signIn(page, smartpropUrl, world, A.owner);
  // La pantalla se abre con 10.000.000 de deuda; mientras tanto otra persona cobra 6.000.000.
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: le.id,
    accountName: account("bank").name,
    amount: 10_000_000,
  });
  await apiPay(api, token, {
    contractId: le.id,
    cashAccountId: account("bank").id,
    amount: 6_000_000,
    receivedOn: TODAY,
  });
  const before = await ledgerSnapshot(db, A.id);
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Registrar cobro" }).click();
  await expect(
    page.getByText("El monto supera la deuda más los punitorios. No se admiten pagos adelantados"),
  ).toBeVisible();
  expect(await ledgerSnapshot(db, A.id)).toEqual(before);

  // L17-08 · una fecha futura se frena en la pantalla antes de enviar (y la API tambien la rechazo en P11).
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: le.id,
    accountName: account("bank").name,
    amount: 1_000_000,
    receivedOn: addDays(TODAY, 1),
  });
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  await expect(page.getByText("La fecha del cobro no puede ser futura.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await ledgerSnapshot(db, A.id)).toEqual(before);

  // Efectivo: la lista de cajas pasa a ser solo las de efectivo; con una de efectivo el cobro entra a la 1.1.
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: le.id,
    accountName: account("cash").name,
    amount: 4_000_000,
    method: "Efectivo",
  });
  const options = await page
    .getByLabel("Caja", { exact: true })
    .locator("option")
    .allTextContents();
  expect(options).toContain(account("cash").name);
  expect(options).not.toContain(account("bank").name);
  const { paymentId } = await submitPayment(page);
  const p = await apiPayment(api, token, paymentId);
  expect(p).toMatchObject({ method: "cash", amount: 4_000_000 });
  const row = (await paymentRows(db, le.id)).find((r) => r.id === paymentId)!;
  expect(sumLines(await entriesOf(db, row.transactionId))[sumKey("1.1", "debit")]).toBe(4_000_000);
  expect(
    (await apiCashAccounts(api, token)).find((a) => a.id === account("cash").id)!.balance,
  ).toBe(4_000_000);
  expect((await installmentCollections(db, le.id))[0]!.status).toBe("paid");
});

test("E2E-14d · P12 · L17-03/04 · reintento identico (misma clave y cuerpo): 200 con el mismo cobro y un solo asiento y recibo; otro cuerpo con la misma clave, 409", async ({
  api,
  world,
  db,
}) => {
  const { A } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const li = lease("idem");
  const body: PaymentBody = {
    contractId: li.id,
    cashAccountId: account("bank").id,
    amount: 4_000_000,
    receivedOn: TODAY,
  };
  const key = newKey();
  const first = await postPayment(api, token, body, key);
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const created = envelope(first).data as LeasePaymentDto;
  const after = await ledgerSnapshot(db, A.id);

  const retry = await postPayment(api, token, body, key);
  expect(retry.status, JSON.stringify(retry.body)).toBe(200);
  expect(envelope(retry).data).toMatchObject({
    id: created.id,
    receipt: { id: created.receipt!.id },
  });
  expect(await ledgerSnapshot(db, A.id), "un solo asiento, un solo recibo").toEqual(after);
  expect(await paymentRows(db, li.id)).toHaveLength(1);

  expectFail(
    await postPayment(api, token, { ...body, amount: 4_000_001 }, key),
    409,
    "IDEMPOTENCY_CONFLICT",
  );
  expect(await ledgerSnapshot(db, A.id)).toEqual(after);
  // La misma clave en otro contrato tambien es otro cuerpo.
  expectFail(
    await postPayment(api, token, { ...body, contractId: lease("double").id }, key),
    409,
    "IDEMPOTENCY_CONFLICT",
  );
});

test("E2E-14d · P13 · L17-03 · doble clic en «Registrar cobro»: un solo cobro; un corte de red despues de que el servidor registro y el reenvio con la misma clave: un solo cobro", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  await signIn(page, smartpropUrl, world, A.owner);

  // Doble clic.
  const ld = lease("double");
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: ld.id,
    accountName: account("bank").name,
    amount: 10_000_000,
  });
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Registrar cobro" }).dblclick();
  await expect(page.getByText("Cobro registrado", { exact: true })).toBeVisible();
  expect(await paymentRows(db, ld.id)).toHaveLength(1);
  expect(
    await db.count(`SELECT 1 FROM "Receipt" WHERE "paymentId" = $1`, [
      (await paymentRows(db, ld.id))[0]!.id,
    ]),
  ).toBe(1);

  // Corte de red: el servidor registra el cobro pero la respuesta no llega; la persona vuelve a enviar.
  const lc = lease("cut");
  await fillPaymentForm(page, smartpropUrl, {
    leaseId: lc.id,
    accountName: account("bank").name,
    amount: 10_000_000,
  });
  let cuts = 0;
  await page.route("**/cobranzas/nuevo**", async (route) => {
    const request = route.request();
    if (cuts === 0 && request.method() === "POST" && "next-action" in request.headers()) {
      cuts += 1;
      await route.fetch(); // el servidor procesa y registra el cobro...
      await route.abort("connectionreset"); // ...y la respuesta se pierde.
      return;
    }
    await route.continue();
  });
  await page.getByRole("button", { name: "Revisar y cobrar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Registrar cobro" }).click();
  await expect.poll(() => cuts).toBe(1);
  await expect
    .poll(async () => (await paymentRows(db, lc.id)).length, "el servidor ya registro el cobro")
    .toBe(1);
  // La respuesta se perdio: la pantalla no llego a confirmar nada y la confirmacion sigue abierta para reenviar.
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Registrar cobro" });
  await expect(confirm).toBeVisible();
  await expect(confirm).toBeEnabled();
  await expect(page.getByText("Cobro registrado", { exact: true })).toHaveCount(0);
  const snapshot = await ledgerSnapshot(db, A.id);
  // Reenvio: misma clave, mismo cuerpo -> 200 con el cobro ya registrado.
  await confirm.click();
  await expect(page.getByText("Cobro registrado", { exact: true })).toBeVisible();
  const done = await readSuccess(page);
  expect(await paymentRows(db, lc.id), "sigue habiendo un solo cobro").toHaveLength(1);
  expect(await ledgerSnapshot(db, A.id)).toEqual(snapshot);
  expect((await paymentRows(db, lc.id))[0]!.id).toBe(done.paymentId);
  await page.unroute("**/cobranzas/nuevo**");
  expect(await apiPayment(api, await loginAs(api, world, A.owner), done.paymentId)).toMatchObject({
    amount: 10_000_000,
  });
});

test("E2E-14d · P14 · L17-21 · dos cobros simultaneos sobre el mismo contrato se serializan: el segundo ve los saldos ya actualizados y no cobra de mas", async ({
  api,
  world,
  db,
}) => {
  const { A } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const adminToken = await loginAs(api, world, req(A.admin, "el admin de A"));
  const lr = lease("race");
  const body: PaymentBody = {
    contractId: lr.id,
    cashAccountId: account("bank").id,
    amount: 15_000_000,
    receivedOn: TODAY,
  };
  // Deuda 20.000.000 (dos cuotas de 10.000.000): dos cobros de 15.000.000 no caben juntos.
  const results = await Promise.all([
    postPayment(api, token, body),
    postPayment(api, adminToken, body),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
  expectFail(
    results.find((r) => r.status === 422)!,
    422,
    "PAYMENT_EXCEEDS_DEBT",
  );
  expect(await paymentRows(db, lr.id)).toHaveLength(1);
  expect((await installmentCollections(db, lr.id)).map((i) => i.status)).toEqual([
    "paid",
    "partial",
  ]);
  const debt = ContractDebtDtoSchema.parse(
    envelope(await api.get(debtPath(lr.id), { token })).data,
  );
  expect(debt.capitalPending).toBe(5_000_000);
});

// ---------------------------------------------------------------------------------------------------------------
// P15 · cajas: desactivar, saldo y movimientos
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P15 · G10 · una caja con saldo no se desactiva (409), una sin saldo si y deja de ofrecerse y de aceptar cobros; los movimientos de CO-03 son las entradas del libro", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/caja`);
  await expect(page.getByRole("heading", { level: 1, name: "Caja y bancos" })).toBeVisible();
  // Saldo total por moneda y saldos exactos por caja (CO-03: 50.805.000 + lo cobrado despues).
  const totals = page.getByRole("region", { name: "Saldo total por moneda" });
  await expect(totals).toContainText("USD");
  await expect(rowWith(page, account("usd").name)).toContainText(fmt(80_000, "USD"));
  await expect(rowWith(page, account("co06").name)).toContainText(fmt(RENT_CO03));
  await expect(rowWith(page, account("co03").name)).toContainText(
    fmt(CO03.pay1 * 2 + CO03.pay2 + 300_000),
  );

  // Con saldo: 409 y el texto explica que hacer.
  await page.getByRole("button", { name: `Desactivar ${account("co06").name}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Desactivar caja" }).click();
  await expect(dialog.getByText("No podés desactivar una caja que tiene saldo")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  expect(
    (await apiCashAccounts(api, token)).find((a) => a.id === account("co06").id)!.isActive,
  ).toBe(true);

  // Sin saldo (la caja propia): se desactiva; ya no se ofrece al cobrar y un cobro contra ella se rechaza.
  await page.getByRole("button", { name: `Desactivar ${account("own").name}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Desactivar caja" }).click();
  await expect(rowWith(page, account("own").name)).toContainText("Inactiva");
  const inactive = await postPayment(api, token, {
    contractId: lease("admin").id,
    cashAccountId: account("own").id,
    amount: 1_000_000,
    receivedOn: TODAY,
  });
  expect(inactive.status, JSON.stringify(inactive.body)).toBeGreaterThanOrEqual(400);
  expect(inactive.status).toBeLessThan(500);
  expect(await paymentRows(db, lease("admin").id)).toHaveLength(0);
  await rowWith(page, account("own").name)
    .getByRole("button", { name: `Activar ${account("own").name}` })
    .click();
  await expect(rowWith(page, account("own").name)).toContainText("Activa");

  // El movimiento de caja tiene su filtro por fechas en la URL.
  await page.goto(
    `${smartpropUrl}/panel/gestion/caja/${account("co03").id}?desde=${PAY1_DAY}&hasta=${PAY1_DAY}`,
  );
  await expect(rowWith(page, "Cobro de alquiler").first()).toContainText(dmy(PAY1_DAY));
  await expect(rowWith(page, "Cobro de alquiler").filter({ hasText: dmy(PAY2_DAY) })).toHaveCount(
    0,
  );
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P16 · L22-09/10 · anular una cuota emitida
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P16 · L22-09/10 y O-54 · anular una cuota emitida sin cobros: reversa del asiento A y cuota void; con cobros 409; repetir 409; la deuda del contrato queda vacia", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const lv = lease("void");
  const owner = person("misc");
  const installment = (await installmentCollections(db, lv.id))[0]!;
  const issueTx = (await installmentRows(db, lv.id))[0]!.issueTransactionId!;
  const issueLines = await entriesOf(db, issueTx);
  expect(issueLines).toEqual(expectedIssueEntries(lv.id, owner.id, 10_000_000));

  // Sin motivo: 422. Con motivo: reversa del asiento A.
  expectFail(
    await api.post(`${INSTALLMENTS_PATH}/${installment.id}/void`, { token, data: {} }),
    422,
  );
  const voided = await api.post(`${INSTALLMENTS_PATH}/${installment.id}/void`, {
    token,
    data: { reasonCode: "entered_in_error" },
  });
  expect(voided.status, JSON.stringify(voided.body)).toBe(200);
  expect((await installmentCollections(db, lv.id))[0]!.status).toBe("void");
  const reversal = await db.one<{ id: string; reasonCode: string }>(
    `SELECT "id", "reasonCode" FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`,
    [issueTx],
  );
  expect(reversal.reasonCode).toBe("entered_in_error");
  expect(sortedLines(await entriesOf(db, reversal.id))).toEqual(
    sortedLines(
      issueLines.map((l) => ({ ...l, direction: l.direction === "debit" ? "credit" : "debit" })),
    ),
  );
  expect((await ledgerBalance(db, A.id, { code: "1.4", contractId: lv.id })).net).toBe(0);

  // Repetirla: siempre 409 ALREADY_REVERSED (O-54, a diferencia de la reversa de un cobro).
  expectFail(
    await api.post(`${INSTALLMENTS_PATH}/${installment.id}/void`, {
      token,
      data: { reasonCode: "entered_in_error" },
    }),
    409,
    "ALREADY_REVERSED",
  );
  // Una cuota con cobros imputados: 409 y nada cambia.
  const paid = (await installmentCollections(db, lease("co03").id)).find(
    (i) => i.periodMonth === PM1,
  )!;
  const txBefore = await transactionCount(db, A.id);
  expectFail(
    await api.post(`${INSTALLMENTS_PATH}/${paid.id}/void`, {
      token,
      data: { reasonCode: "entered_in_error" },
    }),
    409,
    "INSTALLMENT_HAS_PAYMENTS",
  );
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  expect(
    (await installmentCollections(db, lease("co03").id)).find((i) => i.id === paid.id)!.status,
  ).toBe("paid");

  // Sin deuda: la API (deuda vacia y 409 al cobrar) y la interfaz.
  const debt = ContractDebtDtoSchema.parse(
    envelope(await api.get(debtPath(lv.id), { token })).data,
  );
  expect(debt.installments).toEqual([]);
  expectFail(
    await postPayment(api, token, {
      contractId: lv.id,
      cashAccountId: account("bank").id,
      amount: 1_000_000,
      receivedOn: TODAY,
    }),
    409,
    "NOTHING_TO_ALLOCATE",
  );
  // La deuda de un contrato en borrador es vacia, no 404 (O-54).
  const draftDebt = await api.get(debtPath(lease("draft").id), { token });
  expect(draftDebt.status, JSON.stringify(draftDebt.body)).toBe(200);
  expect(ContractDebtDtoSchema.parse(envelope(draftDebt).data).installments).toEqual([]);

  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${lv.id}/cuotas/${installment.id}`);
  await expect(page.getByText("Esta cuota está anulada y no suma deuda.")).toBeVisible();
  await page.goto(newPaymentUrl(smartpropUrl, lv.id));
  await expect(page.getByText("No hay nada para cobrar")).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P17 · G11 · cuentas corrientes del inquilino y del propietario
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P17 · G11 · FUN-32 · la cuenta corriente del inquilino y la del propietario muestran el libro con su saldo al centavo (CO-03, CO-05 y CO-06 con su reversa)", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const co03 = lease("co03");
  const label1 = payment("co03a").receipt!.label;
  const label2 = payment("co03b").receipt!.label;
  await signIn(page, smartpropUrl, world, A.owner);

  // Desde la ficha del contrato.
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${co03.id}`);
  await page.getByRole("link", { name: "Ver cuenta corriente" }).click();
  await expect(page).toHaveURL(
    `${smartpropUrl}/panel/gestion/cuenta-corriente/inquilino/${co03.id}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Cuenta corriente del inquilino" }),
  ).toBeVisible();
  // Debe: dos cuotas de 50.000.000 y los dos punitorios; Haber: los dos cobros. Queda la cuota de M0 (50.000.000).
  await expect(page.getByText("Saldo que debe:").locator("..")).toContainText(fmt(RENT_CO03));
  await expect(rowWith(page, `Cuota ${statementPeriod(PM1)}`).first()).toContainText(
    fmt(RENT_CO03),
  );
  await expect(rowWith(page, `Cuota ${statementPeriod(M0)}`).first()).toContainText(fmt(RENT_CO03));
  await expect(rowWith(page, new RegExp(`Cobro ${label1}`))).toContainText(fmt(CO03.pay1));
  await expect(rowWith(page, new RegExp(`Cobro ${label2}`))).toContainText(fmt(CO03.pay2));
  await expect(rowWith(page, new RegExp(`Punitorios del cobro ${label1}`))).toContainText(
    fmt(CO03.lateFee1),
  );
  await expect(rowWith(page, new RegExp(`Punitorios del cobro ${label2}`))).toContainText(
    fmt(CO03.lateFee2),
  );
  // Con filtro por fechas (en la URL): solo el segundo cobro.
  await page.goto(
    `${smartpropUrl}/panel/gestion/cuenta-corriente/inquilino/${co03.id}?desde=${PAY2_DAY}&hasta=${PAY2_DAY}`,
  );
  await expect(rowWith(page, new RegExp(`Cobro ${label2}`))).toBeVisible();
  await expect(rowWith(page, new RegExp(`Cobro ${label1}`))).toHaveCount(0);

  // Propietario: lo que se le debe (CO-03: 47.000.000) y las rentas devengadas sin cobrar.
  await page.goto(`${smartpropUrl}/panel/gestion/personas/${person("garcia").id}`);
  await page.getByRole("link", { name: "Cuenta corriente como propietario" }).click();
  await expect(page).toHaveURL(
    `${smartpropUrl}/panel/gestion/cuenta-corriente/propietario/${person("garcia").id}`,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Cuenta corriente del propietario" }),
  ).toBeVisible();
  await expect(page.getByText("Saldo a favor del propietario:").locator("..")).toContainText(
    fmt(47_000_000),
  );
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: new RegExp(`Cobro ${label1}`) })
      .first(),
  ).toBeVisible();
  // CO-03c · con los punitorios al propietario la fila lo aclara (una sola partida por cobro, O-44).
  await page.goto(
    `${smartpropUrl}/panel/gestion/cuenta-corriente/propietario/${person("garciaOwner").id}`,
  );
  await expect(
    page.getByRole("row").filter({ hasText: "con punitorios, neto de honorarios" }).first(),
  ).toContainText(fmt(18_830_000));
  // CO-05 · el propietario del contrato en dolares, con la moneda en la URL.
  await page.goto(
    `${smartpropUrl}/panel/gestion/cuenta-corriente/propietario/${person("usd").id}?moneda=USD`,
  );
  await expect(page.getByText("Saldo a favor del propietario:").locator("..")).toContainText(
    fmt(74_400, "USD"),
  );
  // CO-06 · el cobro erroneo, su reversa y el cobro correcto; el contrato queda sin saldo.
  await page.goto(`${smartpropUrl}/panel/gestion/cuenta-corriente/inquilino/${lease("co06").id}`);
  await expect(
    rowWith(page, new RegExp(`Reversa del cobro ${payment("co06wrong").receipt!.label}`)),
  ).toBeVisible();
  await expect(page.getByText("Saldo que debe:").locator("..")).toContainText(fmt(0));
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(A.id).not.toBe(B.id);
});

// ---------------------------------------------------------------------------------------------------------------
// P18 · L21-02/03 · alerta de mora
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P18 · L21-02/03 · O-55 · la mora abre una alerta `overdue` por cuota (tambien en un contrato rescindido), una sola vez por dia, y se resuelve al cobrarla", async ({
  page,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  // El job actua desde las 07:00 locales (Cordoba es UTC-3 todo el año): se lleva el reloj de la prueba a las 07:10 de hoy si hace falta.
  const sevenTen = new Date(`${TODAY}T10:10:00Z`);
  if (worker.clock.now() < sevenTen) worker.clock.advanceTo(sevenTen);
  expect(localHourIn(TZ_CORDOBA, worker.clock.now())).toBeGreaterThanOrEqual(7);
  // El marcador del dia del job (`alertsLastRunOn`) vive en la base y es de A: E2E-14c (cuotas) corre antes, mueve su reloj al mes
  // siguiente y deja el marcador en una fecha FUTURA, con lo que el job de hoy daria `skippedNotDue`. Esta prueba parte de «el job
  // todavia no corrio hoy» fijandolo ella misma, en vez de suponer que ningun proyecto anterior lo toco.
  await db.exec(`UPDATE "ManagementSettings" SET "alertsLastRunOn" = NULL WHERE "tenantId" = $1`, [
    A.id,
  ]);

  const overdueAlerts = async (key: string) =>
    (await alertRows(db, A.id)).filter(
      (a) => a.type === "overdue" && a.contractId === lease(key).id,
    );
  const dueOf = (period: string): string => dayOf(period, DUE_DAY);
  const expectAlerts = async (
    key: string,
    periods: string[],
    expectedStatus: "open" | "resolved",
  ): Promise<void> => {
    const installments = await installmentCollections(db, lease(key).id);
    const overdue = periods.filter((period) => dueOf(period) < TODAY);
    const alerts = await overdueAlerts(key);
    expect(alerts, `alertas de mora de ${key}`).toHaveLength(overdue.length);
    for (const period of overdue) {
      const days = daysBetween(dueOf(period), TODAY);
      const alert = alerts.find(
        (a) => a.installmentId === installments.find((i) => i.periodMonth === period)!.id,
      );
      expect(alert, `alerta del periodo ${period}`).toMatchObject({
        status: expectedStatus,
        severity: days <= 30 ? "warning" : "critical",
      });
      // Solo numeros y codigos: ni nombres ni direcciones (L21-15).
      expect(alert!.data).toMatchObject({ amount: 10_000_000, currency: "ARS" });
    }
  };

  const first = await worker.runManagementAlerts({ tenantIds: [A.id] });
  expect(first.processed, JSON.stringify(first)).toBe(1);
  const overduePeriods = [month(-2), month(-1), M0];
  await expectAlerts("overdue", overduePeriods, "open");
  await expectAlerts("ended", [month(-2)], "open"); // O-55: un contrato rescindido sigue en mora

  // La bandeja del panel las lista con el enlace al contrato.
  await signIn(page, smartpropUrl, world, A.owner);
  // (La bandeja pagina de a 20: se recorre entera y cada contrato aparece una vez por cada alerta abierta suya.)
  for (const key of ["overdue", "ended"]) {
    const openOfLease = (await alertRows(db, A.id)).filter(
      (a) => a.status === "open" && a.contractId === lease(key).id,
    ).length;
    expect(openOfLease, `alertas abiertas de ${key}`).toBeGreaterThan(0);
    expect(
      await contractAlertLinks(page, db, smartpropUrl, A.id, lease(key).number),
      `enlaces de ${key} en la bandeja`,
    ).toBe(openOfLease);
  }
  // L21-01/L21-10 · el mismo dia local no corre otra vez ni duplica alertas.
  const count = (await alertRows(db, A.id)).length;
  const again = await worker.runManagementAlerts({ tenantIds: [A.id] });
  expect(again).toMatchObject({ processed: 0, skippedNotDue: 1 });
  expect((await alertRows(db, A.id)).length).toBe(count);

  // Se cobra todo lo que debian por la interfaz (L17-25: el contrato rescindido tambien se cobra).
  const paid = await uiPay(page, smartpropUrl, {
    leaseId: lease("overdue").id,
    accountName: account("bank").name,
    amount: "all",
  });
  expect(
    (await installmentCollections(db, lease("overdue").id)).every((i) => i.status === "paid"),
  ).toBe(true);
  const endedPaid = await uiPay(page, smartpropUrl, {
    leaseId: lease("ended").id,
    accountName: account("bank").name,
    amount: "all",
  });
  expect(
    (
      await db.one<{ status: string }>(`SELECT "status" FROM "LeaseContract" WHERE "id" = $1`, [
        lease("ended").id,
      ])
    ).status,
  ).not.toBe("active");
  expect(paid.paymentId).not.toBe(endedPaid.paymentId);

  // Al dia siguiente (07:10 locales) el job las resuelve (L21-03).
  worker.clock.advanceTo(new Date(`${addDays(TODAY, 1)}T10:10:00Z`));
  const next = await worker.runManagementAlerts({ tenantIds: [A.id] });
  expect(next.processed, JSON.stringify(next)).toBe(1);
  expect(next.resolved).toBeGreaterThanOrEqual(
    overduePeriods.filter((p) => dueOf(p) < TODAY).length + 1,
  );
  // Las de esos contratos quedaron `resolved` (se miran con los dias de atraso del dia en que se calcularon).
  for (const key of ["overdue", "ended"]) {
    const alerts = await overdueAlerts(key);
    expect(alerts.length).toBeGreaterThan(0);
    expect(
      alerts.every((a) => a.status === "resolved"),
      `alertas de ${key}`,
    ).toBe(true);
  }
  for (const key of ["overdue", "ended"]) {
    expect(
      await contractAlertLinks(page, db, smartpropUrl, A.id, lease(key).number),
      `enlaces de ${key} tras resolverse`,
    ).toBe(0);
  }
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P19 y P20 · matriz de roles
// ---------------------------------------------------------------------------------------------------------------

const NIL_UUID = "00000000-0000-4000-8000-000000000000";

test("E2E-14d · P19 · L17-01 · roles · el agente SIN `agentsCanCollect` no cobra ni ve cobros, cajas, deuda ni cuentas corrientes: el mismo 403 para un id propio, ajeno o inexistente", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const agent = await loginAs(api, world, req(A.agent, "el agente de A"));
  const tokenC = await loginAs(api, world, C.owner);
  // Un cobro de C para probar el id ajeno.
  S.payments.c = await apiPay(api, tokenC, {
    contractId: lease("c").id,
    cashAccountId: account("c").id,
    amount: 1_000_000,
    receivedOn: TODAY,
  });
  const own = payment("co03a");
  const before = await ledgerSnapshot(db, A.id);
  const co03 = lease("co03");

  const forbidden = async (label: string, result: Promise<ApiResult>) => {
    const res = await result;
    expect(res.status, `${label}: ${JSON.stringify(res.body)}`).toBe(403);
    expect(envelope(res).code, label).toBe("FORBIDDEN");
  };
  await forbidden(
    "POST /payments",
    postPayment(api, agent, {
      contractId: lease("agent").id,
      cashAccountId: account("bank").id,
      amount: 1_000_000,
      receivedOn: TODAY,
    }),
  );
  await forbidden("GET /payments", api.get(PAYMENTS_PATH, { token: agent }));
  for (const id of [own.id, payment("c").id, NIL_UUID]) {
    await forbidden(`GET /payments/${id}`, api.get(`${PAYMENTS_PATH}/${id}`, { token: agent }));
  }
  await forbidden("GET /cash-accounts", api.get(CASH_ACCOUNTS_PATH, { token: agent }));
  await forbidden("GET debt", api.get(debtPath(co03.id), { token: agent }));
  await forbidden(
    "statement lessee",
    api.get(`${STATEMENTS_PATH}/lessee/${co03.id}`, { token: agent }),
  );
  await forbidden(
    "statement owner",
    api.get(`${STATEMENTS_PATH}/owner/${person("garcia").id}?currency=ARS`, { token: agent }),
  );
  await forbidden(
    "reverse",
    api.post(`${PAYMENTS_PATH}/${own.id}/reverse`, {
      token: agent,
      data: { reasonCode: "duplicate" },
    }),
  );
  expect(await ledgerSnapshot(db, A.id)).toEqual(before);

  // L22-01 · el agente tampoco revierte ni anula cuotas, aunque el dueño le habilite el cobro (mas abajo).
  // El detalle de una cuota con cobros: el agente sin la opcion ve el estado pero no las imputaciones (O-54).
  const paidInstallment = (await installmentCollections(db, co03.id)).find(
    (i) => i.periodMonth === PM1,
  )!;
  const asAgent = await api.get(`${INSTALLMENTS_PATH}/${paidInstallment.id}`, { token: agent });
  expect(asAgent.status, JSON.stringify(asAgent.body)).toBe(200);
  expect(envelope(asAgent).data).toMatchObject({ status: "paid", allocations: [] });
  const asOwner = await api.get(`${INSTALLMENTS_PATH}/${paidInstallment.id}`, { token });
  expect(
    (envelope(asOwner).data as { allocations: unknown[] }).allocations.length,
  ).toBeGreaterThanOrEqual(2);

  // Interfaz: la pantalla explica que el dueño no habilito el cobro a los agentes.
  await signIn(page, smartpropUrl, world, req(A.agent, "el agente de A"));
  const blocked = "Tu inmobiliaria no habilitó a los agentes para cobrar";
  for (const path of [
    "/panel/gestion/cobranzas",
    "/panel/gestion/cobranzas/nuevo",
    `/panel/gestion/contratos/${co03.id}/cobros`,
  ]) {
    await page.goto(`${smartpropUrl}${path}`);
    await expect(page.getByText(blocked), path).toBeVisible();
  }
  await page.goto(newPaymentUrl(smartpropUrl, lease("agent").id));
  await expect(page.getByText(blocked)).toBeVisible();
  await expect(page.getByRole("button", { name: "Revisar y cobrar" })).toHaveCount(0);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

test("E2E-14d · P20 · L17-02 · L22-01 · O-46/O-47/O-53 · roles · con `agentsCanCollect` el agente cobra y elige caja pero no ve honorarios ni cuentas corrientes ni revierte; el admin cobra, revierte y ve las cuentas; solo el dueño cambia la opcion", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}, testInfo) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const agent = await loginAs(api, world, req(A.agent, "el agente de A"));
  const admin = await loginAs(api, world, req(A.admin, "el admin de A"));
  const co03 = lease("co03");

  // Solo el dueño cambia la opcion (el admin recibe 403); el dueño la activa.
  expectFail(await api.put(SETTINGS_PATH, { token: admin, data: { agentsCanCollect: true } }), 403);
  const enabled = await api.put(SETTINGS_PATH, { token, data: { agentsCanCollect: true } });
  expect(enabled.status, JSON.stringify(enabled.body)).toBe(200);

  // --- Agente · API.
  const accounts = await api.get(CASH_ACCOUNTS_PATH, { token: agent });
  expect(accounts.status, JSON.stringify(accounts.body)).toBe(200);
  const visible = envelope(accounts).data as CashAccountApiView[];
  expect(visible.map((a) => a.id)).toContain(account("bank").id);
  expect(
    visible.every((a) => a.isActive),
    "solo cajas activas (O-47)",
  ).toBe(true);
  if (visible.some((a) => "balance" in a)) {
    testInfo.annotations.push({
      type: "observacion",
      description:
        "GET /cash-accounts del agente con agentsCanCollect devuelve el saldo de cada caja (O-47 no dice si se ocultan).",
    });
  }
  for (const [label, result] of [
    [
      "POST /cash-accounts",
      await api.post(CASH_ACCOUNTS_PATH, {
        token: agent,
        data: { name: `X ${U}`, kind: "cash", custody: "third_party", currency: "ARS" },
      }),
    ],
    [
      "PUT /cash-accounts",
      await api.put(`${CASH_ACCOUNTS_PATH}/${account("bank").id}`, {
        token: agent,
        data: { name: `X ${U}` },
      }),
    ],
    [
      "GET movements",
      await api.get(`${CASH_ACCOUNTS_PATH}/${account("bank").id}/movements`, { token: agent }),
    ],
    [
      "GET statement lessee",
      await api.get(`${STATEMENTS_PATH}/lessee/${co03.id}`, { token: agent }),
    ],
    [
      "GET statement owner",
      await api.get(`${STATEMENTS_PATH}/owner/${person("garcia").id}?currency=ARS`, {
        token: agent,
      }),
    ],
    ["GET trial balance", await api.get(TRIAL_BALANCE, { token: agent })],
    [
      "POST reverse (L22-01)",
      await api.post(`${PAYMENTS_PATH}/${payment("co03a").id}/reverse`, {
        token: agent,
        data: { reasonCode: "duplicate" },
      }),
    ],
    [
      "POST void installment (L22-01)",
      await api.post(`${INSTALLMENTS_PATH}/${NIL_UUID}/void`, {
        token: agent,
        data: { reasonCode: "duplicate" },
      }),
    ],
  ] as const) {
    expect(result.status, `${label}: ${JSON.stringify(result.body)}`).toBe(403);
  }
  const debt = await api.get(debtPath(lease("agent").id), { token: agent });
  expect(debt.status, JSON.stringify(debt.body)).toBe(200);

  // --- Agente · interfaz: cobra por la pantalla.
  await signIn(page, smartpropUrl, world, req(A.agent, "el agente de A"));
  const done = await uiPay(page, smartpropUrl, {
    leaseId: lease("agent").id,
    accountName: account("bank").name,
    amount: 10_000_000,
  });
  const asAgent = await api.get(`${PAYMENTS_PATH}/${done.paymentId}`, { token: agent });
  expect(asAgent.status, JSON.stringify(asAgent.body)).toBe(200);
  const agentView = envelope(asAgent).data as LeasePaymentDto;
  expect(agentView.ownerShares, "el agente no ve los honorarios (O-46)").toEqual([]);
  expect(agentView).toMatchObject({ amount: 10_000_000, status: "posted" });
  const asOwner = await apiPayment(api, token, done.paymentId);
  expect(asOwner.ownerShares[0]).toMatchObject({ feeAmount: 600_000, netAmount: 9_400_000 });
  const list = await api.get(`${PAYMENTS_PATH}?contractId=${lease("agent").id}`, { token: agent });
  expect(LeasePaymentListDtoSchema.parse(envelope(list).data).total).toBe(1);
  await page.goto(paymentPageUrl(smartpropUrl, done.paymentId));
  await expect(page.getByRole("heading", { level: 2, name: "Resumen" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Reparto a propietarios" })).toHaveCount(
    0,
  );
  await expect(page.getByText("Honorarios")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Revertir cobro" })).toHaveCount(0);
  // O-53 · la cuenta corriente no es del agente: la interfaz explica y la API ya dijo 403.
  for (const path of [
    `/panel/gestion/cuenta-corriente/inquilino/${co03.id}`,
    `/panel/gestion/cuenta-corriente/propietario/${person("garcia").id}`,
  ]) {
    await page.goto(`${smartpropUrl}${path}`);
    await expect(page.getByText("No tenés permiso para ver esta pantalla"), path).toBeVisible();
  }
  await page.goto(`${smartpropUrl}/panel/gestion/caja/${account("bank").id}`);
  await expect(page.getByText("No tenés permiso para ver esta pantalla")).toBeVisible();
  // Observacion (sin defecto): la ficha del contrato le ofrece «Ver cuenta corriente» al agente, que lleva a «No tenés permiso».
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${co03.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if ((await page.getByRole("link", { name: "Ver cuenta corriente" }).count()) > 0) {
    testInfo.annotations.push({
      type: "observacion",
      description:
        "La ficha del contrato muestra «Ver cuenta corriente» al agente y el enlace lleva a «No tenés permiso» (O-53).",
    });
  }

  // --- Admin: cobra, ve el reparto, revierte con motivo y ve las cuentas corrientes.
  const adminPaid = await apiPay(api, admin, {
    contractId: lease("admin").id,
    cashAccountId: account("bank").id,
    amount: 10_000_000,
    receivedOn: TODAY,
  });
  expect(adminPaid.ownerShares.length).toBeGreaterThan(0);
  const statement = await api.get(`${STATEMENTS_PATH}/lessee/${lease("admin").id}`, {
    token: admin,
  });
  expect(statement.status, JSON.stringify(statement.body)).toBe(200);
  const reversed = await api.post(`${PAYMENTS_PATH}/${adminPaid.id}/reverse`, {
    token: admin,
    data: { reasonCode: "wrong_contract", note: "Era de otro contrato" },
  });
  expect(reversed.status, JSON.stringify(reversed.body)).toBe(200);
  expect(envelope(reversed).data).toMatchObject({
    status: "reversed",
    reversalReasonCode: "wrong_contract",
    reversalNote: "Era de otro contrato",
  });
  await page.context().clearCookies(); // cierra la sesion del agente
  await signIn(page, smartpropUrl, world, req(A.admin, "el admin de A"));
  await page.goto(`${smartpropUrl}/panel/gestion/cuenta-corriente/inquilino/${co03.id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Cuenta corriente del inquilino" }),
  ).toBeVisible();
  await page.goto(`${smartpropUrl}/panel/gestion/caja`);
  await expect(page.getByRole("button", { name: "Nueva caja" })).toBeVisible();

  // El dueño apaga la opcion: el agente vuelve a recibir 403.
  const disabled = await api.put(SETTINGS_PATH, { token, data: { agentsCanCollect: false } });
  expect(disabled.status).toBe(200);
  expectFail(await api.get(PAYMENTS_PATH, { token: agent }), 403, "FORBIDDEN");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

interface CashAccountApiView {
  id: string;
  isActive: boolean;
  balance?: number;
}

// ---------------------------------------------------------------------------------------------------------------
// P21 · otra inmobiliaria: 404, nunca 403
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P21 · L17-26 · L22-02 · SEC-01 · otra inmobiliaria: cobros, recibos, deuda, cajas, cuentas corrientes y anulaciones de la otra responden 404, por la API y por la interfaz", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const tokenA = await loginAs(api, world, A.owner);
  const tokenC = await loginAs(api, world, C.owner);
  const cPayment = payment("c");
  const aPayment = payment("co03a");
  const aInstallment = (await installmentCollections(db, lease("co03").id))[0]!;
  const cInstallment = (await installmentCollections(db, lease("c").id))[0]!;
  const before = await ledgerSnapshot(db, A.id);
  const beforeC = await ledgerSnapshot(db, C.id);
  const reversal = { reasonCode: "duplicate" };

  const calls: Array<[string, () => Promise<ApiResult>]> = [
    // C mira lo de A.
    ["C GET payment", () => api.get(`${PAYMENTS_PATH}/${aPayment.id}`, { token: tokenC })],
    ["C GET receipt", () => api.get(`${PAYMENTS_PATH}/${aPayment.id}/receipt`, { token: tokenC })],
    [
      "C GET receipt pdf",
      () => api.get(`${RECEIPTS_PATH}/${aPayment.receipt!.id}/pdf`, { token: tokenC }),
    ],
    [
      "C POST reverse",
      () => api.post(`${PAYMENTS_PATH}/${aPayment.id}/reverse`, { token: tokenC, data: reversal }),
    ],
    ["C GET debt", () => api.get(debtPath(lease("co03").id), { token: tokenC })],
    [
      "C statement lessee",
      () => api.get(`${STATEMENTS_PATH}/lessee/${lease("co03").id}`, { token: tokenC }),
    ],
    [
      "C GET movements",
      () => api.get(`${CASH_ACCOUNTS_PATH}/${account("bank").id}/movements`, { token: tokenC }),
    ],
    [
      "C PUT cash account",
      () =>
        api.put(`${CASH_ACCOUNTS_PATH}/${account("bank").id}`, {
          token: tokenC,
          data: { name: `Robada ${U}` },
        }),
    ],
    [
      "C void installment",
      () =>
        api.post(`${INSTALLMENTS_PATH}/${aInstallment.id}/void`, { token: tokenC, data: reversal }),
    ],
    // A mira lo de C.
    ["A GET payment", () => api.get(`${PAYMENTS_PATH}/${cPayment.id}`, { token: tokenA })],
    ["A GET receipt", () => api.get(`${PAYMENTS_PATH}/${cPayment.id}/receipt`, { token: tokenA })],
    [
      "A GET receipt pdf",
      () => api.get(`${RECEIPTS_PATH}/${cPayment.receipt!.id}/pdf`, { token: tokenA }),
    ],
    [
      "A POST reverse",
      () => api.post(`${PAYMENTS_PATH}/${cPayment.id}/reverse`, { token: tokenA, data: reversal }),
    ],
    ["A GET debt", () => api.get(debtPath(lease("c").id), { token: tokenA })],
    [
      "A statement lessee",
      () => api.get(`${STATEMENTS_PATH}/lessee/${lease("c").id}`, { token: tokenA }),
    ],
    [
      "A GET movements",
      () => api.get(`${CASH_ACCOUNTS_PATH}/${account("c").id}/movements`, { token: tokenA }),
    ],
    [
      "A PUT cash account",
      () =>
        api.put(`${CASH_ACCOUNTS_PATH}/${account("c").id}`, {
          token: tokenA,
          data: { name: `Robada ${U}` },
        }),
    ],
    [
      "A void installment",
      () =>
        api.post(`${INSTALLMENTS_PATH}/${cInstallment.id}/void`, { token: tokenA, data: reversal }),
    ],
  ];
  for (const [label, call] of calls) {
    const result = await call();
    expect(result.status, `${label}: ${JSON.stringify(result.body)}`).toBe(404);
  }
  // Un contrato ajeno en el filtro de la lista: ninguna fila de la otra inmobiliaria.
  const filtered = await api.get(`${PAYMENTS_PATH}?contractId=${lease("co03").id}`, {
    token: tokenC,
  });
  if (filtered.status === 200) {
    expect(LeasePaymentListDtoSchema.parse(envelope(filtered).data).total).toBe(0);
  } else {
    expect(filtered.status).toBe(404);
  }
  expect(await ledgerSnapshot(db, A.id)).toEqual(before);
  expect(await ledgerSnapshot(db, C.id)).toEqual(beforeC);
  expect((await apiCashAccounts(api, tokenA)).some((a) => a.id === account("c").id)).toBe(false);

  // Interfaz de A con ids de C: la pantalla dice que no existe o no es de la inmobiliaria.
  await signIn(page, smartpropUrl, world, A.owner);
  for (const path of [
    `/panel/gestion/cobranzas/${cPayment.id}`,
    `/panel/gestion/caja/${account("c").id}`,
    `/panel/gestion/cuenta-corriente/inquilino/${lease("c").id}`,
    `/panel/gestion/contratos/${lease("c").id}/cobros`,
  ]) {
    await page.goto(`${smartpropUrl}${path}`);
    await expect(
      page.getByRole("heading", { level: 1, name: /^No encontramos/ }),
      path,
    ).toBeVisible();
  }
  await page.goto(newPaymentUrl(smartpropUrl, lease("c").id));
  await expect(page.getByRole("heading", { level: 1, name: /^No encontramos/ })).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P22 · movil 375 px y axe de las pantallas nuevas
// ---------------------------------------------------------------------------------------------------------------

interface MobileScreen {
  name: string;
  path: () => string;
  ready: (p: Page) => Locator;
  /** Pantalla con el boton del PDF del recibo (BUG-GM411-1, corregido). */
  receiptButton?: boolean;
}

const MOBILE_SCREENS: readonly MobileScreen[] = [
  {
    name: "cobranzas",
    path: () => "/panel/gestion/cobranzas",
    ready: (p) => p.getByRole("table", { name: "Cobranzas" }),
  },
  {
    name: "elegir contrato para cobrar",
    path: () => "/panel/gestion/cobranzas/nuevo",
    ready: (p) => p.getByRole("navigation", { name: "Elegí el contrato" }),
  },
  {
    name: "registrar cobro",
    path: () => `/panel/gestion/cobranzas/nuevo?contrato=${lease("cash").id}`,
    ready: (p) => p.getByRole("button", { name: "Revisar y cobrar" }),
  },
  {
    name: "detalle del cobro",
    path: () => `/panel/gestion/cobranzas/${payment("co03a").id}`,
    ready: (p) => p.getByRole("table", { name: "Reparto a propietarios" }),
    receiptButton: true,
  },
  {
    name: "detalle de un cobro revertido",
    path: () => `/panel/gestion/cobranzas/${payment("co06wrong").id}`,
    ready: (p) => p.getByRole("table", { name: "Imputación" }),
    receiptButton: true,
  },
  {
    name: "cobros del contrato",
    path: () => `/panel/gestion/contratos/${lease("co03").id}/cobros`,
    ready: (p) => p.getByRole("table", { name: "Cobranzas" }),
  },
  {
    name: "caja y bancos",
    path: () => "/panel/gestion/caja",
    ready: (p) => p.getByRole("region", { name: "Saldo total por moneda" }),
  },
  {
    name: "movimientos de una caja",
    path: () => `/panel/gestion/caja/${account("co03").id}`,
    ready: (p) => p.getByRole("table", { name: `Movimientos de ${account("co03").name}` }),
  },
  {
    name: "cuenta corriente del inquilino",
    path: () => `/panel/gestion/cuenta-corriente/inquilino/${lease("co03").id}`,
    ready: (p) => p.getByRole("heading", { level: 1, name: "Cuenta corriente del inquilino" }),
  },
  {
    name: "cuenta corriente del propietario",
    path: () => `/panel/gestion/cuenta-corriente/propietario/${person("garcia").id}`,
    ready: (p) => p.getByRole("heading", { level: 1, name: "Cuenta corriente del propietario" }),
  },
];

test("E2E-14d · P22 · movil 375 px · cobranzas, registrar cobro, detalle del cobro, cobros del contrato, caja, movimientos y cuentas corrientes: sin desborde horizontal", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, A.owner);
  for (const screen of MOBILE_SCREENS) {
    await page.goto(`${smartpropUrl}${screen.path()}`);
    await expect(screen.ready(page), screen.name).toBeVisible();
    expect(await hasHorizontalOverflow(page), `${screen.name}: sin desborde horizontal`).toBe(
      false,
    );
  }
  expect(A.id).not.toBe(B.id);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

for (const screen of MOBILE_SCREENS) {
  test(`E2E-14d · P22 · axe en movil 375 px · ${screen.name}: sin violaciones graves`, async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await page.goto(`${smartpropUrl}${screen.path()}`);
    await expect(screen.ready(page), screen.name).toBeVisible();
    await settle(page);
    expect(await seriousViolations(page), `${screen.name}: axe`).toEqual([]);
  });
}

test("E2E-14d · P22 · axe en movil 375 px · cobro registrado (confirmacion con el recibo): sin violaciones graves", async ({
  page,
  world,
  smartpropUrl,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, world.tenants.A.owner);
  // Un cobro parcial (queda deuda): la confirmacion con el recibo se queda en pantalla y se puede medir sin carreras.
  await uiPay(page, smartpropUrl, {
    leaseId: lease("cash").id,
    accountName: account("bank").name,
    amount: 1_000_000,
  });
  await settle(page);
  expect(await hasHorizontalOverflow(page)).toBe(false);
  expect(await seriousViolations(page), "cobro registrado: axe").toEqual([]);
});

test("E2E-14d · P22b · un cobro que cancela toda la deuda deja visible la confirmacion con el numero de recibo y el PDF", async ({
  page,
  world,
  smartpropUrl,
}) => {
  await signIn(page, smartpropUrl, world, world.tenants.A.owner);
  const done = await uiPay(page, smartpropUrl, {
    leaseId: lease("admin").id,
    accountName: account("bank").name,
    amount: "all",
  });
  // El panel refresca los datos del contrato despues de registrar; la confirmacion no puede desaparecer con eso.
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Cobro registrado", { exact: true })).toBeVisible();
  await expect(page.getByText(done.label)).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Ver el recibo ${done.label} en PDF` }),
  ).toBeVisible();
});

// ---------------------------------------------------------------------------------------------------------------
// P23 · cierre
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14d · P23 · cierre · B no cambio en toda la corrida, el libro de A balancea, los recibos no tienen saltos y cada cobro suma sus imputaciones", async ({
  api,
  world,
  db,
  worker,
}) => {
  const { A, B } = world.tenants;
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);

  // El libro entero de A balancea (INV-01) y la balanza de comprobacion de la API tambien responde.
  const totals = await ledgerTotals(db, A.id);
  expect(totals.debit).toBe(totals.credit);
  expect(totals.transactions).toBeGreaterThan(0);
  const trial = await api.get(TRIAL_BALANCE, { token: await loginAs(api, world, A.owner) });
  expect(trial.status, JSON.stringify(trial.body)).toBe(200);

  // Numeracion sin saltos ni repetidos (L17-23): 1..N en el punto de venta; un recibo por cobro; el anulado conserva su numero.
  const receipts = await db.rows<{
    number: number;
    pointOfSale: number;
    voided: boolean;
    status: string;
  }>(
    `SELECT r."number", r."pointOfSale", (r."voidedAt" IS NOT NULL) AS voided, p."status"
       FROM "Receipt" r JOIN "LeasePayment" p ON p."id" = r."paymentId" AND p."tenantId" = r."tenantId"
      WHERE r."tenantId" = $1 ORDER BY r."number"`,
    [A.id],
  );
  expect(receipts.length).toBeGreaterThan(10);
  expect(new Set(receipts.map((r) => r.pointOfSale)).size).toBe(1);
  const first = receipts[0]!.number;
  expect(receipts.map((r) => r.number)).toEqual(receipts.map((_, i) => first + i));
  expect(await db.count(`SELECT 1 FROM "LeasePayment" WHERE "tenantId" = $1`, [A.id])).toBe(
    receipts.length,
  );
  expect(receipts.every((r) => r.voided === (r.status === "reversed"))).toBe(true);
  expect(receipts.filter((r) => r.voided).length).toBeGreaterThanOrEqual(2);

  // INV-11 · cada cobro suma exactamente sus imputaciones, y cada cobro vigente tiene sus partes.
  const mismatched = await db.count(
    `SELECT 1 FROM "LeasePayment" p
      WHERE p."tenantId" = $1
        AND p."amount" <> (SELECT coalesce(sum(a."amount"), 0) FROM "PaymentAllocation" a WHERE a."paymentId" = p."id")`,
    [A.id],
  );
  expect(mismatched).toBe(0);
  // Los asientos de los cobros no tienen cabecera de cobro faltante: cada `lease_payment` apunta a un cobro.
  expect(
    await db.count(
      `SELECT 1 FROM "LedgerTransaction" t
        WHERE t."tenantId" = $1 AND t."kind" = 'lease_payment'
          AND NOT EXISTS (SELECT 1 FROM "LeasePayment" p WHERE p."transactionId" = t."id")`,
      [A.id],
    ),
  ).toBe(0);

  // Se vacia la cola de A (el resumen diario de alertas) para dejarla como la encontro.
  await worker.runOnce({ tenantIds: [A.id] });
});
