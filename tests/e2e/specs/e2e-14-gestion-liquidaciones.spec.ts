import type { Locator, Page } from "@playwright/test";
import {
  CashTransferDtoSchema,
  CoverageDtoSchema,
  ExpenseDtoSchema,
  ExpenseListDtoSchema,
  LEDGER_CSV_EXPORTS_PER_HOUR,
  SettlementDetailDtoSchema,
  SettlementListDtoSchema,
  SettlementPdfLinkDtoSchema,
  OwnerPendingDtoSchema,
  settlementPdfFileName,
  type AdminTenantFeaturesDto,
  type CashTransferDto,
  type CoverageCurrencyDto,
  type ExpenseDto,
  type SettlementDetailDto,
} from "@smartprop/shared";
import { createHash } from "node:crypto";
import { URLS } from "../environment";
import { expect, exclusiveWorker, test } from "../fixtures";
import { createApi, envelope, type Api, type ApiResult } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import type { TestDb } from "../support/db";
import { clearFaults, failResend } from "../support/inquiry";
import { clickAndWaitAction, submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import {
  CASH_ACCOUNTS_PATH,
  PAYMENTS_PATH,
  apiCashAccounts,
  apiCreateCashAccount,
  apiPay,
  collectionsFootprint,
  createLeaseWithOwners,
  fmt,
  inputAmount,
  installmentCollections,
  newKey,
  storedPdfText,
  sumKey,
  sumLines,
  type CashAccountApi,
} from "../helpers/management/collections";
import { enableManagement, restoreOverrides, SETTINGS_PATH } from "../helpers/management";
import {
  TZ_CORDOBA,
  addDays,
  dayOf,
  entriesOf,
  periodLabel,
  shiftMonth,
  type ActiveLease,
} from "../helpers/management/installments-adjustments";
import {
  apiCreatePerson,
  fullFingerprint,
  ledgerBalance,
  ledgerTotals,
  monthStart,
  randomDni,
  today,
  uniq,
} from "../helpers/management/people-leases";

/**
 * E2E-14f · D47 · D48 (O-46 a O-65) · GM5-12 · L18 (L18-01 a L18-27) · L19 (L19-01 a L19-18) · L22 (L22-11 a L22-13) · FUN-22 a FUN-25,
 * FUN-31 · SEC-01, SEC-30, SEC-32, SEC-40: gestion inmobiliaria v1, hito de gastos, liquidaciones a propietarios, caja completa y reportes.
 * (La matriz de trazabilidad lo llama «E2E-14e»; ese nombre ya lo usa la anulacion de cuotas de GM4-11b, por eso este archivo es 14f.)
 *
 * Navegador real (Chromium) + API real con Postgres real y RLS + el worker de la prueba (el MISMO handler `email`, con el reloj de la
 * prueba). Dos inmobiliarias con la gestion: A (el actor) y C (el espectador del 404). B (sin la feature) NO debe cambiar jamas.
 *
 * Los PDF los guarda el almacen FALSO de la API con features (el panel habla con ella): `support/documents-loader` los vuelca a disco y de
 * ahi los leen la prueba y el worker (el handler del email adjunta el PDF leyendolo del volcado). Por eso TODA liquidacion que se emite
 * se emite por esa API (la interfaz o `featuresApi`): una emitida por la API comun guardaria el PDF en su propia memoria.
 * El fake de Resend NO reenvia los adjuntos a Mailpit: el email se lee de Mailpit (destinatario, asunto, cuerpo) y el adjunto del registro
 * de envios del worker de la prueba (`worker.sentEmails`), que guarda los bytes que recibio el proveedor.
 *
 * Fechas: todo es relativo a HOY en la zona de A (Cordoba). Las cuotas del mes pasado (M-1) vencen el dia 10 y los cobros se fechan el dia
 * 8 de M-1 (sin punitorios), salvo donde el caso de oro pide atraso. Los importes se escriben a mano en centavos (CO-03, CO-04 de
 * `docs/gestion-casos-de-oro.md`): NO se calculan con el codigo bajo prueba.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 20_000 });
exclusiveWorker();

const U = uniq();

// ---------------------------------------------------------------------------------------------------------------
// Constantes del escenario (centavos, escritos a mano)
// ---------------------------------------------------------------------------------------------------------------

const MANAGEMENT = "/api/v1/management";
const EXPENSES_PATH = `${MANAGEMENT}/expenses`;
const SETTLEMENTS_PATH = `${MANAGEMENT}/settlements`;
const TRANSFERS_PATH = `${MANAGEMENT}/cash/transfers`;
const COVERAGE_PATH = `${MANAGEMENT}/cash/coverage`;
const REPORTS_PATH = `${MANAGEMENT}/reports`;
const NIL_UUID = "00000000-0000-4000-8000-000000000000";

const TODAY = today(TZ_CORDOBA);
const M0 = monthStart(0, TZ_CORDOBA);
const month = (offset: number): string => shiftMonth(M0, offset);
const PM1 = month(-1);
const DAY8 = dayOf(PM1, 8);
const DAY12 = dayOf(PM1, 12);
const DAY15 = dayOf(PM1, 15);
const CUT20 = dayOf(PM1, 20);
const BP_FEE = 600;

/** CO-04 (`docs/gestion-casos-de-oro.md`): alquiler 50.000.000, propietarios 60/40, honorarios 6 %, gasto del plomero 4.000.000. */
const CO04 = {
  rent: 50_000_000,
  garciaGross: 30_000_000,
  lopezGross: 20_000_000,
  garciaFee: 1_800_000,
  lopezFee: 1_200_000,
  garciaNetShare: 28_200_000,
  lopezNetShare: 18_800_000,
  expense: 4_000_000,
  garciaExpense: 2_400_000,
  lopezExpense: 1_600_000,
  garciaNet: 25_800_000,
  lopezNet: 17_200_000,
  fees: 3_000_000,
} as const;

/** Propietario con resultado negativo: alquiler 20.000.000, honorarios 1.200.000 por cobro, gasto de 30.000.000. */
const NEG = {
  rent: 20_000_000,
  fee: 1_200_000,
  netShare: 18_800_000,
  expense: 30_000_000,
  net1: -11_200_000,
  net2: 7_600_000,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Estado compartido de la corrida (cada prueba usa lo que dejaron las anteriores)
// ---------------------------------------------------------------------------------------------------------------

interface Person {
  id: string;
  name: string;
  email: string | null;
}

interface Shared {
  previousA: AdminTenantFeaturesDto["overrides"] | null;
  previousC: AdminTenantFeaturesDto["overrides"] | null;
  bBefore: string | null;
  bCollections: string | null;
  bGm5: string | null;
  people: Record<string, Person>;
  leases: Record<string, ActiveLease>;
  accounts: Record<string, CashAccountApi>;
  expenses: Record<string, string>;
  settlements: Record<string, string>;
  transfers: Record<string, string>;
  /** Lo que C tiene para el 404 de los demas. */
  c: { expenseId: string; settlementId: string; transferId: string; accountId: string } | null;
}

const S: Shared = {
  previousA: null,
  previousC: null,
  bBefore: null,
  bCollections: null,
  bGm5: null,
  people: {},
  leases: {},
  accounts: {},
  expenses: {},
  settlements: {},
  transfers: {},
  c: null,
};

function req<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Falta ${what}: corre antes la prueba que lo crea`);
  }
  return value;
}

const lease = (key: string): ActiveLease => req(S.leases[key], `el contrato ${key}`);
const account = (key: string): CashAccountApi => req(S.accounts[key], `la caja ${key}`);
const person = (key: string): Person => req(S.people[key], `la persona ${key}`);
const expenseId = (key: string): string => req(S.expenses[key], `el gasto ${key}`);
const settlementId = (key: string): string => req(S.settlements[key], `la liquidacion ${key}`);
const transferId = (key: string): string => req(S.transfers[key], `el traspaso ${key}`);

test.afterAll(async ({ api, world }) => {
  // Pase lo que pase, A y C quedan como estaban: sin `management`.
  await clearFaults();
  const adminToken = await adminLogin(api, world, "gestion");
  setFeatures(world.tenants.A.id, []);
  setFeatures(world.tenants.C.id, []);
  if (S.previousA !== null) {
    await restoreOverrides(api, adminToken, world.tenants.A.id, S.previousA);
  }
  if (S.previousC !== null) {
    await restoreOverrides(api, adminToken, world.tenants.C.id, S.previousC);
  }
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

/**
 * Espera a que terminen las animaciones de entrada (opacidad, desplazamiento): axe no evalua un elemento mientras es casi
 * transparente, y la misma pantalla daba resultados distintos segun el momento en que se la midiera.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
  );
}

/** Espacios normalizados: el texto de un PDF sale con saltos y espacios irregulares. */
const flat = (text: string): string => text.replace(/\s+/g, " ");

/** Texto visible de una fila de una tabla (por su contenido). */
const rowWith = (page: Page, text: string | RegExp): Locator =>
  page.getByRole("row").filter({ hasText: text });

const panelUrl = (base: string, path: string): string => `${base}/panel/gestion${path}`;

/** La API con features: la que usa el panel y la que vuelca a disco los PDF. Para emitir liquidaciones por la API. */
const featuresApi = (playwright: Parameters<typeof createApi>[0]): Api =>
  createApi(playwright, URLS.apiFeatures);

// ---------------------------------------------------------------------------------------------------------------
// Lecturas por la API (validadas contra los schemas de `@smartprop/shared`)
// ---------------------------------------------------------------------------------------------------------------

async function apiExpense(api: Api, token: string, id: string): Promise<ExpenseDto> {
  const result = await api.get(`${EXPENSES_PATH}/${id}`, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return ExpenseDtoSchema.parse(envelope(result).data);
}

async function apiSettlement(api: Api, token: string, id: string): Promise<SettlementDetailDto> {
  const result = await api.get(`${SETTLEMENTS_PATH}/${id}`, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return SettlementDetailDtoSchema.parse(envelope(result).data);
}

async function apiCoverage(api: Api, token: string): Promise<CoverageCurrencyDto> {
  const result = await api.get(COVERAGE_PATH, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const ars = CoverageDtoSchema.parse(envelope(result).data).currencies.find(
    (c) => c.currency === "ARS",
  );
  return req(ars, "la cobertura en ARS");
}

async function balanceOf(api: Api, token: string, key: string): Promise<number> {
  const found = (await apiCashAccounts(api, token)).find((a) => a.id === account(key).id);
  return req(found, `la caja ${key} en la lista`).balance;
}

function postExpense(
  api: Api,
  token: string,
  body: Record<string, unknown>,
  key: string | null = newKey(),
): Promise<ApiResult> {
  return api.post(EXPENSES_PATH, {
    token,
    data: body,
    ...(key !== null ? { headers: { "idempotency-key": key } } : {}),
  });
}

function postTransfer(
  api: Api,
  token: string,
  body: Record<string, unknown>,
  key: string | null = newKey(),
): Promise<ApiResult> {
  return api.post(TRANSFERS_PATH, {
    token,
    data: body,
    ...(key !== null ? { headers: { "idempotency-key": key } } : {}),
  });
}

/** Cantidad de gastos, liquidaciones y traspasos de un tenant: B no puede tener ni uno (no tiene la gestion). */
async function gm5Footprint(db: TestDb, tenantId: string): Promise<string> {
  const counts: Record<string, number> = {};
  for (const table of [
    "Expense",
    "ExpenseOwnerShare",
    "OwnerSettlement",
    "SettlementLine",
    "CashTransfer",
  ]) {
    counts[table] = await db.count(`SELECT 1 FROM "${table}" WHERE "tenantId" = $1`, [tenantId]);
  }
  return JSON.stringify(counts);
}

// ---------------------------------------------------------------------------------------------------------------
// P0 · Preparacion: features, personas, cajas, contratos, cuotas y cobros
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P0 · el superadmin habilita `management` en A y C y se dan de alta personas, cajas, contratos con sus cuotas y cobros", async ({
  api,
  playwright,
  world,
  db,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  S.bBefore = await fullFingerprint(db, B.id);
  S.bCollections = await collectionsFootprint(db, B.id);
  S.bGm5 = await gm5Footprint(db, B.id);
  const adminToken = await adminLogin(api, world, "gestion");
  S.previousA = await enableManagement(api, adminToken, A.id);
  S.previousC = await enableManagement(api, adminToken, C.id);
  // El panel habla con la API que toma las features de un archivo (ver `environment.ts`): la interfaz de A necesita la feature ahi.
  setFeatures(A.id, ["management"]);
  setFeatures(C.id, ["management"]);

  const ownerA = await loginAs(api, world, A.owner);
  const settings = await api.put(SETTINGS_PATH, {
    token: ownerA,
    data: { agentsCanCollect: false },
  });
  expect(settings.status, JSON.stringify(settings.body)).toBe(200);

  const mk = async (
    token: string,
    key: string,
    name: string,
    roles: string[],
    withEmail = true,
  ): Promise<void> => {
    const email = withEmail ? `${key}.${U}@example.com` : null;
    const created = await apiCreatePerson(api, token, {
      kind: "natural",
      name: `${name} ${U}`,
      roles,
      documentType: "dni",
      documentNumber: randomDni(),
      ...(email !== null ? { email } : {}),
    });
    S.people[key] = { id: created.id, name: `${name} ${U}`, email };
  };
  await mk(ownerA, "garcia", "García", ["owner"]);
  await mk(ownerA, "lopez", "López", ["owner"]);
  await mk(ownerA, "lf", "Punitorio", ["owner"]);
  await mk(ownerA, "neg", "Negativo", ["owner"]);
  await mk(ownerA, "multi", "Multiple", ["owner"]);
  await mk(ownerA, "sinmail", "Sin Email", ["owner"], false);
  await mk(ownerA, "nada", "Nada Pendiente", ["owner"]);
  await mk(ownerA, "reint", "Reintegro", ["owner"]);
  await mk(ownerA, "mora", "Mora", ["owner"]);
  await mk(ownerA, "plomero", "Plomero", ["supplier"]);

  // Cajas: banco y efectivo de terceros, banco y efectivo propios.
  for (const [key, name, kind, custody] of [
    ["bank3", "Banco terceros", "bank", "third_party"],
    ["cash3", "Efectivo terceros", "cash", "third_party"],
    ["bankOwn", "Banco operativo", "bank", "own"],
    ["cashOwn", "Caja propia", "cash", "own"],
  ] as const) {
    S.accounts[key] = await apiCreateCashAccount(api, ownerA, {
      name: `${name} ${U}`,
      kind,
      custody,
      currency: "ARS",
    });
  }

  const full = (key: string): Array<{ personId: string; shareBp: number }> => [
    { personId: person(key).id, shareBp: 10_000 },
  ];
  const make = async (
    key: string,
    owners: Array<{ personId: string; shareBp: number }>,
    terms: Record<string, unknown>,
    lesseeName?: string,
  ): Promise<void> => {
    S.leases[key] = await createLeaseWithOwners(api, {
      token: ownerA,
      owners,
      address: `Calle ${key} ${U} 100`,
      lesseeName: lesseeName ?? `Inquilino ${key} ${U}`,
      terms: { endDate: month(22), adminFeeBp: BP_FEE, adminFeeBase: "rent", ...terms },
    });
  };
  // CO-04: dos propietarios 60/40, vence el dia 10, sin punitorios.
  await make(
    "co04",
    [
      { personId: person("garcia").id, shareBp: 6_000 },
      { personId: person("lopez").id, shareBp: 4_000 },
    ],
    { startDate: PM1, dueDay: 10, baseRentAmount: CO04.rent },
  );
  // Punitorios al propietario (CO-03c): vence el dia 5, 10 bp por dia.
  await make("lf", full("lf"), {
    startDate: PM1,
    dueDay: 5,
    baseRentAmount: CO04.rent,
    lateFeeDailyBp: 10,
    lateFeeDestination: "owner",
  });
  // Resultado negativo: dos cuotas (M-1 y M0) de 20.000.000.
  await make("neg", full("neg"), { startDate: PM1, dueDay: 10, baseRentAmount: NEG.rent });
  // Un propietario con dos contratos (dos inmuebles en su liquidacion).
  await make("multiA", full("multi"), { startDate: PM1, dueDay: 10, baseRentAmount: 10_000_000 });
  await make("multiB", full("multi"), { startDate: PM1, dueDay: 10, baseRentAmount: 12_000_000 });
  // Propietario sin email.
  await make("sinmail", full("sinmail"), {
    startDate: PM1,
    dueDay: 10,
    baseRentAmount: 10_000_000,
  });
  // Morosidad: el inquilino tiene un nombre que empieza con `=` (neutralizacion de formulas en el CSV).
  await make(
    "mora",
    full("mora"),
    { startDate: PM1, dueDay: 5, baseRentAmount: 10_000_000, adminFeeBp: 0 },
    `=SUMA(1+1)${U}`,
  );

  // Las cuotas emitidas (catch-up del job real con el reloj de la prueba).
  const run = await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  expect(run.contractErrors + run.tenantErrors, JSON.stringify(run)).toBe(0);
  for (const key of ["co04", "lf", "neg", "multiA", "multiB", "sinmail", "mora"]) {
    const rows = await installmentCollections(db, lease(key).id);
    expect(
      rows.filter((r) => r.status === "issued"),
      `cuotas emitidas de ${key}`,
    ).toHaveLength(2);
  }

  // Los cobros de fondo (por la API; lo que se prueba con navegador son los gastos, las liquidaciones, la caja y los reportes).
  const pay = (key: string, amount: number, receivedOn: string) =>
    apiPay(api, ownerA, {
      contractId: lease(key).id,
      cashAccountId: account("bank3").id,
      amount,
      receivedOn,
    });
  await pay("co04", CO04.rent, DAY8);
  const lf = await pay("lf", 20_000_000, DAY15);
  expect(lf.lateFeeAmount, "10 dias de atraso: 500.000 de punitorios para el propietario").toBe(
    500_000,
  );
  await pay("neg", NEG.rent, DAY8);
  await pay("neg", NEG.rent, TODAY);
  await pay("multiA", 10_000_000, DAY8);
  await pay("multiB", 12_000_000, DAY8);
  await pay("sinmail", 10_000_000, DAY8);

  // C: una caja, un contrato con su cobro, un gasto, un traspaso y una liquidacion (para el 404 de A sobre lo de C).
  const ownerC = await loginAs(api, world, C.owner);
  const ownerPersonC = await apiCreatePerson(api, ownerC, {
    kind: "natural",
    name: `Propietario C ${U}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: randomDni(),
    email: `propc.${U}@example.com`,
  });
  const supplierC = await apiCreatePerson(api, ownerC, {
    kind: "natural",
    name: `Proveedor C ${U}`,
    roles: ["supplier"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  const bankC = await apiCreateCashAccount(api, ownerC, {
    name: `Banco C ${U}`,
    kind: "bank",
    custody: "third_party",
    currency: "ARS",
  });
  const cashC = await apiCreateCashAccount(api, ownerC, {
    name: `Efectivo C ${U}`,
    kind: "cash",
    custody: "third_party",
    currency: "ARS",
  });
  const leaseC = await createLeaseWithOwners(api, {
    token: ownerC,
    owners: [{ personId: ownerPersonC.id, shareBp: 10_000 }],
    address: `Calle C ${U} 200`,
    lesseeName: `Inquilino C ${U}`,
    terms: {
      dueDay: 10,
      endDate: month(22),
      startDate: PM1,
      baseRentAmount: 10_000_000,
      adminFeeBp: BP_FEE,
      adminFeeBase: "rent",
    },
  });
  const runC = await worker.runInstallmentsGenerate({ tenantIds: [C.id] });
  expect(runC.contractErrors + runC.tenantErrors, JSON.stringify(runC)).toBe(0);
  await apiPay(api, ownerC, {
    contractId: leaseC.id,
    cashAccountId: bankC.id,
    amount: 10_000_000,
    receivedOn: DAY8,
  });
  const expenseC = await postExpense(api, ownerC, {
    chargedTo: "owner",
    propertyId: leaseC.propertyId,
    supplierId: supplierC.id,
    category: "repair",
    description: `Arreglo de C ${U}`,
    amount: 500_000,
    currency: "ARS",
    incurredOn: DAY12,
  });
  expect(expenseC.status, JSON.stringify(expenseC.body)).toBe(201);
  const transferC = await postTransfer(api, ownerC, {
    kind: "between_accounts",
    fromCashAccountId: bankC.id,
    toCashAccountId: cashC.id,
    amount: 100_000,
    occurredOn: DAY15,
  });
  expect(transferC.status, JSON.stringify(transferC.body)).toBe(201);
  const settlementC = await api.post(SETTLEMENTS_PATH, {
    token: ownerC,
    data: { ownerPersonId: ownerPersonC.id, currency: "ARS", cutoffDate: TODAY },
  });
  expect(settlementC.status, JSON.stringify(settlementC.body)).toBe(201);
  S.c = {
    expenseId: (envelope(expenseC).data as { id: string }).id,
    settlementId: (envelope(settlementC).data as { id: string }).id,
    transferId: (envelope(transferC).data as { id: string }).id,
    accountId: bankC.id,
  };

  // La API con features acepta los mismos tokens y tiene la gestion de A (el panel y los PDF pasan por ahi).
  const viaFeatures = await featuresApi(playwright).get(`${MANAGEMENT}/cash-accounts`, {
    token: ownerA,
  });
  expect(viaFeatures.status, JSON.stringify(viaFeatures.body)).toBe(200);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});
