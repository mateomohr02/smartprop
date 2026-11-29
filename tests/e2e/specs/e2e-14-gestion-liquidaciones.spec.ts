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
