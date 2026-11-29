import type { Locator, Page } from "@playwright/test";
import {
  CashTransferDtoSchema,
  ActiveContractsReportDtoSchema,
  DelinquencyReportDtoSchema,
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
import { readFileSync } from "node:fs";
import { URLS } from "../environment";
import { expect, exclusiveWorker, test } from "../fixtures";
import { createApi, envelope, type Api, type ApiResult } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import type { TestDb } from "../support/db";
import { clearFaults, failResend } from "../support/inquiry";
import { fullMailsTo } from "../support/mailpit";
import { submitLogin } from "../support/ui";
import type { SentEmail } from "../support/worker";
import { extractPdfText } from "../../../apps/api/test-utils/pdf-text.js";
import type { World, WorldUser } from "../support/world";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import {
  CASH_ACCOUNTS_PATH,
  apiCashAccounts,
  apiCreateCashAccount,
  apiPay,
  collectionsFootprint,
  createLeaseWithOwners,
  daysBetween,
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
  apiCreateProperty,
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
  c: {
    expenseId: string;
    settlementId: string;
    transferId: string;
    accountId: string;
    propertyId: string;
    supplierId: string;
    ownerPersonId: string;
    leaseId: string;
  } | null;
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
  await mk(ownerA, "lfa", "Punitorio Agencia", ["owner"]);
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
  // Punitorios para la inmobiliaria (CO-03): quedan en la caja de terceros como fondos propios ya reconocidos en 4.4.
  await make("lfa", full("lfa"), {
    startDate: PM1,
    dueDay: 5,
    baseRentAmount: CO04.rent,
    lateFeeDailyBp: 10,
    lateFeeDestination: "agency",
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
  for (const key of ["co04", "lf", "lfa", "neg", "multiA", "multiB", "sinmail", "mora"]) {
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
  const lfa = await pay("lfa", 20_000_000, DAY15);
  expect(lfa.lateFeeAmount, "CO-03: 500.000 de punitorios para la inmobiliaria").toBe(500_000);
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
    propertyId: leaseC.propertyId,
    supplierId: supplierC.id,
    ownerPersonId: ownerPersonC.id,
    leaseId: leaseC.id,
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

// ---------------------------------------------------------------------------------------------------------------
// Ayudas del libro y del formulario de gastos
// ---------------------------------------------------------------------------------------------------------------

/** Asientos de un tipo para una entidad de origen, del mas viejo al mas nuevo. */
async function txsOf(
  db: TestDb,
  tenantId: string,
  kind: string,
  sourceId: string,
): Promise<string[]> {
  const rows = await db.rows<{ id: string }>(
    `SELECT "id" FROM "LedgerTransaction"
      WHERE "tenantId" = $1 AND "kind" = $2 AND "sourceId" = $3 ORDER BY "createdAt", "id"`,
    [tenantId, kind, sourceId],
  );
  return rows.map((row) => row.id);
}

/** Asientos de REVERSA de otro asiento. */
async function reversalsOf(db: TestDb, tenantId: string, original: string): Promise<string[]> {
  const rows = await db.rows<{ id: string }>(
    `SELECT "id" FROM "LedgerTransaction"
      WHERE "tenantId" = $1 AND "kind" = 'reversal' AND "reversesTransactionId" = $2 ORDER BY "createdAt", "id"`,
    [tenantId, original],
  );
  return rows.map((row) => row.id);
}

interface UiExpense {
  chargedTo: "Del propietario" | "Del inquilino (con reintegro)" | "De la inmobiliaria";
  /** Direccion del inmueble (se busca y se elige). */
  address?: string;
  /** Texto de la opcion del contrato (para «del inquilino»). */
  contractOption?: string;
  /** Nombre del proveedor (se busca y se elige). */
  supplier?: string;
  category: "Mantenimiento" | "Reparación" | "Impuestos y tasas" | "Servicios" | "Seguro" | "Otro";
  description: string;
  /** Centavos. */
  amount: number;
  incurredOn: string;
  /** Pagarlo ahora desde esta caja (id) en esa fecha. */
  pay?: { accountId: string; paidOn: string };
}

/** Elige en un campo con busqueda (inmueble, proveedor): escribe y toca la opcion. */
async function chooseFromSearch(page: Page, label: RegExp, text: string): Promise<void> {
  const field = page.getByRole("combobox", { name: label });
  await field.fill(text);
  await page
    .getByRole("option", { name: new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })
    .click();
}

/** Abre «Registrar gasto» y completa el formulario (sin enviarlo). */
async function fillExpenseForm(page: Page, base: string, e: UiExpense): Promise<void> {
  await page.goto(panelUrl(base, "/gastos/nuevo"));
  await expect(page.getByRole("heading", { level: 1, name: "Registrar gasto" })).toBeVisible();
  await whenHydrated(page.getByRole("button", { name: "Revisar y registrar" }));
  await page.getByLabel("¿A cargo de quién es?").selectOption({ label: e.chargedTo });
  if (e.address) await chooseFromSearch(page, /^Inmueble/, e.address);
  if (e.contractOption) {
    await page.getByLabel("Contrato", { exact: true }).selectOption({ label: e.contractOption });
  }
  if (e.supplier) await chooseFromSearch(page, /^Proveedor/, e.supplier);
  await page.getByLabel("Categoría").selectOption({ label: e.category });
  await page.getByLabel("Descripción").fill(e.description);
  await page.getByLabel("Monto", { exact: true }).fill(inputAmount(e.amount));
  await page.getByLabel("Fecha del gasto").fill(e.incurredOn);
  if (e.pay) {
    await page.getByLabel("Pagarlo ahora").check();
    await page.getByLabel("Caja de la que sale").selectOption({ value: e.pay.accountId });
    await page.getByLabel("Fecha del pago").fill(e.pay.paidOn);
  }
}

/** Del formulario ya completo: «Revisar y registrar», confirmar y esperar la pantalla de exito. Devuelve el id del gasto. */
async function submitExpense(page: Page, paid: boolean): Promise<string> {
  await page.getByRole("button", { name: "Revisar y registrar" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "¿Registrar este gasto?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Registrar gasto" }).click();
  await expect(
    page.getByRole("heading", { name: paid ? "Gasto registrado y pagado" : "Gasto registrado" }),
  ).toBeVisible();
  const href = await page.getByRole("link", { name: "Ver el gasto" }).getAttribute("href");
  const id = /\/gastos\/([0-9a-f-]{36})/.exec(href ?? "")?.[1];
  if (!id) throw new Error(`No se encontro el id del gasto en ${String(href)}`);
  return id;
}

async function uiExpense(page: Page, base: string, e: UiExpense): Promise<string> {
  await fillExpenseForm(page, base, e);
  return submitExpense(page, e.pay !== undefined);
}

// ---------------------------------------------------------------------------------------------------------------
// P1 · G9 · gasto a cargo del propietario, con proveedor y pago inmediato (CO-04)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P1 · CO-04 · L19-01/02/09 · gasto a cargo de los propietarios (60/40) con proveedor y pago desde la caja de terceros: partes 2.400.000 y 1.600.000, asientos C y caja al centavo", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const bankBefore = await balanceOf(api, token, "bank3");
  await signIn(page, smartpropUrl, world, A.owner);

  const description = `Plomero CO-04 ${U}`;
  const id = await uiExpense(page, smartpropUrl, {
    chargedTo: "Del propietario",
    address: lease("co04").address,
    supplier: person("plomero").name,
    category: "Reparación",
    description,
    amount: CO04.expense,
    incurredOn: DAY12,
    pay: { accountId: account("bank3").id, paidOn: DAY12 },
  });
  S.expenses.co04 = id;

  // El detalle: pagado desde la caja, con las partes por titular al centavo.
  await page.getByRole("link", { name: "Ver el gasto" }).click();
  await expect(page).toHaveURL(`${panelUrl(smartpropUrl, "/gastos")}/${id}`);
  await expect(page.getByText("Pagado", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(fmt(CO04.expense)).first()).toBeVisible();
  const shares = page.getByRole("table", { name: "Partes por propietario" });
  await expect(rowWith(page, person("garcia").name)).toContainText(fmt(CO04.garciaExpense));
  await expect(rowWith(page, person("lopez").name)).toContainText(fmt(CO04.lopezExpense));
  await expect(shares.getByText("Todavía no").first()).toBeVisible();

  // Por la API: el mismo gasto, validado contra el contrato.
  const dto = await apiExpense(api, token, id);
  expect(dto).toMatchObject({
    chargedTo: "owner",
    amount: CO04.expense,
    status: "paid",
    paidOn: DAY12,
    description,
  });
  expect(dto.paidCashAccount?.id).toBe(account("bank3").id);
  expect(dto.supplier?.id).toBe(person("plomero").id);
  const byOwner = Object.fromEntries(dto.shares.map((s) => [s.owner.id, s.amount]));
  expect(byOwner).toEqual({
    [person("garcia").id]: CO04.garciaExpense,
    [person("lopez").id]: CO04.lopezExpense,
  });
  expect(dto.shares.every((s) => s.settlementId === null)).toBe(true);

  // Asiento C de reconocimiento y de pago (CO-04): Debe 2.1 de cada propietario, Haber 2.4 del proveedor; Debe 2.4, Haber caja de terceros.
  const [register] = await txsOf(db, A.id, "expense_register", id);
  expect(sumLines(await entriesOf(db, req(register, "el asiento de reconocimiento")))).toEqual({
    [sumKey("2.1", "debit", { personId: person("garcia").id })]: CO04.garciaExpense,
    [sumKey("2.1", "debit", { personId: person("lopez").id })]: CO04.lopezExpense,
    [sumKey("2.4", "credit", { personId: person("plomero").id })]: CO04.expense,
  });
  const [paid] = await txsOf(db, A.id, "expense_payment", id);
  expect(sumLines(await entriesOf(db, req(paid, "el asiento de pago")))).toEqual({
    [sumKey("2.4", "debit", { personId: person("plomero").id })]: CO04.expense,
    [sumKey("1.2", "credit")]: CO04.expense,
  });
  expect(await balanceOf(api, token, "bank3")).toBe(bankBefore - CO04.expense);

  // La lista lo muestra.
  await page.goto(panelUrl(smartpropUrl, "/gastos"));
  await expect(page.getByRole("heading", { level: 1, name: "Gastos" })).toBeVisible();
  const row = rowWith(page, description);
  await expect(row).toContainText("Del propietario");
  await expect(row).toContainText(fmt(CO04.expense));
  await expect(row).toContainText("Pagado");

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P2 · G9 · gasto a cargo del inquilino con reintegro en la proxima cuota (L19-03, L15-15)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P2 · L19-03 · L15-15 · gasto a cargo del inquilino: sale de los propietarios y el reintegro aparece como cargo en la proxima cuota, que se emite con el total", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const REIMBURSED = 1_250_000;
  const RENT = 10_000_000;

  // Un contrato que empieza este mes y TODAVIA no tiene su cuota: la proxima cuota es la de este mes.
  S.leases.reint = await createLeaseWithOwners(api, {
    token,
    owners: [{ personId: person("reint").id, shareBp: 10_000 }],
    address: `Calle reint ${U} 100`,
    lesseeName: `Inquilino reint ${U}`,
    terms: {
      dueDay: 10,
      endDate: month(22),
      startDate: M0,
      baseRentAmount: RENT,
      adminFeeBp: BP_FEE,
      adminFeeBase: "rent",
    },
  });
  const reint = lease("reint");
  expect(await installmentCollections(db, reint.id)).toHaveLength(0);

  await signIn(page, smartpropUrl, world, A.owner);
  const description = `Cerradura del inquilino ${U}`;
  const id = await uiExpense(page, smartpropUrl, {
    chargedTo: "Del inquilino (con reintegro)",
    address: reint.address,
    contractOption: `N.º ${String(reint.number)} · Inquilino reint ${U} · ARS`,
    supplier: person("plomero").name,
    category: "Mantenimiento",
    description,
    amount: REIMBURSED,
    incurredOn: DAY12,
  });
  S.expenses.reint = id;

  // El detalle: las partes por titular y el reintegro con su importe y su periodo.
  await page.getByRole("link", { name: "Ver el gasto" }).click();
  await expect(page.getByText("Por pagar", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reintegro al inquilino" })).toBeVisible();
  await expect(
    page.getByText(
      `Se le cobra ${fmt(REIMBURSED)} al inquilino en la cuota de ${periodLabel(M0)}.`,
    ),
  ).toBeVisible();
  await expect(rowWith(page, person("reint").name)).toContainText(fmt(REIMBURSED));

  const dto = await apiExpense(api, token, id);
  expect(dto).toMatchObject({ chargedTo: "lessee", status: "registered", amount: REIMBURSED });
  expect(dto.contract?.id).toBe(reint.id);
  expect(dto.reimbursement).toMatchObject({ periodMonth: M0, amount: REIMBURSED });
  const [register] = await txsOf(db, A.id, "expense_register", id);
  expect(sumLines(await entriesOf(db, req(register, "el asiento de reconocimiento")))).toEqual({
    [sumKey("2.1", "debit", { personId: person("reint").id })]: REIMBURSED,
    [sumKey("2.4", "credit", { personId: person("plomero").id })]: REIMBURSED,
  });

  // La cuota de este mes se emite con el cargo de reintegro: total = alquiler + reintegro.
  const run = await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  expect(run.contractErrors + run.tenantErrors, JSON.stringify(run)).toBe(0);
  const [installment] = await installmentCollections(db, reint.id);
  expect(installment).toMatchObject({
    periodMonth: M0,
    status: "issued",
    total: RENT + REIMBURSED,
  });
  const lines = await db.rows<{ kind: string; amount: string; reimbursesExpenseId: string | null }>(
    `SELECT "kind", "amount"::text AS amount, "reimbursesExpenseId" FROM "InstallmentLine"
      WHERE "installmentId" = $1 ORDER BY "position"`,
    [req(installment, "la cuota").id],
  );
  const charge = lines.find((l) => l.reimbursesExpenseId === id);
  expect(charge, JSON.stringify(lines)).toMatchObject({
    kind: "charge",
    amount: String(REIMBURSED),
  });

  // El inquilino paga la cuota completa (alquiler + reintegro): los fondos de terceros vuelven a cubrir lo que se debe (INV-07). Mientras
  // el gasto estaba sin cobrar al inquilino, el saldo NEGATIVO del propietario no liberaba fondos: la cobertura tenia un faltante.
  await apiPay(api, token, {
    contractId: reint.id,
    cashAccountId: account("bank3").id,
    amount: RENT + REIMBURSED,
    receivedOn: TODAY,
  });
  expect((await apiCoverage(api, token)).covered).toBe(true);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P3 · G9 · gasto de la inmobiliaria con proveedor, pagado desde una caja PROPIA (L19-04, L19-09, L19-11)
// ---------------------------------------------------------------------------------------------------------------

const expenseCount = (db: TestDb, tenantId: string): Promise<number> =>
  db.count(`SELECT 1 FROM "Expense" WHERE "tenantId" = $1`, [tenantId]);

test("E2E-14f · P3 · L19-04 · L19-11 · gasto de la inmobiliaria con proveedor: sin saldo no se paga (pantalla y API) y no queda nada; con fondos, Debe 5.2 / Haber 2.4 y paga desde una caja propia", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const AGENCY = 800_000;
  const FUNDING = 1_500_000;
  await signIn(page, smartpropUrl, world, A.owner);

  const description = `Toner de la oficina ${U}`;
  const form: UiExpense = {
    chargedTo: "De la inmobiliaria",
    supplier: person("plomero").name,
    category: "Otro",
    description,
    amount: AGENCY,
    incurredOn: DAY12,
    pay: { accountId: account("cashOwn").id, paidOn: DAY12 },
  };

  // Pagarlo ahora: solo se ofrecen cajas PROPIAS (custodia correcta), nunca las de terceros.
  await fillExpenseForm(page, smartpropUrl, { ...form, pay: undefined });
  await page.getByLabel("Pagarlo ahora").check();
  const options = await page.getByLabel("Caja de la que sale").locator("option").allTextContents();
  expect(options.some((o) => o.includes(account("cashOwn").name))).toBe(true);
  expect(options.some((o) => o.includes(account("bankOwn").name))).toBe(true);
  expect(options.some((o) => o.includes(account("bank3").name))).toBe(false);
  expect(options.some((o) => o.includes(account("cash3").name))).toBe(false);

  // L19-11 · la caja propia esta en cero: la pantalla avisa y no abre la confirmacion.
  await page.getByLabel("Caja de la que sale").selectOption({ value: account("cashOwn").id });
  await page.getByLabel("Fecha del pago").fill(DAY12);
  await page.getByRole("button", { name: "Revisar y registrar" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Registrar gasto" }).click();
  await expect(
    page.getByText("La caja no tiene saldo suficiente para pagar este gasto"),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // ...y la API tambien lo rechaza (409) sin dejar un gasto a medias ni asientos.
  const expensesBefore = await expenseCount(db, A.id);
  const ledgerBefore = await ledgerTotals(db, A.id);
  const rejected = await postExpense(api, token, {
    chargedTo: "agency",
    supplierId: person("plomero").id,
    category: "other",
    description,
    amount: AGENCY,
    currency: "ARS",
    incurredOn: DAY12,
    payNow: { cashAccountId: account("cashOwn").id, paidOn: DAY12 },
  });
  expectFail(rejected, 409, "INSUFFICIENT_THIRD_PARTY_FUNDS");
  expect(await expenseCount(db, A.id)).toBe(expensesBefore);
  expect((await ledgerTotals(db, A.id)).transactions).toBe(ledgerBefore.transactions);

  // Se fondea la caja propia con un retiro de fondos propios (por la API; el retiro con navegador es de P12) y se paga.
  const funding = await postTransfer(api, token, {
    kind: "own_funds_withdrawal",
    fromCashAccountId: account("bank3").id,
    toCashAccountId: account("cashOwn").id,
    amount: FUNDING,
    feesRecognizedAmount: FUNDING,
    occurredOn: DAY15,
    reference: `FONDEO-${U}`,
  });
  expect(funding.status, JSON.stringify(funding.body)).toBe(201);
  S.transfers.funding = CashTransferDtoSchema.parse(envelope(funding).data).id;
  expect(await balanceOf(api, token, "cashOwn")).toBe(FUNDING);

  const id = await uiExpense(page, smartpropUrl, form);
  S.expenses.agency = id;
  const dto = await apiExpense(api, token, id);
  expect(dto).toMatchObject({ chargedTo: "agency", status: "paid", amount: AGENCY });
  expect(dto.shares).toHaveLength(0);
  expect(dto.property).toBeNull();
  expect(dto.supplier?.id).toBe(person("plomero").id);
  const [register] = await txsOf(db, A.id, "expense_register", id);
  expect(sumLines(await entriesOf(db, req(register, "el asiento de reconocimiento")))).toEqual({
    [sumKey("5.2", "debit")]: AGENCY,
    [sumKey("2.4", "credit", { personId: person("plomero").id })]: AGENCY,
  });
  const [paid] = await txsOf(db, A.id, "expense_payment", id);
  expect(sumLines(await entriesOf(db, req(paid, "el asiento de pago")))).toEqual({
    [sumKey("2.4", "debit", { personId: person("plomero").id })]: AGENCY,
    [sumKey("1.1", "credit")]: AGENCY,
  });
  expect(await balanceOf(api, token, "cashOwn")).toBe(FUNDING - AGENCY);

  await page.goto(`${panelUrl(smartpropUrl, "/gastos")}/${id}`);
  await expect(page.getByText("De la inmobiliaria").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Partes por propietario" })).toHaveCount(0);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P4 · L19-05..08, L19-10, L19-11 · cada error de la API de gastos se rechaza sin crear nada; reintento idempotente
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P4 · L19-05/06/07/10/11 · cada error del alta de gastos (custodia, saldo, moneda, proveedor, otra inmobiliaria, campos) se rechaza sin gasto ni asiento; el reintento con la misma clave no duplica", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const c = req(S.c, "los datos de C");
  // Un inmueble solo de `nada` (sin cobros): sus gastos no entran a las liquidaciones de los demas.
  const nadaProperty = await apiCreateProperty(api, token, `Calle nada ${U} 100`, [
    { personId: person("nada").id, shareBp: 10_000 },
  ]);
  S.leases.nada = {
    id: NIL_UUID,
    number: 0,
    propertyId: nadaProperty,
    lesseeId: NIL_UUID,
    address: `Calle nada ${U} 100`,
  };
  const base = {
    chargedTo: "owner",
    propertyId: lease("co04").propertyId,
    supplierId: person("plomero").id,
    category: "repair",
    description: `Gasto de prueba ${U}`,
    amount: 100_000,
    currency: "ARS",
    incurredOn: DAY12,
  };
  const expensesBefore = await expenseCount(db, A.id);
  const ledgerBefore = (await ledgerTotals(db, A.id)).transactions;
  const pay = (accountId: string) => ({ cashAccountId: accountId, paidOn: DAY12 });

  const cases: Array<[string, Record<string, unknown>, number, string | undefined]> = [
    // L19-10 · custodia incorrecta, en los dos sentidos.
    [
      "agency + caja de terceros",
      { ...base, chargedTo: "agency", payNow: pay(account("bank3").id) },
      422,
      "EXPENSE_CUSTODY_MISMATCH",
    ],
    [
      "propietario + caja propia",
      { ...base, payNow: pay(account("cashOwn").id) },
      422,
      "EXPENSE_CUSTODY_MISMATCH",
    ],
    // L19-11 · caja de terceros sin saldo.
    [
      "propietario + caja sin saldo",
      { ...base, payNow: pay(account("cash3").id) },
      409,
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
    ],
    // L19-07 · la moneda del gasto no es la del contrato.
    [
      "USD sobre un contrato en ARS",
      { ...base, currency: "USD", contractId: lease("co04").id },
      422,
      "CURRENCY_MISMATCH",
    ],
    // L19-05 · el proveedor no tiene el rol `supplier`; el de otra inmobiliaria no existe para A.
    ["proveedor sin el rol", { ...base, supplierId: person("garcia").id }, 422, undefined],
    ["proveedor de otra inmobiliaria", { ...base, supplierId: c.supplierId }, 404, undefined],
    // L19-06 · inmueble y contrato de otra inmobiliaria.
    ["inmueble de otra inmobiliaria", { ...base, propertyId: c.propertyId }, 404, undefined],
    ["contrato de otra inmobiliaria", { ...base, contractId: c.leaseId }, 404, undefined],
    // Campos: un gasto a cargo del inquilino necesita contrato; uno de propietario, proveedor.
    ["inquilino sin contrato", { ...base, chargedTo: "lessee" }, 422, "VALIDATION_ERROR"],
    ["propietario sin proveedor", { ...base, supplierId: undefined }, 422, "VALIDATION_ERROR"],
    ["monto cero", { ...base, amount: 0 }, 422, "VALIDATION_ERROR"],
    ["descripcion vacia", { ...base, description: "  " }, 422, "VALIDATION_ERROR"],
  ];
  for (const [label, body, status, code] of cases) {
    const result = await postExpense(api, token, body);
    expectFail(result, status, code);
    expect(result.status, label).toBe(status);
  }
  // Sin la cabecera `Idempotency-Key` ni se mira el cuerpo.
  expectFail(await postExpense(api, token, base, null), 422, "VALIDATION_ERROR");
  expect(await expenseCount(db, A.id), "ningun rechazo dejo un gasto").toBe(expensesBefore);
  expect((await ledgerTotals(db, A.id)).transactions, "ni un asiento").toBe(ledgerBefore);

  // El reintento con la misma clave y el mismo cuerpo es el mismo gasto (200); con otro cuerpo, 409.
  const key = newKey();
  const body = {
    ...base,
    propertyId: nadaProperty,
    description: `Gasto sin pagar ${U}`,
  };
  const first = await postExpense(api, token, body, key);
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const created = ExpenseDtoSchema.parse(envelope(first).data);
  const again = await postExpense(api, token, body, key);
  expect(again.status, JSON.stringify(again.body)).toBe(200);
  expect(ExpenseDtoSchema.parse(envelope(again).data).id).toBe(created.id);
  expectFail(await postExpense(api, token, { ...body, amount: 200_000 }, key), 409);
  expect(await expenseCount(db, A.id)).toBe(expensesBefore + 1);
  expect(await txsOf(db, A.id, "expense_register", created.id)).toHaveLength(1);
  S.expenses.unpaid = created.id;
  expect(created).toMatchObject({ status: "registered", paidOn: null, chargedTo: "owner" });

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P5 · G9 · anular un gasto sin pagar desde su pantalla (L19-15, L22-14); mientras esta sin pagar, la cobertura tiene un faltante
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P5 · L19-15 · L22-11 · L22-14 · anular un gasto sin pagar desde su pantalla: reversa del reconocimiento y partes anuladas; repetir con el mismo motivo es el mismo resultado", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const id = expenseId("unpaid");
  const [register] = await txsOf(db, A.id, "expense_register", id);
  const original = req(register, "el asiento de reconocimiento");
  const payablesBefore = await ledgerBalance(db, A.id, {
    code: "2.4",
    personId: person("plomero").id,
  });
  // Un gasto sin pagar de un propietario sin saldo deja una deuda con el proveedor (2.4) que ningun fondo de terceros respalda: el
  // saldo negativo del propietario no libera fondos (INV-07). Anularlo devuelve el excedente.
  const coverageBefore = await apiCoverage(api, token);

  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${panelUrl(smartpropUrl, "/gastos")}/${id}`);
  await expect(page.getByText("Por pagar", { exact: true }).first()).toBeVisible();
  const open = page.getByRole("button", { name: "Anular", exact: true });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Anular el gasto" })).toBeVisible();
  // El motivo es obligatorio.
  await dialog.getByRole("button", { name: "Anular gasto" }).click();
  await expect(dialog.getByText("Elegí el motivo.")).toBeVisible();
  await dialog.getByLabel("Motivo").selectOption({ label: "Se cargó por error" });
  await dialog.getByRole("button", { name: "Anular gasto" }).click();
  await expect(page.getByText("Este gasto está anulado: no se descuenta a nadie")).toBeVisible();

  const dto = await apiExpense(api, token, id);
  expect(dto.status).toBe("void");
  expect(dto.voidedAt).not.toBeNull();
  expect(dto.shares.every((s) => s.voidedAt !== null)).toBe(true);
  const [reversal] = await reversalsOf(db, A.id, original);
  expect(sumLines(await entriesOf(db, req(reversal, "la reversa")))).toEqual({
    [sumKey("2.1", "credit", { personId: person("nada").id })]: 100_000,
    [sumKey("2.4", "debit", { personId: person("plomero").id })]: 100_000,
  });
  expect(
    (await ledgerBalance(db, A.id, { code: "2.4", personId: person("plomero").id })).net,
    "la deuda con el proveedor vuelve a lo que era",
  ).toBe(payablesBefore.net + 100_000);

  expect((await apiCoverage(api, token)).surplus - coverageBefore.surplus).toBe(100_000);

  // Repetir la anulacion con el mismo motivo es el mismo resultado (una sola reversa); con otro motivo, 409.
  const sameReason = await api.post(`${EXPENSES_PATH}/${id}/void`, {
    token,
    data: { reasonCode: "entered_in_error" },
  });
  expect(sameReason.status, JSON.stringify(sameReason.body)).toBe(200);
  expect(await reversalsOf(db, A.id, original)).toHaveLength(1);
  expectFail(
    await api.post(`${EXPENSES_PATH}/${id}/void`, { token, data: { reasonCode: "duplicate" } }),
    409,
    "ALREADY_REVERSED",
  );
  // Sin motivo, 422 (L22-17); y un gasto anulado ya no se paga (409).
  expectFail(await api.post(`${EXPENSES_PATH}/${id}/void`, { token, data: {} }), 422);
  expectFail(
    await api.post(`${EXPENSES_PATH}/${id}/pay`, {
      token,
      data: { cashAccountId: account("bank3").id, paidOn: DAY12 },
      headers: { "idempotency-key": newKey() },
    }),
    409,
  );

  // La lista lo muestra tachado y «Anulado».
  await page.goto(panelUrl(smartpropUrl, "/gastos"));
  await expect(rowWith(page, dto.description)).toContainText("Anulado");

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P6 · G9 · pagar un gasto registrado desde su pantalla (L19-09, L19-11) y anular uno sin pagar (L19-15)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P6 · L19-08/09/11/12 · el gasto del propietario con resultado negativo se registra sin pagar, no se paga desde una caja sin saldo y se paga desde la correcta", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const negDescription = `Obra grande ${U}`;
  // L19-13 · el gasto se reconoce aunque, con el primer cobro solo, el saldo del propietario no lo cubriria (queda -11.200.000 a la fecha de corte).
  const negBefore = await ledgerBalance(db, A.id, { code: "2.1", personId: person("neg").id });
  expect(negBefore.net, "dos cobros de 18.800.000 netos").toBe(-2 * NEG.netShare);
  await signIn(page, smartpropUrl, world, A.owner);
  const id = await uiExpense(page, smartpropUrl, {
    chargedTo: "Del propietario",
    address: lease("neg").address,
    supplier: person("plomero").name,
    category: "Reparación",
    description: negDescription,
    amount: NEG.expense,
    incurredOn: DAY12,
  });
  S.expenses.neg = id;
  const registered = await apiExpense(api, token, id);
  expect(registered).toMatchObject({ status: "registered", paidOn: null, amount: NEG.expense });
  expect(
    (await ledgerBalance(db, A.id, { code: "2.1", personId: person("neg").id })).net,
    "el saldo 2.1 (haber - debe) del propietario baja a 7.600.000: 37.600.000 - 30.000.000",
  ).toBe(NEG.expense - 2 * NEG.netShare);
  expect(
    (await ledgerBalance(db, A.id, { code: "2.4", personId: person("plomero").id })).net,
  ).toBeLessThan(0);

  // La lista filtra por estado: «Por pagar» lo muestra.
  await page.goto(panelUrl(smartpropUrl, "/gastos"));
  await page
    .getByRole("navigation", { name: "Estado del gasto" })
    .getByRole("link", { name: "Por pagar" })
    .click();
  await expect(page).toHaveURL(/estado=registered/);
  await expect(rowWith(page, negDescription)).toContainText("Por pagar");

  // «Pagar» desde el detalle: una caja de terceros sin saldo se rechaza...
  await page.goto(`${panelUrl(smartpropUrl, "/gastos")}/${id}`);
  const open = page.getByRole("button", { name: "Pagar", exact: true });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Pagar el gasto" })).toBeVisible();
  await dialog.getByLabel("Caja", { exact: true }).selectOption({ value: account("cash3").id });
  await dialog.getByLabel("Fecha del pago").fill(DAY15);
  await dialog.getByRole("button", { name: "Registrar pago" }).click();
  await expect(dialog.getByText("La caja no tiene saldo suficiente")).toBeVisible();
  expect((await apiExpense(api, token, id)).status).toBe("registered");

  // ...y la caja con fondos lo paga: Debe 2.4, Haber caja de terceros.
  const bankBefore = await balanceOf(api, token, "bank3");
  await dialog.getByLabel("Caja", { exact: true }).selectOption({ value: account("bank3").id });
  await dialog.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("Pago registrado.")).toBeVisible();
  const paid = await apiExpense(api, token, id);
  expect(paid).toMatchObject({ status: "paid", paidOn: DAY15 });
  expect(paid.paidCashAccount?.id).toBe(account("bank3").id);
  expect(await balanceOf(api, token, "bank3")).toBe(bankBefore - NEG.expense);
  const [payTx] = await txsOf(db, A.id, "expense_payment", id);
  expect(sumLines(await entriesOf(db, req(payTx, "el asiento de pago")))).toEqual({
    [sumKey("2.4", "debit", { personId: person("plomero").id })]: NEG.expense,
    [sumKey("1.2", "credit")]: NEG.expense,
  });
  // Repetir el pago (mismo cuerpo) devuelve el mismo gasto; otro pago distinto, 409 (ya esta pagado).
  const repeated = await api.post(`${EXPENSES_PATH}/${id}/pay`, {
    token,
    data: { cashAccountId: account("bank3").id, paidOn: DAY15 },
    headers: { "idempotency-key": newKey() },
  });
  expect(repeated.status, JSON.stringify(repeated.body)).toBe(200);
  expect(await txsOf(db, A.id, "expense_payment", id)).toHaveLength(1);
  expectFail(
    await api.post(`${EXPENSES_PATH}/${id}/pay`, {
      token,
      data: { cashAccountId: account("bank3").id, paidOn: DAY12 },
      headers: { "idempotency-key": newKey() },
    }),
    409,
  );

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// Ayudas de las liquidaciones
// ---------------------------------------------------------------------------------------------------------------

const settlementPageUrl = (base: string, id: string): string =>
  panelUrl(base, `/liquidaciones/${id}`);

const newSettlementUrl = (base: string, ownerId: string, cutoff?: string): string =>
  panelUrl(
    base,
    `/liquidaciones/nueva?propietario=${ownerId}&moneda=ARS${cutoff ? `&corte=${cutoff}` : ""}`,
  );

const NBSP = new RegExp(String.fromCharCode(160), "g");

/** `2026-10-15` -> `15/10/2026`. */
const dmy = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/** Lo que dice la interfaz con los espacios duros normalizados (los importes salen con `$` y un espacio). */
const pageText = async (page: Page): Promise<string> =>
  flat(((await page.locator("main").textContent()) ?? "").replace(NBSP, " "));

/** «Nueva liquidacion»: abre lo pendiente de un propietario y crea el borrador. Devuelve el id de la liquidacion. */
async function uiCreateDraft(
  page: Page,
  base: string,
  ownerId: string,
  cutoff?: string,
): Promise<string> {
  await page.goto(newSettlementUrl(base, ownerId, cutoff));
  await expect(page.getByRole("heading", { level: 1, name: "Nueva liquidación" })).toBeVisible();
  const create = page.getByRole("button", { name: "Crear borrador" });
  await whenHydrated(create);
  await create.click();
  await expect(page).toHaveURL(/\/liquidaciones\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Borrador de liquidación");
  return /\/liquidaciones\/([0-9a-f-]{36})$/.exec(page.url())?.[1] ?? "";
}

/** Emite el borrador abierto desde su pantalla (confirmando el dialogo). Devuelve el numero asignado. */
async function uiIssue(page: Page): Promise<number> {
  const open = page.getByRole("button", { name: "Emitir liquidación" });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Emitir la liquidación" })).toBeVisible();
  await dialog.getByRole("button", { name: "Emitir", exact: true }).click();
  const notice = page.getByText(/^Liquidación \d+ emitida\. El PDF ya está disponible\.$/);
  await expect(notice).toBeVisible();
  return Number(/Liquidación (\d+) emitida/.exec((await notice.textContent()) ?? "")?.[1]);
}

interface UiSettlementPay {
  /** Id de la caja de terceros (si el neto es positivo). */
  accountId?: string;
  reference?: string;
}

/** Abre el dialogo de pago de una liquidacion emitida y lo completa (sin enviarlo). */
async function openPayDialog(page: Page, pay: UiSettlementPay): Promise<Locator> {
  const open = page
    .getByRole("region", { name: "Acciones" })
    .getByRole("button", { name: /^(Registrar pago|Cerrar sin transferencia)$/ });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  if (pay.accountId) {
    await dialog.getByLabel("Caja de pago").selectOption({ value: pay.accountId });
  }
  if (pay.reference) await dialog.getByLabel("Referencia").fill(pay.reference);
  return dialog;
}

/** Los emails que recibio una direccion, con su texto aplanado. */
async function emailsOf(
  address: string,
): Promise<Array<{ subject: string; text: string; to: string[] }>> {
  return (await fullMailsTo(address)).map((mail) => ({
    subject: mail.Subject,
    text: flat(mail.Text.replace(NBSP, " ")),
    to: mail.To.map((to) => to.Address),
  }));
}

/** Los trabajos del outbox de un tenant que llevan el id de la liquidacion en el payload. */
async function outboxOf(
  db: TestDb,
  tenantId: string,
  id: string,
): Promise<Array<{ type: string; status: string; payload: Record<string, unknown> }>> {
  return db.rows(
    `SELECT "type", "status", "payload" FROM "OutboxJob"
      WHERE "tenantId" = $1 AND "payload"->>'settlementId' = $2 ORDER BY "createdAt", "id"`,
    [tenantId, id],
  );
}

/** El PDF que se bajo con el navegador: el almacen falso entrega la URL firmada y la prueba lee lo que guardo la API. */
async function downloadSettlementPdf(
  page: Page,
  base: string,
  id: string,
  label: string,
): Promise<{ key: string; text: string; bytes: Buffer; url: URL }> {
  const requested: string[] = [];
  await page.route("https://fake-r2.test/**", async (route) => {
    requested.push(route.request().url());
    await route.fulfill({ status: 204 });
  });
  try {
    await page.goto(settlementPageUrl(base, id));
    const button = page.getByRole("button", { name: `Descargar PDF de ${label}` });
    await whenHydrated(button);
    await button.click();
    await expect.poll(() => requested.length).toBe(1);
  } finally {
    await page.unroute("https://fake-r2.test/**");
  }
  const url = new URL(requested[0] ?? "");
  const key = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const { text, bytes } = await storedPdfText(key);
  return { key, text: flat(text.replace(NBSP, " ")), bytes, url };
}

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

// ---------------------------------------------------------------------------------------------------------------
// P7 · L18-01, L18-02 · nueva liquidacion: sin nada pendiente no hay borrador; con borrador abierto se sigue ese
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P7 · L18-02 · un propietario sin nada pendiente no puede liquidar: la pantalla lo dice y la API responde 422 NOTHING_TO_LIQUIDATE sin crear borrador", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);

  // El formulario (GET sin JavaScript): propietario, moneda y corte.
  await page.goto(panelUrl(smartpropUrl, "/liquidaciones/nueva"));
  await expect(page.getByRole("heading", { level: 1, name: "Nueva liquidación" })).toBeVisible();
  await page.getByLabel("Propietario").selectOption({ label: person("nada").name });
  await page.getByLabel("Fecha de corte").fill(TODAY);
  await page.getByRole("button", { name: "Ver lo pendiente" }).click();
  await expect(page.getByText("No hay nada pendiente", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Crear borrador" })).toHaveCount(0);

  const before = await db.count(`SELECT 1 FROM "OwnerSettlement" WHERE "tenantId" = $1`, [A.id]);
  const rejected = await api.post(SETTLEMENTS_PATH, {
    token,
    data: { ownerPersonId: person("nada").id, currency: "ARS", cutoffDate: TODAY },
  });
  expectFail(rejected, 422, "NOTHING_TO_LIQUIDATE");
  expect(await db.count(`SELECT 1 FROM "OwnerSettlement" WHERE "tenantId" = $1`, [A.id])).toBe(
    before,
  );

  // Un propietario inexistente (o de otra inmobiliaria) es 404.
  expectFail(
    await api.post(SETTLEMENTS_PATH, {
      token,
      data: { ownerPersonId: req(S.c, "C").ownerPersonId, currency: "ARS", cutoffDate: TODAY },
    }),
    404,
  );
  expectFail(
    await api.get(`${MANAGEMENT}/owners/${req(S.c, "C").ownerPersonId}/pending?currency=ARS`, {
      token,
    }),
    404,
  );
  // Un cuerpo invalido (fecha de corte mal escrita) es 422.
  expectFail(
    await api.post(SETTLEMENTS_PATH, {
      token,
      data: { ownerPersonId: person("garcia").id, currency: "ARS", cutoffDate: "ayer" },
    }),
    422,
  );

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P8 · CO-04 · L18-03, L18-06, L18-01 · liquidacion de Garcia: pendiente, borrador y totales al centavo
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P8 · CO-04 · L18-03/06/01 · liquidacion de García (60 %): lo pendiente, el borrador con cobro 300.000, honorarios 18.000 y gasto 24.000 = neto 258.000; crear otra devuelve el mismo borrador", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const garcia = person("garcia");

  // Lo pendiente (antes de crear nada): el cobro de septiembre, el gasto y el neto estimado al centavo.
  await page.goto(newSettlementUrl(smartpropUrl, garcia.id));
  await expect(
    page.getByRole("heading", { name: `Pendiente de liquidar · ${garcia.name}` }),
  ).toBeVisible();
  const pending = await pageText(page);
  for (const amount of [CO04.garciaGross, CO04.garciaFee, CO04.garciaExpense, CO04.garciaNet]) {
    expect(pending, `lo pendiente muestra ${fmt(amount)}`).toContain(fmt(amount).replace("-", ""));
  }
  const pendingApi = OwnerPendingDtoSchema.parse(
    envelope(await api.get(`${MANAGEMENT}/owners/${garcia.id}/pending?currency=ARS`, { token }))
      .data,
  );
  expect(pendingApi).toMatchObject({
    estimatedNet: CO04.garciaNet,
    payableBalance: CO04.garciaNet,
    draftSettlementId: null,
  });
  expect(pendingApi.payments).toHaveLength(1);
  expect(pendingApi.payments[0]).toMatchObject({
    grossAmount: CO04.garciaGross,
    lateFeeAmount: 0,
    feeAmount: CO04.garciaFee,
    netAmount: CO04.garciaNetShare,
    withinCutoff: true,
  });
  expect(pendingApi.expenses.map((e) => e.amount)).toEqual([CO04.garciaExpense]);

  // Crear el borrador por la interfaz.
  const id = await uiCreateDraft(page, smartpropUrl, garcia.id);
  S.settlements.garcia = id;
  await expect(page.getByRole("heading", { level: 1 })).toContainText(garcia.name);
  const text = await pageText(page);
  expect(text).toContain("Borrador");
  expect(text).toContain("Vista previa: los importes se recalculan al emitir y quedan fijos.");
  for (const amount of [CO04.garciaGross, CO04.garciaFee, CO04.garciaExpense, CO04.garciaNet]) {
    expect(text, `el borrador muestra ${fmt(amount)}`).toContain(fmt(amount).replace("-", ""));
  }
  expect(text).toContain("Se le transfiere al propietario.");
  expect(text).toContain("Liquidación de uso interno, no es un comprobante fiscal");
  // Las lineas se agrupan por inmueble y llevan su tipo.
  await expect(page.getByRole("heading", { level: 3, name: lease("co04").address })).toBeVisible();

  const dto = await apiSettlement(api, token, id);
  expect(dto).toMatchObject({
    status: "draft",
    number: null,
    currency: "ARS",
    netAmount: CO04.garciaNet,
    hasPdf: false,
    emailedAt: null,
  });
  expect(dto.owner.id).toBe(garcia.id);
  expect(dto.totals).toEqual({
    grossAmount: CO04.garciaGross,
    lateFeeAmount: 0,
    feeAmount: CO04.garciaFee,
    expenseAmount: CO04.garciaExpense,
    carryoverAmount: 0,
    netAmount: CO04.garciaNet,
  });
  expect(dto.lines.map((l) => [l.kind, l.amount]).sort()).toEqual(
    [
      ["collection", CO04.garciaGross],
      ["expense", -CO04.garciaExpense],
      ["fee", -CO04.garciaFee],
    ].sort(),
  );

  // L18-01 · pedir otro borrador del mismo propietario y moneda devuelve el que ya hay (200), y la pantalla ofrece seguirlo.
  const again = await api.post(SETTLEMENTS_PATH, {
    token,
    data: { ownerPersonId: garcia.id, currency: "ARS", cutoffDate: TODAY },
  });
  expect(again.status, JSON.stringify(again.body)).toBe(200);
  expect(SettlementDetailDtoSchema.parse(envelope(again).data).id).toBe(id);
  expect(
    await db.count(
      `SELECT 1 FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "ownerPersonId" = $2`,
      [A.id, garcia.id],
    ),
  ).toBe(1);
  await page.goto(newSettlementUrl(smartpropUrl, garcia.id));
  await expect(
    page.getByText("Ya hay un borrador abierto para este propietario y esta moneda."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Crear borrador" })).toHaveCount(0);
  await page.getByRole("link", { name: "Seguir con el borrador" }).click();
  await expect(page).toHaveURL(settlementPageUrl(smartpropUrl, id));

  // La lista la muestra como borrador.
  await page.goto(panelUrl(smartpropUrl, "/liquidaciones"));
  const row = rowWith(page, garcia.name);
  await expect(row).toContainText("Borrador");
  await expect(row).toContainText(fmt(CO04.garciaNet));

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P9 · L18-04 · excluir un item del borrador lo deja libre para la proxima liquidacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P9 · CO-04 · L18-04 · liquidacion de López: dejar el gasto para la proxima baja el borrador a 188.000 y lo vuelve a pendiente; incluirlo de nuevo da 172.000", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const lopez = person("lopez");
  const id = await uiCreateDraft(page, smartpropUrl, lopez.id);
  S.settlements.lopez = id;
  expect((await apiSettlement(api, token, id)).netAmount).toBe(CO04.lopezNet);

  const expenseBox = page.getByRole("checkbox", { name: new RegExp(`Plomero CO-04 ${U}`) });
  await whenHydrated(page.getByRole("heading", { name: "Ítems de la liquidación" }));
  await expect(expenseBox).toBeChecked();
  await expenseBox.uncheck();
  await expect(page.getByText("1 cambio sin aplicar")).toBeVisible();
  // «Descartar cambios» deja todo como estaba.
  await page.getByRole("button", { name: "Descartar cambios" }).click();
  await expect(expenseBox).toBeChecked();
  await expenseBox.uncheck();
  await page.getByRole("button", { name: "Aplicar cambios" }).click();
  await expect(
    page.getByText("Listo: el borrador se recalculó con los ítems elegidos."),
  ).toBeVisible();

  let dto = await apiSettlement(api, token, id);
  expect(dto.netAmount, "sin el gasto: 188.000").toBe(CO04.lopezNetShare);
  expect(dto.excludedItems).toHaveLength(1);
  expect(dto.excludedItems[0]).toMatchObject({ referenceType: "expense_owner_share" });
  expect(dto.lines.some((l) => l.kind === "expense")).toBe(false);
  await expect(page.locator("main")).toContainText(fmt(CO04.lopezNetShare));

  // El gasto sigue pendiente de liquidar para López (L18-04: queda libre para la proxima).
  const pending = OwnerPendingDtoSchema.parse(
    envelope(await api.get(`${MANAGEMENT}/owners/${lopez.id}/pending?currency=ARS`, { token }))
      .data,
  );
  expect(pending.expenses.map((e) => e.amount)).toEqual([CO04.lopezExpense]);
  expect(pending.draftSettlementId).toBe(id);

  // Incluirlo de nuevo: vuelve al neto de CO-04.
  // El panel recarga los datos despues de aplicar y remonta el editor: se abre la pantalla de nuevo para no marcar la casilla de
  // la version vieja (una espera por condicion no distingue la version nueva de la vieja).
  await page.reload();
  await whenHydrated(page.getByRole("button", { name: "Emitir liquidación" }));
  const box = page.getByRole("checkbox", { name: new RegExp(`Plomero CO-04 ${U}`) });
  await expect(box).not.toBeChecked();
  await box.check();
  await page.getByRole("button", { name: "Aplicar cambios" }).click();
  await expect(
    page.getByText("Listo: el borrador se recalculó con los ítems elegidos."),
  ).toBeVisible();
  // El aviso de «Listo» sigue en pantalla de la vez anterior: se espera el efecto en los datos.
  await expect
    .poll(async () => (await apiSettlement(api, token, id)).netAmount)
    .toBe(CO04.lopezNet);
  dto = await apiSettlement(api, token, id);
  expect(dto.excludedItems).toHaveLength(0);
  await expect(page.locator("main")).toContainText(fmt(CO04.lopezNet));

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P10 · CO-04 · L18-09, L18-10 · emitir la liquidacion de Garcia: numero, PDF y email con el PDF adjunto
// ---------------------------------------------------------------------------------------------------------------

/** Numero de cada liquidacion emitida por la prueba (clave de `S.settlements`). */
const NUMBERS: Record<string, number> = {};
const numberOf = (key: string): number => req(NUMBERS[key], `el numero de la liquidacion ${key}`);
const labelOf = (key: string): string => `Liquidación ${String(numberOf(key))}`;

/** Los envios que el worker de la prueba le entrego al proveedor para esa direccion, con sus adjuntos. */
const sentTo = (worker: { sentEmails: ReadonlyArray<SentEmail> }, address: string): SentEmail[] =>
  worker.sentEmails.filter((email) => email.to.includes(address));

test("E2E-14f · P10 · CO-04 · L18-09/10 · emitir la liquidacion de García: numero, PDF, un OutboxJob solo con el id y un email con el PDF adjunto (importes al centavo) que sale una sola vez", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const garcia = person("garcia");
  const id = settlementId("garcia");
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(settlementPageUrl(smartpropUrl, id));
  await expect(page.getByText("El propietario no tiene email")).toHaveCount(0);

  const number = await uiIssue(page);
  NUMBERS.garcia = number;
  expect(number).toBeGreaterThanOrEqual(1);
  const dto = await apiSettlement(api, token, id);
  expect(dto).toMatchObject({
    status: "issued",
    number,
    issuedOn: TODAY,
    hasPdf: true,
    emailedAt: null,
    netAmount: CO04.garciaNet,
  });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    `${labelOf("garcia")} · ${garcia.name}`,
  );
  await expect(page.getByText("Emitida", { exact: true }).first()).toBeVisible();

  // L18-10 · el trabajo del outbox lleva SOLO el id de la liquidacion: ni email ni nombre ni importes.
  const jobs = await outboxOf(db, A.id, id);
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    type: "email",
    status: "pending",
    payload: { template: "settlement_issued", settlementId: id },
  });
  // Solo esas dos claves (ni importes ni datos personales) y, sin el id (un UUID al azar puede llevar «258» en sus hex), ningun importe.
  expect(Object.keys(jobs[0]?.payload as object).sort()).toEqual(["settlementId", "template"]);
  const serialized = JSON.stringify(jobs[0]?.payload).replace(id, "");
  expect(serialized).not.toContain("@");
  expect(serialized).not.toContain(garcia.name);
  expect(serialized).not.toContain("258");

  // El worker de la prueba corre el MISMO handler `email`: el mensaje llega a Mailpit y el PDF viaja adjunto.
  await worker.runOnce({ tenantIds: [A.id] });
  const mails = await emailsOf(req(garcia.email, "el email de García"));
  expect(mails).toHaveLength(1);
  expect(mails[0]?.subject).toBe(`Liquidación N° ${String(number)}`);
  expect(mails[0]?.text).toContain(`Neto a transferir: ${fmt(CO04.garciaNet)}`);
  expect(mails[0]?.text).toContain(`Adjunto: ${settlementPdfFileName(number)}`);
  // El email no lleva honorarios ni importes de otros propietarios.
  expect(mails[0]?.text).not.toContain(fmt(CO04.garciaFee));
  expect(mails[0]?.text).not.toContain(fmt(CO04.lopezNet));
  const sent = sentTo(worker, req(garcia.email, "el email de García"));
  expect(sent).toHaveLength(1);
  const attachment = req(sent[0]?.attachments[0], "el adjunto del email");
  expect(attachment).toMatchObject({
    filename: settlementPdfFileName(number),
    contentType: "application/pdf",
  });
  expect(attachment.content.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  S.settlements.garciaPdfSha = sha256(attachment.content);

  // El texto del PDF adjunto: la liquidacion de García y nada de López, importes al centavo.
  const { pages } = await extractPdfText(attachment.content);
  const pdf = flat(pages.join(" ").replace(NBSP, " "));
  for (const expected of [
    "LIQUIDACIÓN",
    labelOf("garcia"),
    garcia.name,
    lease("co04").address,
    `Cobrado: ${fmt(CO04.garciaGross)}`,
    `Honorarios de administración: -${fmt(CO04.garciaFee)}`,
    `Gastos: -${fmt(CO04.garciaExpense)}`,
    fmt(CO04.garciaNet),
    `Gasto: Plomero CO-04 ${U}`,
    "Liquidación de uso interno, no es un comprobante fiscal",
  ]) {
    expect(pdf, `el PDF dice «${expected}»`).toContain(expected);
  }
  for (const other of [person("lopez").name, fmt(CO04.lopezNet), fmt(CO04.lopezFee)]) {
    expect(pdf, `el PDF de García no dice «${other}»`).not.toContain(other);
  }

  // Una pasada mas del worker no reenvia nada (una sola vez); el panel ya muestra el envio.
  await worker.runOnce({ tenantIds: [A.id] });
  expect(await emailsOf(req(garcia.email, "el email de García"))).toHaveLength(1);
  expect(sentTo(worker, req(garcia.email, "el email de García"))).toHaveLength(1);
  expect((await outboxOf(db, A.id, id))[0]?.status).toBe("done");
  const emailed = await apiSettlement(api, token, id);
  expect(emailed.emailedAt).not.toBeNull();
  await page.goto(settlementPageUrl(smartpropUrl, id));
  await expect(page.getByText("Todavía no se envió")).toHaveCount(0);
  await page.goto(panelUrl(smartpropUrl, "/liquidaciones"));
  const row = rowWith(page, garcia.name);
  await expect(row).toContainText("Emitida");
  await expect(row).toContainText("Enviado");

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

test("E2E-14f · P11 · L18-27 · el PDF se baja desde el panel con un enlace firmado de 5 minutos: es el mismo archivo que viajo por email y dice lo mismo", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const id = settlementId("garcia");
  await signIn(page, smartpropUrl, world, A.owner);

  const pdf = await downloadSettlementPdf(page, smartpropUrl, id, labelOf("garcia"));
  expect(sha256(pdf.bytes), "el mismo PDF que el del email").toBe(S.settlements.garciaPdfSha);
  for (const expected of [labelOf("garcia"), fmt(CO04.garciaNet), person("garcia").name]) {
    expect(pdf.text, `el PDF dice «${expected}»`).toContain(expected);
  }
  expect(pdf.url.origin, "nunca una URL publica del bucket").toBe("https://fake-r2.test");

  // El enlace vence a lo sumo en 5 minutos.
  const link = await api.get(`${SETTLEMENTS_PATH}/${id}/pdf`, { token });
  expect(link.status, JSON.stringify(link.body)).toBe(200);
  const { expiresAt } = SettlementPdfLinkDtoSchema.parse(envelope(link).data);
  const seconds = (new Date(expiresAt).getTime() - Date.now()) / 1000;
  expect(seconds).toBeGreaterThan(0);
  expect(seconds).toBeLessThanOrEqual(300 + 5);
  // Un borrador no tiene PDF (409) y la liquidacion de otra inmobiliaria es 404 (L18-26).
  expectFail(await api.get(`${SETTLEMENTS_PATH}/${settlementId("lopez")}/pdf`, { token }), 409);
  expectFail(
    await api.get(`${SETTLEMENTS_PATH}/${req(S.c, "C").settlementId}/pdf`, { token }),
    404,
  );

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P12 · L18-12 · el proveedor de email falla: reintentos con espera creciente y la liquidacion no cambia
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P12 · L18-12 · si el proveedor de email falla al enviar la liquidacion de López, el trabajo se reintenta con espera y sale una sola vez; la liquidacion sigue emitida", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const lopez = person("lopez");
  const email = req(lopez.email, "el email de López");
  const id = settlementId("lopez");
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(settlementPageUrl(smartpropUrl, id));
  await clearFaults();
  await failResend(500, 1);
  const number = await uiIssue(page);
  NUMBERS.lopez = number;

  // Primera pasada: el proveedor responde 500. No sale nada, el trabajo queda para reintentar y la liquidacion no cambia.
  await worker.runOnce({ tenantIds: [A.id] });
  expect(await emailsOf(email)).toHaveLength(0);
  expect(sentTo(worker, email)).toHaveLength(0);
  const [failed] = await db.rows<{ status: string; attempts: number; lastError: string | null }>(
    `SELECT "status", "attempts", "lastError" FROM "OutboxJob"
      WHERE "tenantId" = $1 AND "payload"->>'settlementId' = $2`,
    [A.id, id],
  );
  expect(failed?.status, "no esta hecho: queda para reintentar").not.toBe("done");
  expect(failed?.attempts).toBe(1);
  expect(failed?.lastError, "el error no lleva datos personales").not.toContain(email);
  expect(failed?.lastError ?? "").not.toContain(lopez.name);
  let dto = await apiSettlement(api, token, id);
  expect(dto).toMatchObject({
    status: "issued",
    number,
    emailedAt: null,
    netAmount: CO04.lopezNet,
  });
  await page.reload();
  await expect(page.getByText("Todavía no se envió")).toBeVisible();

  // Sin esperar de verdad: el reloj de la prueba pasa el tiempo de espera y el reintento sale (una sola vez).
  await worker.runOnce({ tenantIds: [A.id] });
  expect(await emailsOf(email), "antes de que pase la espera no se reintenta").toHaveLength(0);
  worker.advance(120_000);
  await worker.runOnce({ tenantIds: [A.id] });
  const mails = await emailsOf(email);
  expect(mails).toHaveLength(1);
  expect(mails[0]?.subject).toBe(`Liquidación N° ${String(number)}`);
  expect(mails[0]?.text).toContain(`Neto a transferir: ${fmt(CO04.lopezNet)}`);
  const sent = sentTo(worker, email);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.attachments[0]?.filename).toBe(settlementPdfFileName(number));
  expect((await outboxOf(db, A.id, id))[0]?.status).toBe("done");
  dto = await apiSettlement(api, token, id);
  expect(dto.emailedAt).not.toBeNull();
  await page.reload();
  await expect(page.getByText("Todavía no se envió")).toHaveCount(0);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P13 · CO-04 · L18-14, L18-15, L18-20 · pagar la liquidacion de Garcia
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P13 · CO-04 · L18-14/15/20 · pagar la liquidacion de García: una caja sin saldo se rechaza, con el banco de terceros sale el asiento D de 258.000 y una pagada no se anula", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const garcia = person("garcia");
  const id = settlementId("garcia");
  const key = newKey();
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(settlementPageUrl(smartpropUrl, id));

  // La caja de terceros sin saldo (L18-15): 409 y la liquidacion no cambia.
  const dialog = await openPayDialog(page, { accountId: account("cash3").id });
  await dialog.getByRole("button", { name: "Registrar pago" }).click();
  await expect(
    dialog.getByText("La caja no tiene fondos de terceros suficientes para este pago"),
  ).toBeVisible();
  expect((await apiSettlement(api, token, id)).status).toBe("issued");
  // Solo se ofrecen cajas de terceros: ni el banco operativo ni la caja propia.
  const options = await dialog.getByLabel("Caja de pago").locator("option").allTextContents();
  expect(options.some((o) => o.includes(account("bank3").name))).toBe(true);
  expect(options.some((o) => o.includes(account("bankOwn").name))).toBe(false);
  expect(options.some((o) => o.includes(account("cashOwn").name))).toBe(false);

  // Con el banco de terceros: asiento D (Debe 2.1 del propietario, Haber la caja) por el neto, con fecha y referencia.
  const bankBefore = await balanceOf(api, token, "bank3");
  const reference = `TRF-${U}`;
  await dialog.getByLabel("Caja de pago").selectOption({ value: account("bank3").id });
  await dialog.getByLabel("Referencia").fill(reference);
  await dialog.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("Pago registrado: la liquidación quedó pagada.")).toBeVisible();

  const dto = await apiSettlement(api, token, id);
  expect(dto).toMatchObject({
    status: "paid",
    paidOn: TODAY,
    paymentReference: reference,
    netAmount: CO04.garciaNet,
  });
  expect(dto.paidCashAccount?.id).toBe(account("bank3").id);
  const [payTx] = await txsOf(db, A.id, "settlement_payment", id);
  expect(sumLines(await entriesOf(db, req(payTx, "el asiento D")))).toEqual({
    [sumKey("2.1", "debit", { personId: garcia.id })]: CO04.garciaNet,
    [sumKey("1.2", "credit")]: CO04.garciaNet,
  });
  expect(await balanceOf(api, token, "bank3")).toBe(bankBefore - CO04.garciaNet);
  expect(
    (await ledgerBalance(db, A.id, { code: "2.1", personId: garcia.id })).net,
    "se le rindio todo: su saldo 2.1 queda en cero (CO-04)",
  ).toBe(0);
  await page.reload();
  await expect(page.getByText("Pagada", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(account("bank3").name).first()).toBeVisible();
  await expect(page.getByText(reference).first()).toBeVisible();
  // Una liquidacion pagada ya no se paga ni se anula desde la pantalla.
  await expect(page.getByRole("button", { name: "Anular liquidación" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Registrar pago" })).toHaveCount(0);

  // L18-20 · anular una pagada es 409 (se revierte primero el pago); pagar de nuevo tambien (ya esta pagada).
  expectFail(
    await api.post(`${SETTLEMENTS_PATH}/${id}/void`, { token }),
    409,
    "INVALID_TRANSITION",
  );
  expectFail(
    await api.post(`${SETTLEMENTS_PATH}/${id}/pay`, {
      token,
      data: { cashAccountId: account("bank3").id, paidOn: TODAY },
      headers: { "idempotency-key": key },
    }),
    409,
    "INVALID_TRANSITION",
  );
  // Sin `Idempotency-Key` el pago ni se mira (422).
  expectFail(
    await api.post(`${SETTLEMENTS_PATH}/${settlementId("lopez")}/pay`, {
      token,
      data: { cashAccountId: account("bank3").id, paidOn: TODAY },
    }),
    422,
  );
  expect(await txsOf(db, A.id, "settlement_payment", id)).toHaveLength(1);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P14 · L18-13 · reenviar el email de una liquidacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P14 · L18-13 · reenviar el email de la liquidacion de García desde el panel: un trabajo nuevo con otra clave, un segundo email con el mismo PDF", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const garcia = person("garcia");
  const email = req(garcia.email, "el email de García");
  const id = settlementId("garcia");
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(settlementPageUrl(smartpropUrl, id));
  const resend = page.getByRole("button", { name: "Reenviar email" });
  await whenHydrated(resend);
  await resend.click();
  await expect(
    page.getByText("El reenvío quedó en cola: el propietario lo va a recibir en unos minutos."),
  ).toBeVisible();

  const jobs = await outboxOf(db, A.id, id);
  expect(jobs).toHaveLength(2);
  const keys = await db.rows<{ idempotencyKey: string }>(
    `SELECT "idempotencyKey" FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'settlementId' = $2`,
    [A.id, id],
  );
  expect(new Set(keys.map((k) => k.idempotencyKey)).size, "claves distintas").toBe(2);
  expect(jobs.every((j) => JSON.stringify(j.payload).includes("@") === false)).toBe(true);

  await worker.runOnce({ tenantIds: [A.id] });
  const mails = await emailsOf(email);
  expect(mails).toHaveLength(2);
  const sent = sentTo(worker, email);
  expect(sent).toHaveLength(2);
  expect(sent.map((e) => sha256(req(e.attachments[0], "adjunto").content))).toEqual([
    S.settlements.garciaPdfSha,
    S.settlements.garciaPdfSha,
  ]);
  expect(new Set(sent.map((e) => e.idempotencyKey)).size).toBe(2);
  // Una pasada mas no manda nada nuevo.
  await worker.runOnce({ tenantIds: [A.id] });
  expect(await emailsOf(email)).toHaveLength(2);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
  expect(api).toBeDefined();
});

// ---------------------------------------------------------------------------------------------------------------
// P15 · CO-04 · L18-21 · L22-12 · pagar a Lopez y revertir el pago (solo el dueño)
// ---------------------------------------------------------------------------------------------------------------

/** Cierra la sesion del panel (cookies) y entra con otro usuario. */
async function switchUser(
  page: Page,
  smartpropUrl: string,
  world: World,
  user: WorldUser,
): Promise<void> {
  await page.context().clearCookies();
  await signIn(page, smartpropUrl, world, user);
}

test("E2E-14f · P15 · CO-04 · L18-21 · L22-12 · pagar la liquidacion de López y revertir el pago: el admin no puede (403 y sin boton), el dueño si; el asiento D se compensa, vuelve a emitida y se paga de nuevo", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const adminToken = await loginAs(api, world, req(A.admin, "el admin de A"));
  const lopez = person("lopez");
  const id = settlementId("lopez");
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(settlementPageUrl(smartpropUrl, id));

  // Pagar (asiento D por 172.000).
  const bank0 = await balanceOf(api, token, "bank3");
  let dialog = await openPayDialog(page, { accountId: account("bank3").id });
  await dialog.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("Pago registrado: la liquidación quedó pagada.")).toBeVisible();
  const [firstPay] = await txsOf(db, A.id, "settlement_payment", id);
  expect(sumLines(await entriesOf(db, req(firstPay, "el asiento D")))).toEqual({
    [sumKey("2.1", "debit", { personId: lopez.id })]: CO04.lopezNet,
    [sumKey("1.2", "credit")]: CO04.lopezNet,
  });
  expect(await balanceOf(api, token, "bank3")).toBe(bank0 - CO04.lopezNet);
  expect((await ledgerBalance(db, A.id, { code: "2.1", personId: lopez.id })).net).toBe(0);

  // El admin no revierte: la API responde 403 y la pantalla no ofrece el boton; si ofrece «Reenviar email».
  expectFail(
    await api.post(`${SETTLEMENTS_PATH}/${id}/reverse-payment`, {
      token: adminToken,
      data: { reasonCode: "entered_in_error" },
    }),
    403,
    "FORBIDDEN",
  );
  expect((await apiSettlement(api, token, id)).status).toBe("paid");
  await switchUser(page, smartpropUrl, world, req(A.admin, "el admin de A"));
  await page.goto(settlementPageUrl(smartpropUrl, id));
  await expect(page.getByRole("button", { name: "Reenviar email" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Revertir el pago" })).toHaveCount(0);

  // El dueño revierte con un motivo codificado (obligatorio).
  await switchUser(page, smartpropUrl, world, A.owner);
  await page.goto(settlementPageUrl(smartpropUrl, id));
  const open = page.getByRole("button", { name: "Revertir el pago" });
  await whenHydrated(open);
  await open.click();
  dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Revertir el pago" })).toBeVisible();
  await dialog.getByRole("button", { name: "Revertir pago" }).click();
  await expect(dialog.getByText("Elegí el motivo de la reversa.")).toBeVisible();
  await dialog.getByLabel("Motivo").selectOption({ label: "Se cargó por error" });
  await dialog.getByRole("button", { name: "Revertir pago" }).click();
  await expect(
    page.getByText("Pago revertido: la liquidación volvió a quedar emitida."),
  ).toBeVisible();

  const reverted = await apiSettlement(api, token, id);
  expect(reverted).toMatchObject({ status: "issued", paidOn: null, paidCashAccount: null });
  const [reversal] = await reversalsOf(db, A.id, req(firstPay, "el asiento D"));
  expect(sumLines(await entriesOf(db, req(reversal, "la reversa")))).toEqual({
    [sumKey("2.1", "credit", { personId: lopez.id })]: CO04.lopezNet,
    [sumKey("1.2", "debit")]: CO04.lopezNet,
  });
  expect(await balanceOf(api, token, "bank3"), "la plata vuelve al banco").toBe(bank0);
  expect((await ledgerBalance(db, A.id, { code: "2.1", personId: lopez.id })).net).toBe(
    -CO04.lopezNet,
  );

  // Repetir la reversa (ya esta emitida) es 409; despues se puede pagar de nuevo (un asiento D nuevo).
  expectFail(
    await api.post(`${SETTLEMENTS_PATH}/${id}/reverse-payment`, {
      token,
      data: { reasonCode: "entered_in_error" },
    }),
    409,
  );
  expectFail(await api.post(`${SETTLEMENTS_PATH}/${id}/reverse-payment`, { token, data: {} }), 422);
  await page.reload();
  dialog = await openPayDialog(page, { accountId: account("bank3").id, reference: `OK-${U}` });
  await dialog.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("Pago registrado: la liquidación quedó pagada.")).toBeVisible();
  expect(await txsOf(db, A.id, "settlement_payment", id)).toHaveLength(2);
  expect(await balanceOf(api, token, "bank3")).toBe(bank0 - CO04.lopezNet);
  expect((await apiSettlement(api, token, id)).status).toBe("paid");
  expect((await ledgerBalance(db, A.id, { code: "2.1", personId: lopez.id })).net).toBe(0);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P16 · L18-17, L18-18 · neto negativo: se cierra sin caja y se arrastra a la siguiente liquidacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P16 · L18-17/18 · L19-17 · neto negativo: «cerrar sin transferencia» no mueve ninguna caja, el negativo se arrastra a la siguiente liquidacion y la primera ya no se puede revertir; el gasto incluido no se anula", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const neg = person("neg");
  await signIn(page, smartpropUrl, world, A.owner);

  // Con corte el dia 20 de M-1: entra el primer cobro y el gasto; el segundo cobro (de hoy) queda fuera del corte.
  await page.goto(newSettlementUrl(smartpropUrl, neg.id, CUT20));
  await expect(
    page.getByRole("heading", { name: `Pendiente de liquidar · ${neg.name}` }),
  ).toBeVisible();
  await expect(page.getByText("Fuera de la fecha de corte")).toHaveCount(1);
  const pendingApi = OwnerPendingDtoSchema.parse(
    envelope(
      await api.get(`${MANAGEMENT}/owners/${neg.id}/pending?currency=ARS&cutoffDate=${CUT20}`, {
        token,
      }),
    ).data,
  );
  expect(pendingApi.payments.map((p) => p.withinCutoff).sort()).toEqual([false, true]);
  expect(pendingApi.estimatedNet).toBe(NEG.net1);

  const first = await uiCreateDraft(page, smartpropUrl, neg.id, CUT20);
  S.settlements.neg1 = first;
  const draft = await apiSettlement(api, token, first);
  expect(draft).toMatchObject({ status: "draft", netAmount: NEG.net1 });
  expect(draft.totals).toMatchObject({
    grossAmount: NEG.rent,
    feeAmount: NEG.fee,
    expenseAmount: NEG.expense,
    carryoverAmount: 0,
  });
  const draftText = await pageText(page);
  expect(draftText).toContain(fmt(NEG.net1));
  expect(draftText).toContain(
    "El neto es negativo: el propietario le debe a la inmobiliaria. Se cierra sin transferencia y el saldo se arrastra a la próxima liquidación.",
  );
  NUMBERS.neg1 = await uiIssue(page);

  // O-58 · con neto negativo la caja no se indica: si se manda, 422 y la liquidacion sigue emitida.
  expectFail(
    await api.post(`${SETTLEMENTS_PATH}/${first}/pay`, {
      token,
      data: { cashAccountId: account("bank3").id, paidOn: TODAY },
      headers: { "idempotency-key": newKey() },
    }),
    422,
  );
  expect((await apiSettlement(api, token, first)).status).toBe("issued");

  // Cerrar sin transferencia: no hay caja que elegir, no sale plata y no hay asiento D.
  const bankBefore = await balanceOf(api, token, "bank3");
  const transactionsBefore = (await ledgerTotals(db, A.id)).transactions;
  const dialog = await openPayDialog(page, {});
  await expect(dialog.getByRole("heading", { name: "Cerrar la liquidación" })).toBeVisible();
  await expect(dialog.getByLabel("Caja de pago")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cerrar liquidación" }).click();
  await expect(page.getByText("Liquidación cerrada sin transferencia.")).toBeVisible();
  const closed = await apiSettlement(api, token, first);
  expect(closed).toMatchObject({ status: "paid", paidOn: TODAY, paidCashAccount: null });
  expect(await balanceOf(api, token, "bank3"), "ninguna caja se movio").toBe(bankBefore);
  expect((await ledgerTotals(db, A.id)).transactions, "sin asiento D").toBe(transactionsBefore);
  expect(await txsOf(db, A.id, "settlement_payment", first)).toHaveLength(0);

  // El negativo se arrastra: la proxima liquidacion lo resta (L18-18) y su neto es 76.000 (188.000 - 112.000).
  await page.goto(newSettlementUrl(smartpropUrl, neg.id));
  await expect(page.getByText(`Resultado negativo de ${labelOf("neg1")}`)).toBeVisible();
  const second = await uiCreateDraft(page, smartpropUrl, neg.id);
  S.settlements.neg2 = second;
  const draft2 = await apiSettlement(api, token, second);
  expect(draft2.netAmount).toBe(NEG.net2);
  expect(draft2.totals).toMatchObject({
    grossAmount: NEG.rent,
    feeAmount: NEG.fee,
    expenseAmount: 0,
    carryoverAmount: NEG.net1,
  });
  expect(draft2.lines.map((l) => l.kind).sort()).toEqual(["carryover", "collection", "fee"]);
  await expect(
    page.getByRole("heading", { level: 3, name: "Arrastre y otros conceptos" }),
  ).toBeVisible();
  NUMBERS.neg2 = await uiIssue(page);
  expect(NUMBERS.neg2).toBeGreaterThan(numberOf("neg1"));
  const open = page
    .getByRole("region", { name: "Acciones" })
    .getByRole("button", { name: "Registrar pago" });
  await whenHydrated(open);
  await open.click();
  const payDialog = page.getByRole("dialog");
  await payDialog.getByLabel("Caja de pago").selectOption({ value: account("bank3").id });
  await payDialog.getByRole("button", { name: "Registrar pago" }).click();
  await expect(page.getByText("Pago registrado: la liquidación quedó pagada.")).toBeVisible();
  const [payTx] = await txsOf(db, A.id, "settlement_payment", second);
  expect(sumLines(await entriesOf(db, req(payTx, "el asiento D")))).toEqual({
    [sumKey("2.1", "debit", { personId: neg.id })]: NEG.net2,
    [sumKey("1.2", "credit")]: NEG.net2,
  });
  expect(
    (await ledgerBalance(db, A.id, { code: "2.1", personId: neg.id })).net,
    "la cuenta del propietario queda saldada: 37.600.000 - 30.000.000 - 7.600.000",
  ).toBe(0);
  expect(await balanceOf(api, token, "bank3")).toBe(bankBefore - NEG.net2);

  // La primera ya no se revierte: su negativo se arrastro (409 y la pantalla lo explica).
  expectFail(
    await api.post(`${SETTLEMENTS_PATH}/${first}/reverse-payment`, {
      token,
      data: { reasonCode: "entered_in_error" },
    }),
    409,
    "INVALID_TRANSITION",
  );
  await page.goto(settlementPageUrl(smartpropUrl, first));
  await expect(page.getByRole("button", { name: "Revertir el pago" })).toHaveCount(0);
  await expect(
    page.getByText(`El resultado negativo ya se arrastró a ${labelOf("neg2")}.`).first(),
  ).toBeVisible();
  expect((await apiSettlement(api, token, first)).carriedInto?.id).toBe(second);

  // L19-17 · el gasto ya esta en liquidaciones emitidas y pagadas: no se anula (409) ni por la API ni por la pantalla.
  expectFail(
    await api.post(`${EXPENSES_PATH}/${expenseId("neg")}/void`, {
      token,
      data: { reasonCode: "entered_in_error" },
    }),
    409,
    "IN_ISSUED_SETTLEMENT",
  );
  await page.goto(`${panelUrl(smartpropUrl, "/gastos")}/${expenseId("neg")}`);
  await expect(rowWith(page, neg.name)).toContainText("Incluida");
  const voidOpen = page.getByRole("button", { name: "Anular", exact: true });
  await whenHydrated(voidOpen);
  await voidOpen.click();
  const voidDialog = page.getByRole("dialog");
  await voidDialog.getByLabel("Motivo").selectOption({ label: "Se cargó por error" });
  await voidDialog.getByRole("button", { name: "Anular gasto" }).click();
  await expect(
    voidDialog.getByText("Este gasto ya está incluido en una liquidación emitida"),
  ).toBeVisible();
  expect((await apiExpense(api, token, expenseId("neg"))).status).toBe("paid");

  // El email de la primera dice que no hay transferencia (el neto es negativo): el resultado se aplica en la proxima.
  await worker.runOnce({ tenantIds: [A.id] });
  const mails = await emailsOf(req(neg.email, "el email del propietario"));
  const withoutTransfer = mails.find(
    (m) => m.subject === `Liquidación N° ${String(numberOf("neg1"))}`,
  );
  expect(withoutTransfer?.text).toContain("Esta liquidación no genera una transferencia");
  // El email, el panel y el PDF escriben el negativo igual: el signo antes del simbolo.
  expect(withoutTransfer?.text).toContain("Neto: -$ 112.000,00");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P17 · L18-05, L18-19 · propietario con varios contratos; anular una emitida libera los items y conserva el numero
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P17 · L18-05 · L18-19 · propietario con dos contratos: lineas por inmueble en pantalla y PDF; anular la emitida libera los items, conserva su numero y su PDF dice ANULADA", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const multi = person("multi");
  await signIn(page, smartpropUrl, world, A.owner);

  const id = await uiCreateDraft(page, smartpropUrl, multi.id);
  S.settlements.multi = id;
  for (const key of ["multiA", "multiB"]) {
    await expect(page.getByRole("heading", { level: 3, name: lease(key).address })).toBeVisible();
  }
  const dto = await apiSettlement(api, token, id);
  expect(dto.totals).toEqual({
    grossAmount: 22_000_000,
    lateFeeAmount: 0,
    feeAmount: 1_320_000,
    expenseAmount: 0,
    carryoverAmount: 0,
    netAmount: 20_680_000,
  });
  expect(new Set(dto.lines.map((l) => l.property?.id)).size).toBe(2);

  // Emitir: el PDF del email agrupa por inmueble con el subtotal de cada uno.
  const number = await uiIssue(page);
  NUMBERS.multi = number;
  await worker.runOnce({ tenantIds: [A.id] });
  const sent = sentTo(worker, req(multi.email, "el email de multi"));
  expect(sent).toHaveLength(1);
  const { pages } = await extractPdfText(req(sent[0]?.attachments[0], "el adjunto").content);
  const pdf = flat(pages.join(" ").replace(NBSP, " "));
  for (const expected of [
    lease("multiA").address,
    lease("multiB").address,
    `Subtotal: ${fmt(9_400_000)}`,
    `Subtotal: ${fmt(11_280_000)}`,
    fmt(20_680_000),
  ]) {
    expect(pdf, `el PDF dice «${expected}»`).toContain(expected);
  }

  // Anular la emitida: «Anulada», conserva el numero, libera los items y el PDF queda marcado.
  const open = page.getByRole("button", { name: "Anular liquidación" });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Anular la liquidación" })).toBeVisible();
  await dialog.getByRole("button", { name: "Anular", exact: true }).click();
  await expect(page.getByText("Liquidación anulada.", { exact: true })).toBeVisible();
  await expect(page.getByText("ANULADA", { exact: true })).toBeVisible();
  const voided = await apiSettlement(api, token, id);
  expect(voided).toMatchObject({ status: "void", number });
  expect(voided.voidedAt).not.toBeNull();
  const pending = OwnerPendingDtoSchema.parse(
    envelope(await api.get(`${MANAGEMENT}/owners/${multi.id}/pending?currency=ARS`, { token }))
      .data,
  );
  expect(pending.payments).toHaveLength(2);
  expect(pending.draftSettlementId).toBeNull();
  const pdfVoided = await downloadSettlementPdf(page, smartpropUrl, id, labelOf("multi"));
  expect(pdfVoided.text).toContain("ANULADA");
  // Una anulada no se anula, ni se paga, ni se emite otra vez (409).
  expectFail(await api.post(`${SETTLEMENTS_PATH}/${id}/void`, { token }), 409);
  expectFail(await api.post(`${SETTLEMENTS_PATH}/${id}/issue`, { token }), 409);

  // La nueva liquidacion con los mismos items recibe OTRO numero (el anterior no se reutiliza).
  const again = await uiCreateDraft(page, smartpropUrl, multi.id);
  expect(again).not.toBe(id);
  S.settlements.multi2 = again;
  NUMBERS.multi2 = await uiIssue(page);
  expect(NUMBERS.multi2).toBeGreaterThan(number);
  await page.goto(panelUrl(smartpropUrl, "/liquidaciones"));
  const rows = page.getByRole("row").filter({ hasText: multi.name });
  await expect(rows).toHaveCount(2);
  await expect(rowWith(page, `${labelOf("multi")}`).filter({ hasText: "Anulada" })).toHaveCount(1);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P18 · L18-07 · punitorios al propietario: linea propia, sin honorarios; anular un borrador
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P18 · CO-03c · L18-07 · L18-19 · punitorios para el propietario: linea `Punitorios` de 5.000 sin honorarios, neto 188.300; anular un borrador no deja numero y libera todo", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const lf = person("lf");
  await signIn(page, smartpropUrl, world, A.owner);
  const id = await uiCreateDraft(page, smartpropUrl, lf.id);
  S.settlements.lf = id;

  const dto = await apiSettlement(api, token, id);
  expect(dto.totals).toEqual({
    grossAmount: 19_500_000,
    lateFeeAmount: 500_000,
    feeAmount: 1_170_000,
    expenseAmount: 0,
    carryoverAmount: 0,
    netAmount: 18_830_000,
  });
  expect(dto.lines.map((l) => [l.kind, l.amount]).sort()).toEqual(
    [
      ["collection", 19_500_000],
      ["fee", -1_170_000],
      ["late_fee", 500_000],
    ].sort(),
  );
  const table = page.getByRole("table", { name: lease("lf").address });
  await expect(rowWith(page, "Punitorios").last()).toContainText(fmt(500_000));
  await expect(table.getByRole("row").filter({ hasText: "Honorarios" })).toContainText(
    `-${fmt(1_170_000)}`,
  );
  expect(await pageText(page)).toContain(fmt(18_830_000));

  // Anular un borrador: sin numero, sin PDF y los items vuelven a pendiente.
  const open = page.getByRole("button", { name: "Anular liquidación" });
  await whenHydrated(open);
  await open.click();
  await page.getByRole("dialog").getByRole("button", { name: "Anular", exact: true }).click();
  await expect(page.getByText("Liquidación anulada.", { exact: true })).toBeVisible();
  const voided = await apiSettlement(api, token, id);
  expect(voided).toMatchObject({ status: "void", number: null, hasPdf: false });
  expect(await outboxOf(db, A.id, id)).toHaveLength(0);
  const pending = OwnerPendingDtoSchema.parse(
    envelope(await api.get(`${MANAGEMENT}/owners/${lf.id}/pending?currency=ARS`, { token })).data,
  );
  expect(pending.payments).toHaveLength(1);
  expect(pending.draftSettlementId).toBeNull();
  // Un borrador anulado no tiene PDF (409).
  expectFail(await api.get(`${SETTLEMENTS_PATH}/${id}/pdf`, { token }), 409);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P19 · L18-11 · propietario sin email: aviso en pantalla, sin envio
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P19 · L18-11 · propietario sin email: la pantalla avisa antes y al emitir, no hay trabajo de email ni envio y reenviar se rechaza; el PDF se entrega a mano", async ({
  page,
  api,
  world,
  db,
  worker,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const sinmail = person("sinmail");
  await signIn(page, smartpropUrl, world, A.owner);
  const id = await uiCreateDraft(page, smartpropUrl, sinmail.id);
  S.settlements.sinmail = id;
  const warning =
    "El propietario no tiene email cargado: al emitir no se le envía la liquidación y el PDF se entrega a mano.";
  await expect(page.getByText(warning)).toBeVisible();
  expect((await apiSettlement(api, token, id)).warnings).toContain("owner_without_email");

  const open = page.getByRole("button", { name: "Emitir liquidación" });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText(
      "El propietario no tiene email: no se le envía nada y el PDF se entrega a mano.",
    ),
  ).toBeVisible();
  const mailboxBefore = worker.sentEmails.length;
  await dialog.getByRole("button", { name: "Emitir", exact: true }).click();
  await expect(page.getByText(/^Liquidación \d+ emitida\./)).toBeVisible();
  NUMBERS.sinmail = (await apiSettlement(api, token, id)).number ?? 0;
  expect(NUMBERS.sinmail).toBeGreaterThan(0);

  expect(await outboxOf(db, A.id, id), "no se encola ningun email").toHaveLength(0);
  await worker.runOnce({ tenantIds: [A.id] });
  // La pasada del worker puede mandar los emails de OTRAS liquidaciones pendientes (la de multi2), pero ninguno de esta.
  expect(
    worker.sentEmails.some(
      (email) => email.subject === `Liquidación N° ${String(NUMBERS.sinmail)}`,
    ),
    "ningun email de la liquidacion sin destinatario",
  ).toBe(false);
  expect(worker.sentEmails.length).toBeGreaterThanOrEqual(mailboxBefore);
  expect((await apiSettlement(api, token, id)).emailedAt).toBeNull();

  // Reenviar no tiene a donde: la API responde 422 y la pantalla lo explica; no se encola nada.
  expectFail(await api.post(`${SETTLEMENTS_PATH}/${id}/resend-email`, { token }), 422);
  await page.getByRole("button", { name: "Reenviar email" }).click();
  await expect(
    page.getByText("El propietario no tiene email cargado, así que no hay a dónde reenviar."),
  ).toBeVisible();
  expect(await outboxOf(db, A.id, id)).toHaveLength(0);

  // El PDF esta disponible para entregarlo a mano y la lista dice «Sin enviar».
  const pdf = await downloadSettlementPdf(page, smartpropUrl, id, labelOf("sinmail"));
  expect(pdf.text).toContain(fmt(9_400_000));
  await page.goto(panelUrl(smartpropUrl, "/liquidaciones"));
  await expect(rowWith(page, sinmail.name)).toContainText("Sin enviar");

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// Ayudas de caja y bancos
// ---------------------------------------------------------------------------------------------------------------

const transfersUrl = (base: string): string => panelUrl(base, "/caja/traspasos");

interface UiTransfer {
  kind?: "Entre cajas" | "Depósito en banco";
  fromId: string;
  toId: string;
  /** Centavos. */
  amount: number;
  /** Centavos de honorarios (solo en el retiro de fondos propios). */
  fees?: number;
  reference: string;
}

/** Abre «Nuevo traspaso» o «Retirar fondos propios» y completa el formulario (sin enviarlo). Devuelve el dialogo. */
async function openTransferDialog(
  page: Page,
  base: string,
  mode: "transfer" | "withdrawal",
  t: UiTransfer,
): Promise<Locator> {
  await page.goto(transfersUrl(base));
  await expect(
    page.getByRole("heading", { level: 1, name: "Traspasos entre cajas" }),
  ).toBeVisible();
  const open = page.getByRole("button", {
    name: mode === "transfer" ? "Nuevo traspaso" : "Retirar fondos propios",
    exact: true,
  });
  await whenHydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  if (t.kind) await dialog.getByLabel("Tipo de traspaso").selectOption({ label: t.kind });
  await dialog.getByLabel("Caja de origen").selectOption({ value: t.fromId });
  await dialog.getByLabel("Caja de destino").selectOption({ value: t.toId });
  await dialog.getByLabel("Monto", { exact: true }).fill(inputAmount(t.amount));
  if (t.fees !== undefined) {
    await dialog.getByLabel("De los cuales, honorarios").fill(inputAmount(t.fees));
  }
  await dialog.getByLabel("Referencia").fill(t.reference);
  return dialog;
}

async function apiTransfer(api: Api, token: string, id: string): Promise<CashTransferDto> {
  const list = await api.get(`${TRANSFERS_PATH}?pageSize=100`, { token });
  expect(list.status, JSON.stringify(list.body)).toBe(200);
  const found = (envelope(list).data as { items: unknown[] }).items
    .map((item) => CashTransferDtoSchema.parse(item))
    .find((transfer) => transfer.id === id);
  return req(found, `el traspaso ${id} en la lista`);
}

async function transferByReference(
  api: Api,
  token: string,
  reference: string,
): Promise<CashTransferDto> {
  const list = await api.get(`${TRANSFERS_PATH}?pageSize=100`, { token });
  const found = (envelope(list).data as { items: unknown[] }).items
    .map((item) => CashTransferDtoSchema.parse(item))
    .find((transfer) => transfer.reference === reference);
  return req(found, `el traspaso con referencia ${reference}`);
}

// ---------------------------------------------------------------------------------------------------------------
// P20 · G10 · traspaso entre cajas y deposito en banco (L22-13), con sus rechazos
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P20 · G10 · traspaso entre cajas de terceros por la interfaz: mueve el saldo sin tocar la cobertura; los rechazos (misma caja, otra custodia, sin saldo) no crean nada y el reintento es el mismo traspaso", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const MOVED = 1_000_000;
  const coverageBefore = await apiCoverage(api, token);
  const bank0 = await balanceOf(api, token, "bank3");
  const cash0 = await balanceOf(api, token, "cash3");

  const reference = `TRASPASO-${U}`;
  const dialog = await openTransferDialog(page, smartpropUrl, "transfer", {
    kind: "Entre cajas",
    fromId: account("bank3").id,
    toId: account("cash3").id,
    amount: MOVED,
    reference,
  });
  await dialog.getByRole("button", { name: "Registrar traspaso" }).click();
  await expect(page.getByText("Traspaso registrado.")).toBeVisible();
  const row = rowWith(page, reference);
  await expect(row).toContainText("Entre cajas");
  await expect(row).toContainText(`${account("bank3").name} → ${account("cash3").name}`);
  await expect(row).toContainText(fmt(MOVED));
  await expect(row).toContainText("Vigente");

  const transfer = await transferByReference(api, token, reference);
  S.transfers.between = transfer.id;
  expect(transfer).toMatchObject({
    kind: "between_accounts",
    amount: MOVED,
    feesRecognizedAmount: 0,
    ownFundsAmount: MOVED,
    status: "posted",
  });
  expect(await balanceOf(api, token, "bank3")).toBe(bank0 - MOVED);
  expect(await balanceOf(api, token, "cash3")).toBe(cash0 + MOVED);
  const [tx] = await txsOf(db, A.id, "cash_transfer", transfer.id);
  expect(sumLines(await entriesOf(db, req(tx, "el asiento del traspaso")))).toEqual({
    [sumKey("1.1", "debit")]: MOVED,
    [sumKey("1.2", "credit")]: MOVED,
  });
  const coverageAfter = await apiCoverage(api, token);
  expect(coverageAfter.thirdPartyCash, "mover entre cajas de terceros no cambia la cobertura").toBe(
    coverageBefore.thirdPartyCash,
  );
  expect(coverageAfter.surplus).toBe(coverageBefore.surplus);

  // Un deposito de la caja de efectivo al banco (misma custodia): vuelve la mitad.
  const deposit = await postTransfer(api, token, {
    kind: "deposit",
    fromCashAccountId: account("cash3").id,
    toCashAccountId: account("bank3").id,
    amount: 400_000,
    occurredOn: TODAY,
    reference: `DEPOSITO-${U}`,
  });
  expect(deposit.status, JSON.stringify(deposit.body)).toBe(201);
  expect(await balanceOf(api, token, "cash3")).toBe(cash0 + MOVED - 400_000);

  // Rechazos: no crean traspaso ni asiento.
  const transfersBefore = await db.count(`SELECT 1 FROM "CashTransfer" WHERE "tenantId" = $1`, [
    A.id,
  ]);
  const ledgerBefore = (await ledgerTotals(db, A.id)).transactions;
  const body = {
    kind: "between_accounts",
    fromCashAccountId: account("bank3").id,
    toCashAccountId: account("cash3").id,
    amount: 100_000,
    occurredOn: TODAY,
  };
  expectFail(
    await postTransfer(api, token, { ...body, toCashAccountId: account("bank3").id }),
    422,
    "VALIDATION_ERROR",
  );
  expectFail(
    await postTransfer(api, token, { ...body, toCashAccountId: account("bankOwn").id }),
    422,
  );
  expectFail(await postTransfer(api, token, { ...body, kind: "deposit" }), 422);
  expectFail(
    await postTransfer(api, token, {
      ...body,
      fromCashAccountId: account("cash3").id,
      toCashAccountId: account("bank3").id,
      amount: cash0 + MOVED + 1_000_000_000,
    }),
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );
  expectFail(await postTransfer(api, token, { ...body, amount: 0 }), 422, "VALIDATION_ERROR");
  expectFail(await postTransfer(api, token, body, null), 422, "VALIDATION_ERROR");
  expectFail(
    await postTransfer(api, token, { ...body, toCashAccountId: req(S.c, "C").accountId }),
    404,
  );
  expect(await db.count(`SELECT 1 FROM "CashTransfer" WHERE "tenantId" = $1`, [A.id])).toBe(
    transfersBefore,
  );
  expect((await ledgerTotals(db, A.id)).transactions).toBe(ledgerBefore);

  // El reintento con la misma clave es el mismo traspaso (200); con otro cuerpo, 409.
  const key = newKey();
  const first = await postTransfer(api, token, { ...body, reference: `DOBLE-${U}` }, key);
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  const repeated = await postTransfer(api, token, { ...body, reference: `DOBLE-${U}` }, key);
  expect(repeated.status, JSON.stringify(repeated.body)).toBe(200);
  expect(CashTransferDtoSchema.parse(envelope(repeated).data).id).toBe(
    CashTransferDtoSchema.parse(envelope(first).data).id,
  );
  expectFail(await postTransfer(api, token, { ...body, amount: 200_000 }, key), 409);
  expect(await db.count(`SELECT 1 FROM "CashTransfer" WHERE "tenantId" = $1`, [A.id])).toBe(
    transfersBefore + 1,
  );

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P21 · CO-04 · L18-22, FUN-24 · retiro de honorarios a la cuenta operativa (asiento E)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P21 · CO-04 · CO-03 · L18-22 · retiro de honorarios por la interfaz (solo el dueño): asiento E de 30.000, los honorarios por retirar bajan 30.000, entran a 4.1 y la cobertura sigue intacta", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const before = await apiCoverage(api, token);
  const bank0 = await balanceOf(api, token, "bank3");
  const own0 = await balanceOf(api, token, "bankOwn");
  const income0 = (await ledgerBalance(db, A.id, { code: "4.1" })).net;
  expect(before.feesToWithdraw).toBeGreaterThanOrEqual(CO04.fees);

  const reference = `RETIRO-${U}`;
  const dialog = await openTransferDialog(page, smartpropUrl, "withdrawal", {
    fromId: account("bank3").id,
    toId: account("bankOwn").id,
    amount: CO04.fees,
    fees: CO04.fees,
    reference,
  });
  // La ayuda del formulario muestra lo retirable (los mismos numeros que la API).
  const advice = dialog.getByRole("region", { name: "Lo que podés retirar en ARS" });
  await expect(advice).toContainText(fmt(before.withdrawable));
  await expect(advice).toContainText(fmt(before.feesToWithdraw));
  await dialog.getByRole("button", { name: "Registrar retiro" }).click();
  await expect(
    page.getByText("Retiro registrado. Los honorarios retirados ya figuran como ingreso."),
  ).toBeVisible();
  const row = rowWith(page, reference);
  await expect(row).toContainText("Retiro de fondos propios");
  await expect(row).toContainText(`Honorarios: ${fmt(CO04.fees)}`);

  const transfer = await transferByReference(api, token, reference);
  S.transfers.withdrawal = transfer.id;
  expect(transfer).toMatchObject({
    kind: "own_funds_withdrawal",
    amount: CO04.fees,
    feesRecognizedAmount: CO04.fees,
    ownFundsAmount: 0,
  });
  // Asiento E de CO-04: Debe banco operativo, Haber banco de terceros, Debe 2.7, Haber 4.1.
  const [tx] = await txsOf(db, A.id, "cash_transfer", transfer.id);
  expect(sumLines(await entriesOf(db, req(tx, "el asiento E")))).toEqual({
    [sumKey("1.3", "debit")]: CO04.fees,
    [sumKey("1.2", "credit")]: CO04.fees,
    [sumKey("2.7", "debit")]: CO04.fees,
    [sumKey("4.1", "credit")]: CO04.fees,
  });
  expect(await balanceOf(api, token, "bank3")).toBe(bank0 - CO04.fees);
  expect(await balanceOf(api, token, "bankOwn")).toBe(own0 + CO04.fees);
  expect((await ledgerBalance(db, A.id, { code: "4.1" })).net, "4.1 es de saldo acreedor").toBe(
    income0 - CO04.fees,
  );
  const after = await apiCoverage(api, token);
  expect(after.covered).toBe(true);
  expect(after.feesToWithdraw).toBe(before.feesToWithdraw - CO04.fees);
  expect(after.surplus, "la cobertura de terceros queda intacta").toBe(before.surplus);

  // L18-24 (CO-03) · retiro de los punitorios de la inmobiliaria: son fondos propios ya reconocidos en 4.4, asi que es solo un
  // traspaso de caja (sin honorarios): no toca 2.7 ni 4.1.
  const OWN = 500_000;
  expect(after.ownFundsInCash).toBeGreaterThanOrEqual(OWN);
  const income1 = (await ledgerBalance(db, A.id, { code: "4.1" })).net;
  const fees1 = (await ledgerBalance(db, A.id, { code: "2.7" })).net;
  const ownRef = `PUNITORIOS-${U}`;
  const ownDialog = await openTransferDialog(page, smartpropUrl, "withdrawal", {
    fromId: account("bank3").id,
    toId: account("bankOwn").id,
    amount: OWN,
    fees: 0,
    reference: ownRef,
  });
  await ownDialog.getByRole("button", { name: "Registrar retiro" }).click();
  // Solo fondos propios (sin honorarios): el aviso no dice que los honorarios pasan a ser ingreso.
  await expect(
    page.getByText(
      "Retiro registrado. Eran fondos propios ya reconocidos (punitorios, intereses): no suman ingresos nuevos.",
    ),
  ).toBeVisible();
  const ownRow = rowWith(page, ownRef);
  await expect(ownRow).toContainText(`Honorarios: ${fmt(0)}`);
  await expect(ownRow).toContainText(`Fondos propios: ${fmt(OWN)}`);
  const own = await transferByReference(api, token, ownRef);
  expect(own).toMatchObject({ amount: OWN, feesRecognizedAmount: 0, ownFundsAmount: OWN });
  const [ownTx] = await txsOf(db, A.id, "cash_transfer", own.id);
  expect(sumLines(await entriesOf(db, req(ownTx, "el asiento del retiro")))).toEqual({
    [sumKey("1.3", "debit")]: OWN,
    [sumKey("1.2", "credit")]: OWN,
  });
  expect((await ledgerBalance(db, A.id, { code: "4.1" })).net).toBe(income1);
  expect((await ledgerBalance(db, A.id, { code: "2.7" })).net).toBe(fees1);
  const last = await apiCoverage(api, token);
  expect(last.ownFundsInCash).toBe(after.ownFundsInCash - OWN);
  expect(last.feesToWithdraw).toBe(after.feesToWithdraw);
  expect(last.covered).toBe(true);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

test("E2E-14f · P22 · O-61 · L18-23 · un retiro que dejaria sin cobertura a los terceros (por monto o por honorarios) se rechaza con 409 y con el maximo retirable; un faltante de cobertura bloquea todo retiro", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const coverage = await apiCoverage(api, token);
  const max = coverage.withdrawable;
  expect(max).toBeGreaterThan(0);
  const transfersBefore = await db.count(`SELECT 1 FROM "CashTransfer" WHERE "tenantId" = $1`, [
    A.id,
  ]);
  const ledgerBefore = (await ledgerTotals(db, A.id)).transactions;

  // Por la interfaz: un centavo mas de lo retirable. La ayuda lo avisa y la API lo rechaza con el maximo.
  const dialog = await openTransferDialog(page, smartpropUrl, "withdrawal", {
    fromId: account("bank3").id,
    toId: account("bankOwn").id,
    amount: max + 1,
    fees: 0,
    reference: `EXCESO-${U}`,
  });
  await expect(
    dialog.getByText(`El retiro supera lo retirable (${fmt(max)}).`, { exact: false }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Registrar retiro" }).click();
  await expect(
    dialog.getByText(
      `No se registró el retiro: dejaría sin cobertura a los terceros. Hoy podés retirar hasta ${fmt(max)}.`,
    ),
  ).toBeVisible();
  await expect(rowWith(page, `EXCESO-${U}`)).toHaveCount(0);

  // Por la API: el exceso de monto, el exceso de honorarios y el retiro desde una caja propia (custodia) se rechazan.
  const withdrawal = {
    kind: "own_funds_withdrawal",
    fromCashAccountId: account("bank3").id,
    toCashAccountId: account("bankOwn").id,
    occurredOn: TODAY,
  };
  expectFail(
    await postTransfer(api, token, { ...withdrawal, amount: max + 1, feesRecognizedAmount: 0 }),
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );
  expectFail(
    await postTransfer(api, token, {
      ...withdrawal,
      amount: coverage.feesToWithdraw + 1,
      feesRecognizedAmount: coverage.feesToWithdraw + 1,
    }),
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );
  expectFail(
    await postTransfer(api, token, {
      ...withdrawal,
      fromCashAccountId: account("bankOwn").id,
      toCashAccountId: account("bank3").id,
      amount: 1,
      feesRecognizedAmount: 0,
    }),
    422,
  );

  // Un retiro dentro de lo retirable SI se puede: un centavo de honorarios (el de fondos propios no hay: el excedente es cero).
  const ok = await postTransfer(api, token, {
    ...withdrawal,
    amount: 1,
    feesRecognizedAmount: 1,
    reference: `UNCENTAVO-${U}`,
  });
  expect(ok.status, JSON.stringify(ok.body)).toBe(201);

  // Un faltante de cobertura (un gasto sin cobertura de terceros) bloquea todo retiro, tambien el de honorarios.
  const surplus = (await apiCoverage(api, token)).surplus;
  const shortfall = 100_000;
  const deficit = await postExpense(api, token, {
    chargedTo: "owner",
    propertyId: req(S.leases.nada, "el inmueble de nada").propertyId,
    supplierId: person("plomero").id,
    category: "repair",
    description: `Faltante ${U}`,
    amount: surplus + shortfall,
    currency: "ARS",
    incurredOn: DAY12,
  });
  expect(deficit.status, JSON.stringify(deficit.body)).toBe(201);
  const deficitId = ExpenseDtoSchema.parse(envelope(deficit).data).id;
  const short = await apiCoverage(api, token);
  expect(short.covered).toBe(false);
  expect(short.deficit, "faltan 1.000: lo que el gasto supera al excedente").toBe(shortfall);
  expect(short.withdrawable).toBe(0);
  await page.goto(panelUrl(smartpropUrl, "/caja/cobertura"));
  await expect(
    page.getByRole("heading", { level: 1, name: "Cobertura de fondos de terceros" }),
  ).toBeVisible();
  await expect(page.getByText("Con déficit").first()).toBeVisible();
  await expect(page.getByText("Faltan fondos de terceros")).toBeVisible();
  expectFail(
    await postTransfer(api, token, {
      ...withdrawal,
      amount: 1,
      feesRecognizedAmount: 1,
    }),
    409,
    "INSUFFICIENT_THIRD_PARTY_FUNDS",
  );
  // Anular el gasto devuelve la cobertura.
  const voided = await api.post(`${EXPENSES_PATH}/${deficitId}/void`, {
    token,
    data: { reasonCode: "entered_in_error" },
  });
  expect(voided.status, JSON.stringify(voided.body)).toBe(200);
  expect((await apiCoverage(api, token)).covered).toBe(true);

  // Solo quedo el retiro de un centavo: ni el exceso ni el faltante crearon nada mas.
  expect(await db.count(`SELECT 1 FROM "CashTransfer" WHERE "tenantId" = $1`, [A.id])).toBe(
    transfersBefore + 1,
  );
  expect((await ledgerTotals(db, A.id)).transactions).toBeGreaterThan(ledgerBefore);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P23 · G10 · vista de cobertura de terceros
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P23 · G10 · INV-07 · la vista de cobertura muestra las cajas de terceros, lo que se debe a terceros, el excedente y lo retirable: los mismos numeros que la API", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const coverage = await apiCoverage(api, token);
  expect(coverage.covered).toBe(true);

  await page.goto(panelUrl(smartpropUrl, "/caja/cobertura"));
  await expect(
    page.getByRole("heading", { level: 1, name: "Cobertura de fondos de terceros" }),
  ).toBeVisible();
  await expect(page.getByText("Cubierto", { exact: true }).first()).toBeVisible();
  // La API de arriba es la de ARS: el aviso es el de SU region. Con cajas o pasivos en USD (otros E2E-14 corren antes en la
  // cadena y dejan movimientos en USD en A) la pantalla trae una region por moneda con el mismo texto.
  await expect(
    page
      .getByRole("region", { name: "Cobertura en ARS" })
      .getByText("Los fondos de terceros alcanzan para cubrir todo lo que debés."),
  ).toBeVisible();
  const text = await pageText(page);
  for (const [label, amount] of [
    ["fondos en cajas de terceros", coverage.thirdPartyCash],
    ["lo que se debe a terceros", coverage.liabilitiesTotal],
    ["excedente", coverage.surplus],
    ["honorarios por retirar", coverage.feesToWithdraw],
    ["retirable", coverage.withdrawable],
    ...coverage.liabilities.map((l) => [`pasivo ${l.code}`, l.amount] as const),
    ...coverage.cashAccounts.map((c) => [`caja ${c.name}`, c.balance] as const),
  ] as const) {
    expect(text, `la cobertura muestra ${label}: ${fmt(amount)}`).toContain(fmt(amount));
  }
  for (const label of [
    "Propietarios a pagar",
    "Honorarios por retirar",
    "Depósitos en garantía",
    "Proveedores a pagar",
  ]) {
    expect(text).toContain(label);
  }
  // Las cajas PROPIAS no son parte de la cobertura.
  expect(text).not.toContain(account("bankOwn").name);
  expect(text).toContain(account("bank3").name);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P24 · L22-11, L22-13 · reversa de un traspaso y de un gasto pagado, encadenadas
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P24 · L22-11 · L22-13 · L19-16 · revertir el fondeo se rechaza (409) mientras la caja destino no tenga el dinero; anular el gasto pagado devuelve primero el pago y despues el reconocimiento; entonces la reversa del traspaso sale", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const adminToken = await loginAs(api, world, req(A.admin, "el admin de A"));
  const FUNDING = 1_500_000;
  const AGENCY = 800_000;
  const funding = transferId("funding");
  const agency = expenseId("agency");
  const reference = `FONDEO-${U}`;
  await signIn(page, smartpropUrl, world, A.owner);
  expect(await balanceOf(api, token, "cashOwn")).toBe(FUNDING - AGENCY);

  // El admin no revierte traspasos (solo el dueño): 403 y la pantalla del admin no ofrece el boton ni el retiro.
  expectFail(
    await api.post(`${TRANSFERS_PATH}/${funding}/reverse`, {
      token: adminToken,
      data: { reasonCode: "entered_in_error" },
    }),
    403,
    "FORBIDDEN",
  );

  // El fondeo se pago en parte con el gasto de la inmobiliaria: la caja destino ya no tiene los 15.000 -> 409 y no cambia nada.
  await page.goto(transfersUrl(smartpropUrl));
  let row = rowWith(page, reference);
  await expect(row).toContainText("Vigente");
  const reverseButton = row.getByRole("button", { name: /^Revertir el traspaso del/ });
  await whenHydrated(reverseButton);
  await reverseButton.click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Revertir el traspaso" })).toBeVisible();
  await dialog.getByRole("button", { name: "Revertir traspaso" }).click();
  await expect(dialog.getByText("Elegí el motivo.")).toBeVisible();
  await dialog.getByLabel("Motivo").selectOption({ label: "Se cargó por error" });
  await dialog.getByRole("button", { name: "Revertir traspaso" }).click();
  await expect(
    dialog.getByText(
      "No se pudo revertir: la caja de destino ya no tiene ese dinero o la reversa dejaría sin cobertura a los terceros. Solo el dueño puede revertir con déficit.",
    ),
  ).toBeVisible();
  expect((await apiTransfer(api, token, funding)).status).toBe("posted");
  expect(await balanceOf(api, token, "cashOwn")).toBe(FUNDING - AGENCY);
  await dialog.getByRole("button", { name: "Cancelar" }).click();

  // Anular el gasto pagado (L19-16): primero la reversa del pago, despues la del reconocimiento (dos reversas encadenadas).
  await page.goto(`${panelUrl(smartpropUrl, "/gastos")}/${agency}`);
  const open = page.getByRole("button", { name: "Anular", exact: true });
  await whenHydrated(open);
  await open.click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Motivo").selectOption({ label: "Se cargó por error" });
  await dialog.getByRole("button", { name: "Anular gasto" }).click();
  await expect(page.getByText("Este gasto está anulado: no se descuenta a nadie")).toBeVisible();
  const [register] = await txsOf(db, A.id, "expense_register", agency);
  const [paid] = await txsOf(db, A.id, "expense_payment", agency);
  const payReversal = await reversalsOf(db, A.id, req(paid, "el pago"));
  const registerReversal = await reversalsOf(db, A.id, req(register, "el reconocimiento"));
  expect(payReversal).toHaveLength(1);
  expect(registerReversal).toHaveLength(1);
  expect(sumLines(await entriesOf(db, req(payReversal[0], "la reversa del pago")))).toEqual({
    [sumKey("2.4", "credit", { personId: person("plomero").id })]: AGENCY,
    [sumKey("1.1", "debit")]: AGENCY,
  });
  expect(
    sumLines(await entriesOf(db, req(registerReversal[0], "la reversa del reconocimiento"))),
  ).toEqual({
    [sumKey("5.2", "credit")]: AGENCY,
    [sumKey("2.4", "debit", { personId: person("plomero").id })]: AGENCY,
  });
  expect(await balanceOf(api, token, "cashOwn"), "la plata vuelve a la caja propia").toBe(FUNDING);
  expect((await apiExpense(api, token, agency)).status).toBe("void");

  // Ahora si: revertir el fondeo (retiro de fondos propios con honorarios). Los honorarios vuelven a quedar por retirar.
  const coverageBefore = await apiCoverage(api, token);
  await page.goto(transfersUrl(smartpropUrl));
  row = rowWith(page, reference);
  await whenHydrated(row.getByRole("button", { name: /^Revertir el traspaso del/ }));
  await row.getByRole("button", { name: /^Revertir el traspaso del/ }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Motivo").selectOption({ label: "Se cargó por error" });
  await dialog.getByRole("button", { name: "Revertir traspaso" }).click();
  await expect(page.getByText("Traspaso revertido.")).toBeVisible();
  const reversed = await apiTransfer(api, token, funding);
  expect(reversed.status).toBe("reversed");
  expect(reversed.reversedAt).not.toBeNull();
  await expect(rowWith(page, reference)).toContainText("Revertido");
  expect(await balanceOf(api, token, "cashOwn")).toBe(0);
  const coverageAfter = await apiCoverage(api, token);
  expect(coverageAfter.feesToWithdraw - coverageBefore.feesToWithdraw).toBe(FUNDING);
  const [fundingTx] = await txsOf(db, A.id, "cash_transfer", funding);
  const [reversal] = await reversalsOf(db, A.id, req(fundingTx, "el asiento del fondeo"));
  expect(sumLines(await entriesOf(db, req(reversal, "la reversa del fondeo")))).toEqual({
    [sumKey("1.1", "credit")]: FUNDING,
    [sumKey("1.2", "debit")]: FUNDING,
    [sumKey("2.7", "credit")]: FUNDING,
    [sumKey("4.1", "debit")]: FUNDING,
  });

  // Repetir con el mismo motivo es la misma reversa (200); con otro motivo, 409; sin motivo, 422.
  const same = await api.post(`${TRANSFERS_PATH}/${funding}/reverse`, {
    token,
    data: { reasonCode: "entered_in_error" },
  });
  expect(same.status, JSON.stringify(same.body)).toBe(200);
  expect(await reversalsOf(db, A.id, req(fundingTx, "el asiento del fondeo"))).toHaveLength(1);
  expectFail(
    await api.post(`${TRANSFERS_PATH}/${funding}/reverse`, {
      token,
      data: { reasonCode: "duplicate" },
    }),
    409,
  );
  expectFail(await api.post(`${TRANSFERS_PATH}/${funding}/reverse`, { token, data: {} }), 422);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P25 · roles · el admin no retira fondos ni revierte traspasos; el agente no entra a nada de GM5
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P25 · O-46 · O-47 · L18-25 · L19-18 · roles: el admin traspasa pero no retira fondos propios ni revierte; el agente no ve gastos, liquidaciones, caja ni reportes (403 y pantalla sin acceso)", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const admin = await loginAs(api, world, req(A.admin, "el admin de A"));
  const agent = await loginAs(api, world, req(A.agent, "el agente de A"));
  const c = req(S.c, "C");

  // --- Admin · API.
  expectFail(
    await postTransfer(api, admin, {
      kind: "own_funds_withdrawal",
      fromCashAccountId: account("bank3").id,
      toCashAccountId: account("bankOwn").id,
      amount: 1,
      feesRecognizedAmount: 0,
      occurredOn: TODAY,
    }),
    403,
    "FORBIDDEN",
  );
  const adminTransfer = await postTransfer(api, admin, {
    kind: "between_accounts",
    fromCashAccountId: account("bank3").id,
    toCashAccountId: account("cash3").id,
    amount: 10_000,
    occurredOn: TODAY,
    reference: `ADMIN-${U}`,
  });
  expect(adminTransfer.status, JSON.stringify(adminTransfer.body)).toBe(201);
  // El admin si ve cobertura, gastos, liquidaciones y reportes.
  for (const path of [
    COVERAGE_PATH,
    EXPENSES_PATH,
    SETTLEMENTS_PATH,
    `${REPORTS_PATH}/active-contracts`,
    TRANSFERS_PATH,
  ]) {
    const result = await api.get(path, { token: admin });
    expect(result.status, `${path}: ${JSON.stringify(result.body)}`).toBe(200);
  }
  // --- Admin · pantalla: sin «Retirar fondos propios» y sin columna de acciones.
  await signIn(page, smartpropUrl, world, req(A.admin, "el admin de A"));
  await page.goto(transfersUrl(smartpropUrl));
  await expect(page.getByRole("button", { name: "Nuevo traspaso", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retirar fondos propios" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Revertir el traspaso/ })).toHaveCount(0);
  await expect(
    page.getByText("El retiro de fondos propios y la reversa de traspasos son solo del dueño."),
  ).toBeVisible();

  // --- Agente · API: el mismo 403 en todo GM5 (el id propio, ajeno o inexistente da igual).
  const nil = NIL_UUID;
  const calls: Array<[string, ApiResult]> = [
    ["GET /expenses", await api.get(EXPENSES_PATH, { token: agent })],
    ["GET /expenses/:id", await api.get(`${EXPENSES_PATH}/${expenseId("co04")}`, { token: agent })],
    ["GET /expenses/:id ajeno", await api.get(`${EXPENSES_PATH}/${c.expenseId}`, { token: agent })],
    ["GET /expenses/:id inexistente", await api.get(`${EXPENSES_PATH}/${nil}`, { token: agent })],
    [
      "POST /expenses",
      await postExpense(api, agent, {
        chargedTo: "agency",
        category: "other",
        description: `Agente ${U}`,
        amount: 1000,
        currency: "ARS",
        incurredOn: DAY12,
      }),
    ],
    [
      "POST /expenses/:id/pay",
      await api.post(`${EXPENSES_PATH}/${expenseId("co04")}/pay`, {
        token: agent,
        data: { cashAccountId: account("bank3").id, paidOn: TODAY },
        headers: { "idempotency-key": newKey() },
      }),
    ],
    [
      "POST /expenses/:id/void",
      await api.post(`${EXPENSES_PATH}/${expenseId("co04")}/void`, {
        token: agent,
        data: { reasonCode: "duplicate" },
      }),
    ],
    ["GET /settlements", await api.get(SETTLEMENTS_PATH, { token: agent })],
    [
      "GET /settlements/:id",
      await api.get(`${SETTLEMENTS_PATH}/${settlementId("garcia")}`, { token: agent }),
    ],
    [
      "POST /settlements",
      await api.post(SETTLEMENTS_PATH, {
        token: agent,
        data: { ownerPersonId: person("garcia").id, currency: "ARS", cutoffDate: TODAY },
      }),
    ],
    [
      "POST /settlements/:id/issue",
      await api.post(`${SETTLEMENTS_PATH}/${settlementId("multi2")}/issue`, { token: agent }),
    ],
    [
      "POST /settlements/:id/pay",
      await api.post(`${SETTLEMENTS_PATH}/${settlementId("garcia")}/pay`, {
        token: agent,
        data: { cashAccountId: account("bank3").id, paidOn: TODAY },
        headers: { "idempotency-key": newKey() },
      }),
    ],
    [
      "POST /settlements/:id/reverse-payment",
      await api.post(`${SETTLEMENTS_PATH}/${settlementId("garcia")}/reverse-payment`, {
        token: agent,
        data: { reasonCode: "duplicate" },
      }),
    ],
    [
      "GET /settlements/:id/pdf",
      await api.get(`${SETTLEMENTS_PATH}/${settlementId("garcia")}/pdf`, { token: agent }),
    ],
    [
      "GET /owners/:id/pending",
      await api.get(`${MANAGEMENT}/owners/${person("garcia").id}/pending?currency=ARS`, {
        token: agent,
      }),
    ],
    ["GET /cash/transfers", await api.get(TRANSFERS_PATH, { token: agent })],
    ["GET /cash/coverage", await api.get(COVERAGE_PATH, { token: agent })],
    [
      "POST /cash/transfers",
      await postTransfer(api, agent, {
        kind: "between_accounts",
        fromCashAccountId: account("bank3").id,
        toCashAccountId: account("cash3").id,
        amount: 1,
        occurredOn: TODAY,
      }),
    ],
    [
      "POST /cash/transfers/:id/reverse",
      await api.post(`${TRANSFERS_PATH}/${transferId("funding")}/reverse`, {
        token: agent,
        data: { reasonCode: "duplicate" },
      }),
    ],
    ["GET /reports/delinquency", await api.get(`${REPORTS_PATH}/delinquency`, { token: agent })],
    [
      "GET /reports/active-contracts",
      await api.get(`${REPORTS_PATH}/active-contracts`, { token: agent }),
    ],
    [
      "GET /reports/ledger.csv",
      await api.get(`${REPORTS_PATH}/ledger.csv?from=${PM1}&to=${TODAY}`, { token: agent }),
    ],
  ];
  for (const [label, result] of calls) {
    expect(result.status, `${label}: ${JSON.stringify(result.body)}`).toBe(403);
  }
  // --- Agente · pantalla: ni gastos ni liquidaciones ni traspasos ni reportes.
  await switchUser(page, smartpropUrl, world, req(A.agent, "el agente de A"));
  for (const path of [
    "/gastos",
    "/gastos/nuevo",
    "/liquidaciones",
    "/caja/traspasos",
    "/caja/cobertura",
    "/reportes",
  ]) {
    await page.goto(panelUrl(smartpropUrl, path));
    await expect(
      page.getByRole("heading", { level: 1, name: "No tenés permiso para ver esta pantalla" }),
      `el agente en ${path}`,
    ).toBeVisible();
  }

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// Ayudas de reportes (G13)
// ---------------------------------------------------------------------------------------------------------------

const reportUrl = (base: string, query: string): string =>
  panelUrl(base, `/reportes${query ? `?${query}` : ""}`);

/** Un CSV (RFC 4180): filas de celdas, sin la marca de orden de bytes. Comillas dobles escapadas; `CRLF` entre filas. */
function parseCsv(raw: string): string[][] {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** `1234.56` -> `123456` (el CSV escribe importes decimales con punto). */
const centsOfCsv = (value: string): number => {
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(value);
  if (!match) throw new Error(`Importe de CSV invalido: ${value}`);
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 100 + Number(match[3]));
};

/** Baja un CSV con el navegador (clic en el enlace o el boton) y devuelve su nombre y su texto. */
async function downloadCsv(
  page: Page,
  trigger: Locator,
): Promise<{ name: string; raw: string; rows: string[][] }> {
  const [download] = await Promise.all([page.waitForEvent("download"), trigger.click()]);
  const file = await download.path();
  const raw = readFileSync(file, "utf8");
  return { name: download.suggestedFilename(), raw, rows: parseCsv(raw) };
}

const reportCall = (api: Api, token: string, path: string): Promise<ApiResult> =>
  api.get(`${REPORTS_PATH}/${path}`, { token });

test("E2E-14f · P25b · L18-25 · el agente en «Nueva liquidación»: la pantalla le dice que no tiene permiso, como el resto de G8, G9, G10 y G13", async ({
  page,
  world,
  smartpropUrl,
}) => {
  // Esperado (L18-25: ninguna ruta de liquidaciones admite al agente; las demas pantallas de GM5 muestran «No tenés permiso»): lo
  // mismo aca. Obtenido: se muestra el formulario con la lista de propietarios y recien al pedir lo pendiente responde la API 403.
  await signIn(page, smartpropUrl, world, req(world.tenants.A.agent, "el agente de A"));
  await page.goto(panelUrl(smartpropUrl, "/liquidaciones/nueva"));
  await expect(
    page.getByRole("heading", { level: 1, name: "No tenés permiso para ver esta pantalla" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver lo pendiente" })).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------------------------
// P26 · G13 · morosidad: pantalla, filtros y CSV (con neutralizacion de formulas)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P26 · G13 · FUN-31 · SEC-32 · morosidad: la fila del contrato en mora al centavo, los filtros por dias y por fecha, y el CSV (todo el reporte) con el nombre `=...` neutralizado", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const mora = lease("mora");
  const lesseeName = `=SUMA(1+1)${U}`;
  await signIn(page, smartpropUrl, world, A.owner);

  // Lo que se debe: las cuotas emitidas e impagas con vencimiento anterior a hoy (de a 10.000.000, sin punitorios).
  const installments = await installmentCollections(db, mora.id);
  const overdue = installments.filter(
    (i) => (i.status === "issued" || i.status === "partial") && i.dueDate < TODAY,
  );
  expect(overdue.length).toBeGreaterThanOrEqual(1);
  const oldest = overdue.map((i) => i.dueDate).sort()[0]!;
  expect(oldest).toBe(dayOf(PM1, 5));
  const capital = overdue.length * 10_000_000;

  const api1 = await reportCall(api, token, "delinquency?pageSize=100");
  expect(api1.status, JSON.stringify(api1.body)).toBe(200);
  const report = DelinquencyReportDtoSchema.parse(envelope(api1).data);
  const row = req(
    report.items.find((r) => r.contractId === mora.id),
    "la fila de la morosidad del contrato",
  );
  expect(row).toMatchObject({
    contractNumber: mora.number,
    lessee: { name: lesseeName },
    currency: "ARS",
    oldestDueDate: oldest,
    daysOverdue: daysBetween(oldest, report.asOf),
    overdueInstallments: overdue.length,
    capitalOverdue: capital,
    lateFeeAccrued: 0,
    totalDue: capital,
    lastPaymentOn: null,
  });
  // El dia lo fija el servidor: una corrida lenta puede cruzar la medianoche de la zona de A entre que arranca y esta prueba.
  expect([TODAY, addDays(TODAY, 1)]).toContain(report.asOf);
  // Un contrato al dia (su unica cuota vencida esta paga) no aparece.
  expect(
    report.items.some((r) => r.contractId === lease("sinmail").id && r.overdueInstallments > 1),
  ).toBe(false);
  const ars = req(
    report.totals.find((t) => t.currency === "ARS"),
    "el total en ARS",
  );
  // El universo del total en ARS son las filas en ARS: los E2E-14 anteriores dejan en A morosos en otras monedas y en ARS que no son de
  // esta prueba. `pageSize=100` trae todo el reporte (si no, `report.total` supera a las filas y el cotejo de abajo no seria entre iguales).
  expect(report.items.length, "el reporte entero entra en una pagina").toBe(report.total);
  const arsItems = report.items.filter((r) => r.currency === "ARS");
  expect(ars.contracts).toBe(arsItems.length);
  expect(ars.totalDue).toBe(arsItems.reduce((sum, r) => sum + r.totalDue, 0));

  // La pantalla: la fila con el nombre tal cual (sin neutralizar: la neutralizacion es del CSV) y los totales por moneda.
  await page.goto(reportUrl(smartpropUrl, "reporte=morosidad"));
  await expect(page.getByRole("heading", { level: 1, name: "Reportes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Morosidad", level: 2 })).toBeVisible();
  await expect(page.getByText(`Reporte al ${dmy(report.asOf)}`)).toBeVisible();
  const ui = rowWith(page, lesseeName);
  await expect(ui).toContainText(`Contrato ${String(mora.number)}`);
  await expect(ui).toContainText(mora.address);
  await expect(ui).toContainText(fmt(capital));
  await expect(ui).toContainText(String(row.daysOverdue));
  await expect(ui).toContainText("Nunca cobró");
  const totals = await pageText(page);
  expect(totals).toContain(`${fmt(ars.capitalOverdue)}`);
  expect(totals).toContain(`${fmt(ars.totalDue)}`);

  // Filtros: mas dias de atraso que los del contrato lo saca; una fecha anterior al vencimiento tambien.
  await page.goto(reportUrl(smartpropUrl, `reporte=morosidad&dias=${String(row.daysOverdue + 1)}`));
  await expect(rowWith(page, lesseeName)).toHaveCount(0);
  await page.goto(reportUrl(smartpropUrl, `reporte=morosidad&fecha=${dayOf(PM1, 4)}`));
  await expect(rowWith(page, lesseeName)).toHaveCount(0);
  await page.goto(reportUrl(smartpropUrl, `reporte=morosidad&fecha=${dayOf(PM1, 6)}`));
  await expect(rowWith(page, lesseeName)).toContainText(fmt(10_000_000));
  // En dolares no hay morosos DE ESTA PRUEBA (los de otros E2E-14, si hay, son de la API: la pantalla muestra exactamente esos).
  await page.goto(reportUrl(smartpropUrl, "reporte=morosidad&moneda=USD"));
  await expect(rowWith(page, lesseeName)).toHaveCount(0);
  if (report.items.some((r) => r.currency === "USD")) {
    await expect(page.getByText("No hay resultados con esos filtros")).toHaveCount(0);
  } else {
    await expect(page.getByText("No hay resultados con esos filtros")).toBeVisible();
  }

  // CSV: todo el reporte (no solo la pagina), con BOM, encabezados y la celda del inquilino neutralizada (SEC-32).
  await page.goto(reportUrl(smartpropUrl, "reporte=morosidad"));
  const csv = await downloadCsv(
    page,
    page.getByRole("link", { name: "Descargar Morosidad en CSV" }),
  );
  expect(csv.name).toBe("morosidad.csv");
  expect(csv.raw.startsWith("﻿")).toBe(true);
  expect(csv.rows[0]).toEqual([
    "contrato",
    "inmueble",
    "inquilino",
    "moneda",
    "vencimiento_mas_antiguo",
    "dias_de_atraso",
    "cuotas_vencidas",
    "capital",
    "punitorios",
    "total",
    "ultimo_cobro",
  ]);
  expect(csv.rows.length - 1, "una fila por contrato moroso").toBe(report.total);
  const csvRow = req(
    csv.rows.find((r) => r[0] === String(mora.number)),
    "la fila del contrato en el CSV",
  );
  expect(csvRow[2], "el nombre `=...` va con una comilla simple delante").toBe(`'${lesseeName}`);
  expect(csvRow.slice(3)).toEqual([
    "ARS",
    oldest,
    String(row.daysOverdue),
    String(overdue.length),
    `${String(capital / 100)}.00`,
    "0.00",
    `${String(capital / 100)}.00`,
    "",
  ]);
  for (const cells of csv.rows.slice(1)) {
    for (const cell of [cells[1]!, cells[2]!]) {
      expect(/^[=+\-@\t\r]/.test(cell), `la celda «${cell}» no empieza como una formula`).toBe(
        false,
      );
    }
  }
  expect(csv.raw).not.toMatch(/(^|,)=SUMA/m);

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P27 · G13 · contratos vigentes
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P27 · G13 · FUN-31 · contratos vigentes: la fila de CO-04 con sus dos propietarios y su alquiler, los totales por moneda y el CSV", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const co04 = lease("co04");
  await signIn(page, smartpropUrl, world, A.owner);

  const result = await reportCall(api, token, "active-contracts");
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const report = ActiveContractsReportDtoSchema.parse(envelope(result).data);
  const row = req(
    report.rows.find((r) => r.contractId === co04.id),
    "la fila del contrato CO-04",
  );
  expect(row).toMatchObject({
    contractNumber: co04.number,
    currency: "ARS",
    currentRentAmount: CO04.rent,
    adminFeeBp: BP_FEE,
    startDate: PM1,
  });
  expect(row.owners.map((o) => [o.person.id, o.shareBp]).sort()).toEqual(
    [
      [person("garcia").id, 6_000],
      [person("lopez").id, 4_000],
    ].sort(),
  );
  // Los contratos de otra inmobiliaria (C) no estan.
  expect(report.rows.some((r) => r.contractId === req(S.c, "C").leaseId)).toBe(false);

  await page.goto(reportUrl(smartpropUrl, "reporte=contratos"));
  await expect(page.getByRole("heading", { name: "Contratos vigentes", level: 2 })).toBeVisible();
  const ui = rowWith(page, co04.address);
  await expect(ui).toContainText(fmt(CO04.rent));
  await expect(ui).toContainText(person("garcia").name);
  await expect(ui).toContainText(person("lopez").name);
  await expect(ui).toContainText("60");
  const ars = req(
    report.totals.find((t) => t.currency === "ARS"),
    "el total en ARS",
  );
  expect(await pageText(page)).toContain(fmt(ars.currentRentTotal));
  // En dolares, lo que diga la API (otros E2E-14 dejan contratos en USD en A): ni CO-04 ni nada de esta prueba, y el aviso de vacio solo si no hay.
  await page.goto(reportUrl(smartpropUrl, "reporte=contratos&moneda=USD"));
  await expect(rowWith(page, co04.address)).toHaveCount(0);
  if (report.rows.some((r) => r.currency === "USD")) {
    await expect(page.getByText("No hay contratos en esa moneda")).toHaveCount(0);
  } else {
    await expect(page.getByText("No hay contratos en esa moneda")).toBeVisible();
  }

  // CSV: una fila por contrato; los propietarios con su porcentaje; el alquiler en decimal.
  await page.goto(reportUrl(smartpropUrl, "reporte=contratos"));
  const csv = await downloadCsv(
    page,
    page.getByRole("link", { name: "Descargar Contratos vigentes en CSV" }),
  );
  expect(csv.name).toBe("contratos-vigentes.csv");
  expect(csv.rows[0]).toEqual([
    "contrato",
    "inmueble",
    "inquilino",
    "propietarios",
    "inicio",
    "fin",
    "moneda",
    "alquiler_vigente",
    "indice",
    "honorarios_pct",
  ]);
  expect(csv.rows.length - 1).toBe(report.rows.length);
  const csvRow = req(
    csv.rows.find((r) => r[0] === String(co04.number)),
    "la fila del contrato en el CSV",
  );
  expect(csvRow[3]).toBe(`${person("garcia").name} (60 %) / ${person("lopez").name} (40 %)`);
  expect(csvRow[7]).toBe("500000.00");
  expect(csvRow[9]).toBe("6");

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P28 · G13 · libro diario CSV: contenido, rango, tope por hora, auditoria
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P28 · G13 · FUN-31 · SEC-32 · libro diario CSV: una fila por movimiento, debe = haber, las reversas con su motivo, el rango de 367 dias se rechaza sin gastar cupo, el tope por hora y la auditoria sin datos personales", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const ownerC = await loginAs(api, world, C.owner);
  await signIn(page, smartpropUrl, world, A.owner);

  // El rango de 367 dias (el maximo es 366): la pantalla lo rechaza antes de llamar a la API y el cupo no se gasta.
  const tooLong = addDays(TODAY, -366);
  await page.goto(reportUrl(smartpropUrl, "reporte=libro"));
  await page.getByLabel("Desde").fill(tooLong);
  await page.getByLabel("Hasta").fill(TODAY);
  await page.getByRole("button", { name: "Descargar libro diario (CSV)" }).click();
  await expect(
    page.getByText("El rango elegido no es válido. Revisá las fechas e intentá de nuevo."),
  ).toBeVisible();
  await expect(page).toHaveURL(/aviso=rango/);
  expectFail(
    await reportCall(api, token, `ledger.csv?from=${tooLong}&to=${TODAY}`),
    422,
    "VALIDATION_ERROR",
  );
  expectFail(
    await reportCall(api, token, `ledger.csv?from=${TODAY}&to=${PM1}`),
    422,
    "VALIDATION_ERROR",
  );
  expectFail(await reportCall(api, token, "ledger.csv"), 422, "VALIDATION_ERROR");
  expectFail(await reportCall(api, token, "ledger.csv?from=ayer&to=hoy"), 422, "VALIDATION_ERROR");

  // Descarga desde la pantalla (cupo 1 de 5; el CSV de morosidad y el de contratos ya gastaron los dos primeros: 3 de 5).
  await page.goto(reportUrl(smartpropUrl, "reporte=libro"));
  await page.getByLabel("Desde").fill(PM1);
  await page.getByLabel("Hasta").fill(TODAY);
  const csv = await downloadCsv(
    page,
    page.getByRole("button", { name: "Descargar libro diario (CSV)" }),
  );
  expect(csv.name).toBe(`libro-diario-${PM1}_${TODAY}.csv`);
  expect(csv.raw.startsWith("﻿")).toBe(true);
  expect(csv.rows[0]).toEqual([
    "fecha",
    "asiento",
    "linea",
    "tipo",
    "origen",
    "origen_id",
    "cuenta",
    "descripcion_cuenta",
    "moneda",
    "debe",
    "haber",
    "revierte",
    "motivo",
  ]);
  const data = csv.rows.slice(1);

  // Una fila por movimiento del rango: la cantidad coincide con la base.
  const inRange = await db.count(
    `SELECT 1 FROM "LedgerEntry" e JOIN "LedgerTransaction" t ON t."id" = e."transactionId" AND t."tenantId" = e."tenantId"
      WHERE e."tenantId" = $1 AND t."occurredOn" BETWEEN $2 AND $3`,
    [A.id, PM1, TODAY],
  );
  expect(data.length).toBe(inRange);
  expect(data.length).toBeGreaterThan(50);
  // Todo cuadra: la suma del debe es la del haber (INV-01) y cada asiento por separado.
  const perTransaction = new Map<string, number>();
  let debit = 0;
  let credit = 0;
  for (const cells of data) {
    const [date, tx, , , , , code, label, currency, debe, haber] = cells;
    expect(date! >= PM1 && date! <= TODAY).toBe(true);
    expect(["ARS", "USD"]).toContain(currency);
    expect(code).toMatch(/^\d\.\d$/);
    expect((debe === "") !== (haber === ""), "cada fila tiene debe o haber, no los dos").toBe(true);
    const signed = debe !== "" ? centsOfCsv(debe!) : -centsOfCsv(haber!);
    if (signed > 0) debit += signed;
    else credit -= signed;
    perTransaction.set(tx!, (perTransaction.get(tx!) ?? 0) + signed);
    expect(/^[=+\-@\t\r]/.test(label!), `«${label!}» no empieza como una formula`).toBe(false);
  }
  expect(debit).toBe(credit);
  expect([...perTransaction.values()].every((net) => net === 0)).toBe(true);
  // Los asientos de esta corrida estan: el pago de la liquidacion de Garcia, el retiro de honorarios y las reversas con su motivo.
  const kinds = new Set(data.map((cells) => cells[3]));
  for (const kind of [
    "settlement_payment",
    "cash_transfer",
    "expense_register",
    "expense_payment",
    "lease_payment",
    "installment_issue",
    "reversal",
  ]) {
    expect(kinds.has(kind), `el libro tiene asientos de tipo ${kind}`).toBe(true);
  }
  const [garciaPay] = await txsOf(db, A.id, "settlement_payment", settlementId("garcia"));
  const garciaRows = data.filter((cells) => cells[1] === garciaPay);
  expect(garciaRows.map((cells) => [cells[6], cells[9], cells[10]]).sort()).toEqual(
    [
      ["2.1", `${String(CO04.garciaNet / 100)}.00`, ""],
      ["1.2", "", `${String(CO04.garciaNet / 100)}.00`],
    ].sort(),
  );
  expect(garciaRows.every((cells) => cells[4] === "owner_settlement")).toBe(true);
  const reversals = data.filter((cells) => cells[3] === "reversal");
  expect(reversals.length).toBeGreaterThan(0);
  expect(reversals.every((cells) => cells[11] !== "" && cells[12] !== "")).toBe(true);
  expect(reversals.map((cells) => cells[12])).toContain("entered_in_error");
  // El libro es de A: ni una fila de C.
  const idsOfC = await db.rows<{ id: string }>(
    `SELECT "id" FROM "LedgerTransaction" WHERE "tenantId" = $1`,
    [C.id],
  );
  const setOfC = new Set(idsOfC.map((r) => r.id));
  expect(data.some((cells) => setOfC.has(cells[1]!))).toBe(false);

  // La auditoria de la exportacion: solo el rango y la cantidad de filas.
  const audit = await db.rows<{
    after: { from: string; to: string; rows: number };
    userId: string;
  }>(
    `SELECT "after", "userId" FROM "AuditLog"
      WHERE "tenantId" = $1 AND "action" = 'management.ledger.exported' ORDER BY "createdAt" DESC`,
    [A.id],
  );
  expect(audit[0]?.after).toEqual({ from: PM1, to: TODAY, rows: data.length });
  expect(audit[0]?.userId).toBe(A.owner.id);

  // El maximo exacto (366 dias) si se baja; con el, el cupo de A llega a 4 de 5.
  const edge = await reportCall(api, token, `ledger.csv?from=${addDays(TODAY, -365)}&to=${TODAY}`);
  expect(edge.status, JSON.stringify(edge.body)).toBe(200);
  expect(edge.headers["content-type"]).toContain("text/csv");
  expect(edge.headers["content-disposition"]).toContain("attachment");
  expect(edge.headers["cache-control"]).toBe("no-store");
  // El quinto (morosidad en CSV por la API): 200. Los de JSON no cuentan.
  const fifth = await reportCall(api, token, "delinquency?format=csv");
  expect(fifth.status, JSON.stringify(fifth.body)).toBe(200);
  for (let i = 0; i < 3; i += 1) {
    expect((await reportCall(api, token, "delinquency?format=json")).status).toBe(200);
  }

  // El sexto en la hora: 429 por la API y, desde la pantalla, vuelve con el aviso y sin descarga.
  const sixth = await reportCall(api, token, `ledger.csv?from=${PM1}&to=${TODAY}`);
  expect(
    sixth.status,
    `${LEDGER_CSV_EXPORTS_PER_HOUR} por hora: ${JSON.stringify(sixth.body)}`,
  ).toBe(429);
  await page.goto(reportUrl(smartpropUrl, "reporte=libro"));
  await page.getByLabel("Desde").fill(PM1);
  await page.getByLabel("Hasta").fill(TODAY);
  await page.getByRole("button", { name: "Descargar libro diario (CSV)" }).click();
  await expect(
    page.getByText("Ya hiciste el máximo de descargas del libro diario por hora."),
  ).toBeVisible();
  await expect(page).toHaveURL(/aviso=limite/);
  expect(
    (
      await db.rows(
        `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'management.ledger.exported'`,
        [A.id],
      )
    ).length,
    "las exportaciones rechazadas no dejan auditoria",
  ).toBe(audit.length + 1);
  // El tope es POR inmobiliaria: C todavia puede descargar el suyo.
  const forC = await reportCall(api, ownerC, `ledger.csv?from=${PM1}&to=${TODAY}`);
  expect(forC.status, JSON.stringify(forC.body)).toBe(200);
  expect(String(forC.body)).not.toContain(garciaPay ?? "sin-asiento");

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P29 · SEC-01 · L18-26 · L19-06 · otra inmobiliaria: 404 en todo GM5, por la API y por la interfaz
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P29 · SEC-01 · L18-26 · L22-02 · otra inmobiliaria: gastos, liquidaciones, traspasos y cajas de C responden 404 a A (y los de A a C), igual que un id inexistente, sin cambiar nada, por la API y por la interfaz", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const tokenA = await loginAs(api, world, A.owner);
  const tokenC = await loginAs(api, world, C.owner);
  const c = req(S.c, "C");
  const cBefore = await gm5Footprint(db, C.id);
  const aBefore = await gm5Footprint(db, A.id);
  const aLedger = (await ledgerTotals(db, A.id)).transactions;
  const cLedger = (await ledgerTotals(db, C.id)).transactions;

  const withKey = { "idempotency-key": newKey() };
  const attempts = (
    token: string,
    ids: { expense: string; settlement: string; transfer: string; account: string; owner: string },
  ) =>
    [
      ["GET /expenses/:id", () => api.get(`${EXPENSES_PATH}/${ids.expense}`, { token })],
      [
        "POST /expenses/:id/pay",
        () =>
          api.post(`${EXPENSES_PATH}/${ids.expense}/pay`, {
            token,
            data: { cashAccountId: ids.account, paidOn: TODAY },
            headers: withKey,
          }),
      ],
      [
        "POST /expenses/:id/void",
        () =>
          api.post(`${EXPENSES_PATH}/${ids.expense}/void`, {
            token,
            data: { reasonCode: "duplicate" },
          }),
      ],
      ["GET /settlements/:id", () => api.get(`${SETTLEMENTS_PATH}/${ids.settlement}`, { token })],
      [
        "PUT /settlements/:id/exclusions",
        () =>
          api.put(`${SETTLEMENTS_PATH}/${ids.settlement}/exclusions`, {
            token,
            data: { excluded: [] },
          }),
      ],
      [
        "POST /settlements/:id/issue",
        () => api.post(`${SETTLEMENTS_PATH}/${ids.settlement}/issue`, { token }),
      ],
      [
        "POST /settlements/:id/pay",
        () =>
          api.post(`${SETTLEMENTS_PATH}/${ids.settlement}/pay`, {
            token,
            data: { cashAccountId: ids.account, paidOn: TODAY },
            headers: withKey,
          }),
      ],
      [
        "POST /settlements/:id/void",
        () => api.post(`${SETTLEMENTS_PATH}/${ids.settlement}/void`, { token }),
      ],
      [
        "POST /settlements/:id/reverse-payment",
        () =>
          api.post(`${SETTLEMENTS_PATH}/${ids.settlement}/reverse-payment`, {
            token,
            data: { reasonCode: "duplicate" },
          }),
      ],
      [
        "POST /settlements/:id/resend-email",
        () => api.post(`${SETTLEMENTS_PATH}/${ids.settlement}/resend-email`, { token }),
      ],
      [
        "GET /settlements/:id/pdf",
        () => api.get(`${SETTLEMENTS_PATH}/${ids.settlement}/pdf`, { token }),
      ],
      [
        "GET /owners/:id/pending",
        () => api.get(`${MANAGEMENT}/owners/${ids.owner}/pending?currency=ARS`, { token }),
      ],
      [
        "POST /cash/transfers/:id/reverse",
        () =>
          api.post(`${TRANSFERS_PATH}/${ids.transfer}/reverse`, {
            token,
            data: { reasonCode: "duplicate" },
          }),
      ],
      [
        "GET /cash-accounts/:id/movements",
        () => api.get(`${CASH_ACCOUNTS_PATH}/${ids.account}/movements`, { token }),
      ],
    ] as const;

  const nobody = {
    expense: NIL_UUID,
    settlement: NIL_UUID,
    transfer: NIL_UUID,
    account: NIL_UUID,
    owner: NIL_UUID,
  };
  const ofC = {
    expense: c.expenseId,
    settlement: c.settlementId,
    transfer: c.transferId,
    account: c.accountId,
    owner: c.ownerPersonId,
  };
  const ofA = {
    expense: expenseId("co04"),
    settlement: settlementId("garcia"),
    transfer: transferId("funding"),
    account: account("bank3").id,
    owner: person("garcia").id,
  };
  const missing = attempts(tokenA, nobody);
  const toC = attempts(tokenA, ofC);
  const toA = attempts(tokenC, ofA);
  for (let i = 0; i < missing.length; i += 1) {
    const [label, call] = missing[i]!;
    const nothing = await call();
    expect(nothing.status, `${label}: un id inexistente es 404`).toBe(404);
    for (const [who, list] of [
      ["A sobre C", toC],
      ["C sobre A", toA],
    ] as const) {
      const other = await list[i]![1]();
      expect(other.status, `${label} (${who}): ${JSON.stringify(other.body)}`).toBe(404);
      // Mismo cuerpo que un id inexistente: no se revela si el recurso existe en otra inmobiliaria.
      expect(envelope(other).code, `${label} (${who})`).toBe(envelope(nothing).code);
      expect(envelope(other).message, `${label} (${who})`).toBe(envelope(nothing).message);
    }
  }

  // Los listados de cada inmobiliaria no traen nada de la otra.
  const aExpenses = ExpenseListDtoSchema.parse(
    envelope(await api.get(`${EXPENSES_PATH}?pageSize=100`, { token: tokenA })).data,
  );
  expect(aExpenses.items.some((e) => e.id === c.expenseId)).toBe(false);
  const aSettlements = SettlementListDtoSchema.parse(
    envelope(await api.get(`${SETTLEMENTS_PATH}?pageSize=100`, { token: tokenA })).data,
  );
  expect(aSettlements.items.some((s) => s.id === c.settlementId)).toBe(false);
  const cSettlements = SettlementListDtoSchema.parse(
    envelope(await api.get(`${SETTLEMENTS_PATH}?pageSize=100`, { token: tokenC })).data,
  );
  expect(cSettlements.items.map((s) => s.id)).toEqual([c.settlementId]);
  // La cobertura de C trae exactamente las cajas de terceros en ARS de C (otros E2E-14 le dejan cajas propias: se cotejan con su lista) y
  // ninguna de A.
  const coverageIdsC = (await apiCoverage(api, tokenC)).cashAccounts.map((a) => a.id).sort();
  const thirdPartyC = (await apiCashAccounts(api, tokenC))
    .filter((a) => a.custody === "third_party" && a.currency === "ARS" && a.isActive)
    .map((a) => a.id)
    .sort();
  expect(coverageIdsC).toEqual(thirdPartyC);
  expect(coverageIdsC).toContain(c.accountId);
  expect(
    coverageIdsC.some((id) =>
      (S.accounts ? Object.values(S.accounts) : []).some((a) => a.id === id),
    ),
  ).toBe(false);

  // Nada cambio en ninguna de las dos.
  expect(await gm5Footprint(db, C.id)).toBe(cBefore);
  expect(await gm5Footprint(db, A.id)).toBe(aBefore);
  expect((await ledgerTotals(db, A.id)).transactions).toBe(aLedger);
  expect((await ledgerTotals(db, C.id)).transactions).toBe(cLedger);

  // La interfaz: las pantallas de detalle de A con ids de C muestran «no encontrado» (el mismo que un id inexistente).
  await signIn(page, smartpropUrl, world, A.owner);
  for (const path of [
    `/gastos/${c.expenseId}`,
    `/liquidaciones/${c.settlementId}`,
    `/caja/${c.accountId}`,
    `/gastos/${NIL_UUID}`,
  ]) {
    await page.goto(panelUrl(smartpropUrl, path));
    await expect(page.getByText("No encontramos lo que buscás"), path).toBeVisible();
    expect(await pageText(page), path).not.toContain(`Arreglo de C ${U}`);
  }
  await page.goto(newSettlementUrl(smartpropUrl, c.ownerPersonId));
  await expect(
    page.getByText("No encontramos al propietario o no es de tu inmobiliaria."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Crear borrador" })).toHaveCount(0);
  // El inmueble y el proveedor de C no aparecen en las busquedas del formulario de gastos.
  await page.goto(panelUrl(smartpropUrl, "/gastos/nuevo"));
  await whenHydrated(page.getByRole("button", { name: "Revisar y registrar" }));
  await page.getByRole("combobox", { name: /^Inmueble/ }).fill(`Calle C ${U}`);
  await expect(
    page.getByText("No encontramos inmuebles administrados con esa búsqueda.").last(),
  ).toBeVisible();
  await page.getByRole("combobox", { name: /^Proveedor/ }).fill(`Proveedor C ${U}`);
  await expect(page.getByText("No encontramos proveedores con ese nombre.").last()).toBeVisible();

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

// ---------------------------------------------------------------------------------------------------------------
// P30 · movil 375 px y axe en las pantallas nuevas
// ---------------------------------------------------------------------------------------------------------------

interface Screen {
  name: string;
  path: () => string;
  ready: (page: Page) => Locator;
}

const heading1 = (page: Page, name: string | RegExp): Locator =>
  page.getByRole("heading", { level: 1, name });

const SCREENS: Screen[] = [
  { name: "gastos", path: () => "/gastos", ready: (p) => heading1(p, "Gastos") },
  {
    name: "registrar gasto",
    path: () => "/gastos/nuevo",
    ready: (p) => heading1(p, "Registrar gasto"),
  },
  {
    name: "detalle del gasto pagado",
    path: () => `/gastos/${expenseId("co04")}`,
    ready: (p) => p.getByRole("table", { name: "Partes por propietario" }),
  },
  {
    name: "detalle del gasto con reintegro",
    path: () => `/gastos/${expenseId("reint")}`,
    ready: (p) => p.getByRole("heading", { name: "Reintegro al inquilino" }),
  },
  {
    name: "liquidaciones",
    path: () => "/liquidaciones",
    ready: (p) => heading1(p, "Liquidaciones"),
  },
  {
    name: "nueva liquidacion con lo pendiente",
    path: () => `/liquidaciones/nueva?propietario=${person("lf").id}&moneda=ARS`,
    ready: (p) => p.getByRole("heading", { name: /^Pendiente de liquidar/ }),
  },
  {
    name: "liquidacion borrador",
    path: () => `/liquidaciones/${settlementId("lfDraft")}`,
    ready: (p) => p.getByRole("heading", { name: "Ítems de la liquidación" }),
  },
  {
    name: "liquidacion emitida",
    path: () => `/liquidaciones/${settlementId("multi2")}`,
    ready: (p) => p.getByRole("button", { name: "Registrar pago" }),
  },
  {
    name: "liquidacion pagada",
    path: () => `/liquidaciones/${settlementId("garcia")}`,
    ready: (p) => p.getByText("Pagada", { exact: true }).first(),
  },
  {
    name: "liquidacion con arrastre",
    path: () => `/liquidaciones/${settlementId("neg2")}`,
    ready: (p) => p.getByRole("heading", { level: 3, name: "Arrastre y otros conceptos" }),
  },
  {
    name: "traspasos",
    path: () => "/caja/traspasos",
    ready: (p) => heading1(p, "Traspasos entre cajas"),
  },
  {
    name: "cobertura de terceros",
    path: () => "/caja/cobertura",
    ready: (p) => heading1(p, "Cobertura de fondos de terceros"),
  },
  {
    name: "reporte de morosidad",
    path: () => "/reportes?reporte=morosidad",
    ready: (p) => p.getByRole("heading", { name: "Morosidad", level: 2 }),
  },
  {
    name: "reporte de contratos vigentes",
    path: () => "/reportes?reporte=contratos",
    ready: (p) => p.getByRole("heading", { name: "Contratos vigentes", level: 2 }),
  },
  {
    name: "libro diario",
    path: () => "/reportes?reporte=libro",
    ready: (p) => p.getByRole("button", { name: "Descargar libro diario (CSV)" }),
  },
];

test("E2E-14f · P30 · movil 375 px · gastos, liquidaciones, traspasos, cobertura y reportes: sin desborde horizontal", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  // Un borrador abierto para medir su pantalla (de `lf`: el anterior se anulo).
  const draft = await api.post(SETTLEMENTS_PATH, {
    token,
    data: { ownerPersonId: person("lf").id, currency: "ARS", cutoffDate: TODAY },
  });
  expect(draft.status, JSON.stringify(draft.body)).toBe(201);
  S.settlements.lfDraft = SettlementDetailDtoSchema.parse(envelope(draft).data).id;

  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, A.owner);
  for (const screen of SCREENS.filter((candidate) => candidate.name !== "traspasos")) {
    await page.goto(panelUrl(smartpropUrl, screen.path()));
    await expect(screen.ready(page), screen.name).toBeVisible();
    expect(await hasHorizontalOverflow(page), `${screen.name}: sin desborde horizontal`).toBe(
      false,
    );
  }
  // Los dialogos: nuevo traspaso, retiro de fondos, pagar una liquidacion y anular un gasto.
  await page.goto(transfersUrl(smartpropUrl));
  for (const label of ["Nuevo traspaso", "Retirar fondos propios"]) {
    const open = page.getByRole("button", { name: label, exact: true });
    await whenHydrated(open);
    await open.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    const box = req(await page.getByRole("dialog").boundingBox(), `la caja del dialogo ${label}`);
    expect(box.x, `${label}: el dialogo empieza dentro de la pantalla`).toBeGreaterThanOrEqual(0);
    expect(
      box.x + box.width,
      `${label}: el dialogo termina dentro de la pantalla`,
    ).toBeLessThanOrEqual(375);
    await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.goto(settlementPageUrl(smartpropUrl, settlementId("multi2")));
  const dialog = await openPayDialog(page, {});
  expect(await hasHorizontalOverflow(page), "pagar liquidacion: sin desborde").toBe(false);
  await dialog.getByRole("button", { name: "Cancelar" }).click();

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
});

/** Los elementos que se pasan del ancho de la ventana (para explicar un desborde horizontal). */
async function overflowingElements(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > width + 1)
      .slice(0, 6)
      .map((element) => {
        const text = (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
        return `<${element.tagName.toLowerCase()} class="${String(element.getAttribute("class") ?? "").slice(0, 60)}"> ${text}`;
      });
  });
}

test("E2E-14f · P30b · movil 375 px · traspasos del dueño con filas en la lista: sin desborde horizontal", async ({
  page,
  world,
  smartpropUrl,
}) => {
  // Esperado (NF-08 y la regla del proyecto: «375 px sin desborde» en toda pantalla nueva): la lista de traspasos se acomoda al ancho.
  // Obtenido: con filas, la tabla (encabezado «Acciones» y las celdas de la fila) se pasa del ancho de la ventana y la pagina se ensancha.
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, world.tenants.A.owner);
  await page.goto(transfersUrl(smartpropUrl));
  await expect(
    page.getByRole("heading", { level: 1, name: "Traspasos entre cajas" }),
  ).toBeVisible();
  const overflow = await hasHorizontalOverflow(page);
  if (overflow)
    console.log(`elementos que se pasan: ${(await overflowingElements(page)).join(" || ")}`);
  expect(overflow, "traspasos: sin desborde horizontal").toBe(false);
});

for (const screen of SCREENS) {
  test(`E2E-14f · P30 · axe en movil 375 px · ${screen.name}: sin violaciones graves`, async ({
    page,
    world,
    smartpropUrl,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page, smartpropUrl, world, world.tenants.A.owner);
    await page.goto(panelUrl(smartpropUrl, screen.path()));
    await expect(screen.ready(page), screen.name).toBeVisible();
    await settle(page);
    expect(await seriousViolations(page), `${screen.name}: axe`).toEqual([]);
  });
}

test("E2E-14f · P30 · axe en movil 375 px · dialogos de traspaso, retiro y pago de liquidacion: sin violaciones graves", async ({
  page,
  world,
  smartpropUrl,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, world.tenants.A.owner);
  await page.goto(transfersUrl(smartpropUrl));
  for (const label of ["Nuevo traspaso", "Retirar fondos propios"]) {
    const open = page.getByRole("button", { name: label, exact: true });
    await whenHydrated(open);
    await open.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await settle(page);
    expect(await seriousViolations(page), `${label}: axe`).toEqual([]);
    await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();
  }
  await page.goto(settlementPageUrl(smartpropUrl, settlementId("multi2")));
  await openPayDialog(page, {});
  await settle(page);
  expect(await seriousViolations(page), "pagar liquidacion: axe").toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------
// P31 · cierre
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14f · P31 · cierre · B no cambio en toda la corrida, el libro de A balancea, las cajas igualan sus movimientos, los numeros de liquidacion no tienen saltos y no queda nada pendiente en la cola", async ({
  api,
  world,
  db,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
  expect(await gm5Footprint(db, B.id)).toBe(S.bGm5);
  const token = await loginAs(api, world, A.owner);

  // El libro entero de A y de C balancea (INV-01) y la balanza de comprobacion de la API responde.
  for (const tenant of [A, C]) {
    const totals = await ledgerTotals(db, tenant.id);
    expect(totals.debit, `libro de ${tenant.slug}`).toBe(totals.credit);
    expect(totals.transactions).toBeGreaterThan(0);
  }
  const trial = await api.get(`${MANAGEMENT}/ledger/trial-balance`, { token });
  expect(trial.status, JSON.stringify(trial.body)).toBe(200);
  // Cada caja de A muestra exactamente lo que dicen sus movimientos en el libro.
  for (const key of ["bank3", "cash3", "bankOwn", "cashOwn"]) {
    const box = req(
      (await apiCashAccounts(api, token)).find((a) => a.id === account(key).id),
      `la caja ${key}`,
    );
    const ledger = await ledgerBalance(db, A.id, {
      code: key === "bank3" ? "1.2" : key === "bankOwn" ? "1.3" : "1.1",
      cashAccountId: box.id,
    });
    expect(box.balance, `saldo de ${key}`).toBe(ledger.net);
  }
  // La cobertura de terceros de A esta intacta.
  expect((await apiCoverage(api, token)).covered).toBe(true);

  // Numeros de liquidacion correlativos y sin repetir (la anulada conserva el suyo).
  const numbers = await db.rows<{ number: number; status: string }>(
    `SELECT "number", "status" FROM "OwnerSettlement" WHERE "tenantId" = $1 AND "number" IS NOT NULL ORDER BY "number"`,
    [A.id],
  );
  expect(numbers.length).toBeGreaterThanOrEqual(6);
  const first = numbers[0]!.number;
  expect(numbers.map((n) => n.number)).toEqual(numbers.map((_, i) => first + i));
  expect(numbers.some((n) => n.status === "void")).toBe(true);
  // Cada pagada con neto positivo tiene su asiento D, y ninguna borrador ni anulada tiene pago.
  const unpaired = await db.count(
    `SELECT 1 FROM "OwnerSettlement" s
      WHERE s."tenantId" = $1 AND s."status" = 'paid' AND s."netAmount" > 0
        AND NOT EXISTS (SELECT 1 FROM "LedgerTransaction" t WHERE t."tenantId" = s."tenantId"
                         AND t."kind" = 'settlement_payment' AND t."sourceId" = s."id")`,
    [A.id],
  );
  expect(unpaired).toBe(0);
  // Cada gasto no anulado reparte exactamente su monto entre los titulares (INV-11).
  const mismatched = await db.count(
    `SELECT 1 FROM "Expense" e
      WHERE e."tenantId" = $1 AND e."status" <> 'void' AND e."chargedTo" <> 'agency'
        AND e."amount" <> (SELECT coalesce(sum(s."amount"), 0) FROM "ExpenseOwnerShare" s WHERE s."expenseId" = e."id" AND s."voidedAt" IS NULL)`,
    [A.id],
  );
  expect(mismatched).toBe(0);

  // La cola de A quedo vacia: se vacia y no hay trabajos de liquidaciones sin hacer.
  await worker.runOnce({ tenantIds: [A.id, C.id] });
  const pending = await db.count(
    `SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "status" <> 'done' AND "payload"->>'template' = 'settlement_issued'`,
    [A.id],
  );
  expect(pending).toBe(0);
});
