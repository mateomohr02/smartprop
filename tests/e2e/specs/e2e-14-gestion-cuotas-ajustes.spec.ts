import type { Locator, Page } from "@playwright/test";
import { FakeIndexProvider } from "../../../apps/api/src/integrations/index-provider/index.js";
import {
  InstallmentDetailDtoSchema,
  InstallmentListDtoSchema,
  RentAdjustmentDetailDtoSchema,
  RentAdjustmentListDtoSchema,
  AlertListDtoSchema,
  type AdminTenantFeaturesDto,
} from "@smartprop/shared";
import { expect, exclusiveWorker, test } from "../fixtures";
import {
  ADJUSTMENTS_PATH,
  ADMIN_INDEXES_PATH,
  ALERTS_PATH,
  INSTALLMENTS_PATH,
  TZ_CORDOBA,
  TZ_TOKYO,
  adjustmentRows,
  alertRows,
  createActiveLease,
  currentRent,
  dayOf,
  entriesOf,
  expectedIssueEntries,
  indexValueRow,
  localDayLabel,
  periodLabel,
  installmentByPeriod,
  installmentRows,
  lastDayBefore,
  loadIndexValue,
  localDayIn,
  localHourIn,
  putIndexValue,
  shiftMonth,
  transactionCount,
  type ActiveLease,
} from "../helpers/management/installments-adjustments";
import { enableManagement, restoreOverrides, SETTINGS_PATH } from "../helpers/management";
import {
  apiCreatePerson,
  CONTRACTS_PATH,
  fullFingerprint,
  ledgerTotals,
  monthStart,
  randomDni,
  uniq,
} from "../helpers/management/people-leases";
import { envelope } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import { fullMailsTo } from "../support/mailpit";
import { clickAndWaitAction, submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { loginBackoffice } from "../support/backoffice";

/**
 * E2E-14c · D47 · D48 (O-31 a O-39) · GM3-12 · L15 (L15-01 a L15-16) · L16 (L16-01 a L16-23) · L21 (alertas) · FUN-16 a FUN-18 · SEC-30:
 * gestion inmobiliaria v1, hito de cuotas, ajustes por indice y alertas. Navegador real (Chromium) + API real con Postgres real y RLS +
 * el worker de la prueba (los MISMOS jobs `installments-generate`, `adjustments-prepare`, `management-alerts` e `index-sync`) con el
 * reloj de prueba: el reloj del worker avanza hasta cada instante (sin esperas fijas) y el dia local de cada inmobiliaria sale de su
 * `Tenant.timezone`. Dos inmobiliarias con la feature y zonas distintas: A (Cordoba, UTC-3, el actor) y C (Tokyo, UTC+9, el espectador
 * del corte de dia). B (sin la feature) NO debe cambiar jamas: se compara su huella completa en cada prueba.
 *
 * Linea de tiempo (instantes del reloj del worker; M0 = mes actual, M1 = el siguiente, en la zona de A):
 *  I1  ahora          · catch-up de A: cuotas emitidas, borradores y bloqueos; `adjustments-prepare` crea los ajustes (L16-07/08).
 *  I2  M1 02:50Z      · en A son las 23:50 del ultimo dia de M0 y en C (Tokyo) ya es M1: C emite M1 y A todavia no (L15-05).
 *  I3  M1 03:10Z      · en A empieza M1: emite M1; `adjustments-prepare` pasa los ajustes a `proposed`; la cuota espera su ajuste (L15-08).
 *  I4  M1 10:10Z      · 07:10 en A: `management-alerts` calcula las alertas y encola el resumen diario (L21).
 *
 * Contratos de A (cada uno con SU inmueble, propietario al 100 %):
 *   Lf fijo, 15 periodos de catch-up (tope 12 por corrida, dueDay 28)      Lv expensas variables + descuento (borradores)
 *   Ln descuento mayor que el alquiler (total negativo)                    Lp primer y ultimo periodo incompletos
 *   Lt rescindido a fin de M-2                                             Lq IPC anual (ajuste fuera de la ventana de anticipacion)
 *   Li IPC trimestral con email (INDEX_CHANGED, aviso, cuota nueva)        Lj IPC trimestral sin email (aplicar y revertir)
 *   Lr IPC trimestral (omitir)                                             Lk IPC trimestral con baja de indice (confirmacion)
 *   Lm ICL anual sin indice (monto manual)                                 Lc (de C) fijo, para el corte de dia de Tokyo
 *
 * Ramas de L15 cubiertas: 02 (tenant sin la feature: B), 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 14 (descuento) y 16.
 * NO cubiertas aca: L15-01 (candado entre replicas: es de `runCron`, ver `worker.unit`), L15-13 (falla de un contrato: pide inyectar
 * una falla en la base; la cubren la integracion y la suite de aislamiento), L15-15 (reintegro de gastos: llega con GM5) y la
 * variante «suspendido, cancelado o purgado» de L15-02 (la cubre la integracion con tenants en esos estados).
 * Ramas de L16 cubiertas: 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 22 y 23. NO cubiertas aca:
 * L16-14 (`ADJUSTMENT_ORDER`: con O-34 el job no propone el ajuste siguiente hasta resolver el anterior, asi que solo se llega por
 * la API con ajustes sembrados; lo cubre la integracion) y L16-21 (cadena de tres meses: caso de oro CO-01, en `apps/api/test/golden`).
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 20_000 });
exclusiveWorker();

const U = uniq();

// ---------------------------------------------------------------------------------------------------------------
// Constantes del escenario (importes en centavos, escritos a mano: NO se calculan con el codigo bajo prueba)
// ---------------------------------------------------------------------------------------------------------------

const M0 = monthStart(0, TZ_CORDOBA);
const M1 = shiftMonth(M0, 1);
const month = (offset: number): string => shiftMonth(M0, offset);

/** Instantes del reloj del worker (UTC). A es UTC-3 y C (Tokyo) UTC+9 todo el ano: sin horario de verano. */
const I2 = new Date(`${M1}T02:50:00Z`); // A: 23:50 del ultimo dia de M0 · C: 11:50 del 1 de M1
const I3 = new Date(`${M1}T03:10:00Z`); // A: 00:10 del 1 de M1 · C: 12:10
const I4 = new Date(`${M1}T10:10:00Z`); // A: 07:10 del 1 de M1

/** Niveles del IPC (`valueE6`). Ventana de un ajuste con desfase 2: fin = periodo - 2 meses, inicio = fin - 3 meses. */
const IPC_LEVELS = {
  // Ajuste con vigencia M1 (Li, Lj, Lr): inicio M-4, fin M-1. Factor 1,06118.
  start1: { date: month(-4), valueE6: 100_000_000 },
  end1: { date: month(-1), valueE6: 106_118_000 },
  // Ajuste con vigencia M0 (Lk): inicio M-5, fin M-2. Factor 102/104 < 1 (el indice baja).
  start2: { date: month(-5), valueE6: 104_000_000 },
  end2: { date: month(-2), valueE6: 102_000_000 },
} as const;
/** El superadmin corrige el nivel final de M-1 entre la vista previa y la confirmacion (L16-13). Factor 1,07. */
const END1_CORRECTED = 107_000_000;

const RENT = {
  lf: 12_000_000,
  lv: 10_000_000,
  lvDiscount: 1_000_000,
  ln: 1_000_000,
  lnDiscount: 1_500_000,
  lp: 9_000_000,
  lt: 8_000_000,
  lq: 5_000_000,
  li: 20_000_000,
  lj: 10_000_000,
  lr: 12_000_000,
  lk: 26_000_000,
  lm: 30_000_000,
  lc: 7_000_000,
} as const;

// ---------------------------------------------------------------------------------------------------------------
// Estado compartido de la corrida (cada prueba usa lo que dejaron las anteriores)
// ---------------------------------------------------------------------------------------------------------------

type LeaseKey = "lf" | "lv" | "ln" | "lp" | "lt" | "lq" | "li" | "lj" | "lr" | "lk" | "lm";

interface Shared {
  previousA: AdminTenantFeaturesDto["overrides"] | null;
  previousC: AdminTenantFeaturesDto["overrides"] | null;
  bBefore: string | null;
  ownerPersonId: string | null;
  ownerPersonIdC: string | null;
  lessees: Record<string, { name: string; email: string | null }>;
  leases: Partial<Record<LeaseKey, ActiveLease>>;
  lc: ActiveLease | null;
  startedAt: number;
}

const S: Shared = {
  previousA: null,
  previousC: null,
  bBefore: null,
  ownerPersonId: null,
  ownerPersonIdC: null,
  lessees: {},
  leases: {},
  lc: null,
  startedAt: Date.now(),
};

function req<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Falta ${what}: corre antes la prueba que lo crea`);
  }
  return value;
}

const lease = (key: LeaseKey): ActiveLease => req(S.leases[key], `el contrato ${key}`);

test.afterAll(async ({ api, world, db }) => {
  // Pase lo que pase, A y C quedan como estaban: sin `management`, con su zona horaria y con los ajustes de gestion por defecto.
  const adminToken = await adminLogin(api, world, "gestion");
  setFeatures(world.tenants.A.id, []);
  if (S.previousA !== null) {
    await restoreOverrides(api, adminToken, world.tenants.A.id, S.previousA);
  }
  if (S.previousC !== null) {
    await restoreOverrides(api, adminToken, world.tenants.C.id, S.previousC);
  }
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "timezone" = $2 WHERE "id" = $1`, [
    world.tenants.C.id,
    TZ_CORDOBA,
  ]);
});

// ---------------------------------------------------------------------------------------------------------------
// P0 · Preparacion: features, zonas horarias, contratos
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P0 · el superadmin habilita `management` en A y C, C pasa a Tokyo y se dan de alta los contratos", async ({
  api,
  world,
  db,
}) => {
  const { A, B, C } = world.tenants;
  S.bBefore = await fullFingerprint(db, B.id);
  const adminToken = await adminLogin(api, world, "gestion");
  S.previousA = await enableManagement(api, adminToken, A.id);
  // El panel habla con la API que toma las features de un archivo (ver `environment.ts`): la interfaz de A necesita la feature ahi.
  setFeatures(A.id, ["management"]);
  S.previousC = await enableManagement(api, adminToken, C.id);
  // C pasa a otra zona horaria (UTC+9): los dias de negocio de cada una se cortan en un instante distinto (L15-05).
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "timezone" = $2 WHERE "id" = $1`, [
    C.id,
    TZ_TOKYO,
  ]);

  const ownerA = await loginAs(api, world, A.owner);
  // Anticipacion maxima (90 dias): el ajuste de M1 entra en la ventana aunque hoy sea el dia 1 de un mes de 31 dias.
  const settings = await api.put(SETTINGS_PATH, {
    token: ownerA,
    data: { adjustmentLeadDays: 90 },
  });
  expect(settings.status, JSON.stringify(settings.body)).toBe(200);

  const owner = await apiCreatePerson(api, ownerA, {
    kind: "natural",
    name: `Propietario Cuotas ${U}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  S.ownerPersonId = owner.id;

  const make = async (
    key: LeaseKey,
    label: string,
    terms: Record<string, unknown>,
    email?: string,
  ): Promise<void> => {
    const lesseeName = `Inquilino ${label} ${U}`;
    S.lessees[key] = { name: lesseeName, email: email ?? null };
    S.leases[key] = await createActiveLease(api, {
      token: ownerA,
      ownerPersonId: owner.id,
      address: `Calle ${label} ${U} 100`,
      lesseeName,
      ...(email ? { lesseeEmail: email } : {}),
      terms: { indexType: "none", adjustEveryMonths: null, ...terms },
    });
  };

  // L15-10 y L15-11: 15 periodos de catch-up (tope de 12 por corrida) y vencimiento el dia 28 (febrero de 28 dias).
  await make("lf", "Fijo", {
    startDate: month(-14),
    endDate: month(10),
    baseRentAmount: RENT.lf,
    dueDay: 28,
  });
  // L15-06 y L15-14: expensas variables (sin monto) y un descuento fijo.
  await make("lv", "Variable", {
    startDate: month(-1),
    endDate: month(22),
    baseRentAmount: RENT.lv,
    lineTemplates: [
      {
        kind: "expenses",
        description: "Expensas",
        amount: null,
        fromPeriod: month(-1),
        toPeriod: null,
      },
      {
        kind: "discount",
        description: "Bonificación",
        amount: RENT.lvDiscount,
        fromPeriod: month(-1),
        toPeriod: null,
      },
    ],
  });
  // O-37: el descuento supera al alquiler: el total da negativo y la cuota no se emite.
  await make("ln", "Negativo", {
    startDate: M0,
    endDate: month(22),
    baseRentAmount: RENT.ln,
    lineTemplates: [
      {
        kind: "discount",
        description: "Bonificación grande",
        amount: RENT.lnDiscount,
        fromPeriod: M0,
        toPeriod: null,
      },
    ],
  });
  // L15-07 y L15-12: empieza el dia 15 de M-1 y termina el dia 20 de M0 (primer y ultimo periodo incompletos).
  await make("lp", "Parcial", {
    startDate: dayOf(month(-1), 15),
    endDate: dayOf(M0, 20),
    baseRentAmount: RENT.lp,
  });
  await make("lt", "Rescindido", {
    startDate: month(-3),
    endDate: month(21),
    baseRentAmount: RENT.lt,
  });
  // L16-07: ajuste anual: su proximo periodo queda fuera de la ventana de 90 dias.
  await make("lq", "Anual", {
    regime: "dnu70_2023",
    indexType: "ipc",
    adjustEveryMonths: 12,
    startDate: month(-2),
    endDate: month(22),
    baseRentAmount: RENT.lq,
  });
  const ipc3 = { regime: "dnu70_2023", indexType: "ipc", adjustEveryMonths: 3, endDate: month(22) };
  await make(
    "li",
    "Indice Uno",
    { ...ipc3, startDate: month(-2), baseRentAmount: RENT.li },
    `inquilino.uno.${U}@example.com`,
  );
  await make("lj", "Indice Dos", { ...ipc3, startDate: month(-2), baseRentAmount: RENT.lj });
  await make("lr", "Indice Tres", { ...ipc3, startDate: month(-2), baseRentAmount: RENT.lr });
  await make("lk", "Indice Baja", {
    ...ipc3,
    startDate: month(-3),
    baseRentAmount: RENT.lk,
    notifyLesseeOfAdjustments: false,
  });
  await make("lm", "Indice ICL", {
    regime: "law27551",
    indexType: "icl",
    adjustEveryMonths: 12,
    startDate: month(-12),
    endDate: month(24),
    baseRentAmount: RENT.lm,
  });

  // Contrato rescindido a fin de M-2: no se generan cuotas desde M-1 (L15-16).
  const lt = lease("lt");
  const terminated = await api.post(`${CONTRACTS_PATH}/${lt.id}/terminate`, {
    token: ownerA,
    data: { terminatedOn: lastDayBefore(month(-1)), reason: "mutual_agreement" },
  });
  expect(terminated.status, JSON.stringify(terminated.body)).toBe(200);

  // C: un contrato fijo que empezo el mes pasado, para ver su corte de dia en Tokyo.
  const ownerC = await loginAs(api, world, C.owner);
  const ownerCPerson = await apiCreatePerson(api, ownerC, {
    kind: "natural",
    name: `Propietario C ${U}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  S.ownerPersonIdC = ownerCPerson.id;
  S.lc = await createActiveLease(api, {
    token: ownerC,
    ownerPersonId: ownerCPerson.id,
    address: `Calle C ${U} 200`,
    lesseeName: `Inquilino C ${U}`,
    terms: {
      indexType: "none",
      adjustEveryMonths: null,
      startDate: month(-1),
      endDate: month(22),
      baseRentAmount: RENT.lc,
    },
  });

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P1 · L15 · catch-up con el reloj en I1
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P1 · L15-03/04/10/11 · catch-up de A: el tope es 12 por corrida y contrato, repetir no cambia nada y el asiento A cuadra", async ({
  world,
  db,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  const owner = req(S.ownerPersonId, "el propietario");
  const lf = lease("lf");

  // Primera corrida: 12 de los 15 periodos de Lf (L15-10), todos con su asiento A (L15-03).
  const first = await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  expect(first.tenants).toBe(1);
  expect(first.contractErrors + first.tenantErrors).toBe(0);
  expect((await installmentRows(db, lf.id)).filter((i) => i.status === "issued")).toHaveLength(12);

  // Segunda corrida: los 3 que faltan. Tercera: nada nuevo (L15-04).
  await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  const byPeriod = await installmentByPeriod(db, lf.id);
  expect([...byPeriod.keys()]).toEqual(Array.from({ length: 15 }, (_, i) => month(i - 14)));
  const before = await transactionCount(db, A.id);
  const third = await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  expect(third.issued, "la tercera corrida no emite nada nuevo").toBe(0);
  expect(await transactionCount(db, A.id), "sin segundo asiento (clave idempotente)").toBe(before);
  expect(await installmentRows(db, lf.id)).toHaveLength(15);

  // Asiento A: Debe 1.4 del contrato, Haber 2.2 del propietario, al centavo.
  const firstPeriod = byPeriod.get(month(-14))!;
  expect(firstPeriod).toMatchObject({
    status: "issued",
    total: RENT.lf,
    dueDate: dayOf(month(-14), 28),
  });
  expect(await entriesOf(db, firstPeriod.issueTransactionId!)).toEqual(
    expectedIssueEntries(lf.id, owner, RENT.lf),
  );
  const ledger = await db.one<{ net: string }>(
    `SELECT sum(CASE WHEN e."direction" = 'debit' THEN e."amount" ELSE -e."amount" END)::text AS net
       FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
      WHERE a."code" = '1.4' AND a."contractId" = $1`,
    [lf.id],
  );
  expect(Number(ledger.net)).toBe(15 * RENT.lf);

  // L15-11: febrero (28 dias) con dueDay 28: el vencimiento cae el 28 y no desborda a marzo.
  const february = [...byPeriod.values()].find((i) => i.periodMonth.slice(5, 7) === "02")!;
  expect(february.dueDate).toBe(`${february.periodMonth.slice(0, 8)}28`);

  // L15-16: el contrato rescindido solo tiene cuotas hasta el mes de la rescision.
  expect([...(await installmentByPeriod(db, lease("lt").id)).keys()]).toEqual([
    month(-3),
    month(-2),
  ]);

  // El libro entero balancea (INV-01) y B no cambio; C todavia no tiene cuotas (no se la incluyo en la pasada).
  const totals = await ledgerTotals(db, A.id);
  expect(totals.debit).toBe(totals.credit);
  expect(await installmentRows(db, req(S.lc, "el contrato de C").id)).toHaveLength(0);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(C.id).not.toBe(A.id);
});

test("E2E-14c · P1b · L15-02 · una inmobiliaria sin la feature no se recorre y B queda igual", async ({
  world,
  db,
  worker,
}) => {
  const { B } = world.tenants;
  const run = await worker.runInstallmentsGenerate({ tenantIds: [B.id] });
  expect(run).toMatchObject({ tenants: 0, issued: 0, contracts: 0 });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

test("E2E-14c · P2 · L15-06/07/12/14 y O-37 · borradores: monto variable, periodo parcial y total negativo, sin asiento", async ({
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const owner = req(S.ownerPersonId, "el propietario");

  // L15-06: expensas sin monto: borrador `variable_amount`, sin asiento; el descuento ya esta cargado (L15-14, linea negativa).
  const lv = await installmentByPeriod(db, lease("lv").id);
  expect([...lv.keys()]).toEqual([month(-1), M0]);
  for (const draft of lv.values()) {
    expect(draft).toMatchObject({
      status: "draft",
      reviewReason: "variable_amount",
      issueTransactionId: null,
    });
  }
  const lines = await db.rows<{ kind: string; amount: string | null }>(
    `SELECT "kind", "amount"::text AS amount FROM "InstallmentLine" WHERE "installmentId" = $1 ORDER BY "position"`,
    [lv.get(month(-1))!.id],
  );
  expect(lines.map((l) => [l.kind, l.amount === null ? null : Number(l.amount)])).toEqual([
    ["rent", RENT.lv],
    ["expenses", null],
    ["discount", -RENT.lvDiscount],
  ]);

  // O-37: el descuento (15.000) supera el alquiler (10.000): total provisorio -5.000, borrador `negative_total`, nunca asentado.
  const ln = await installmentByPeriod(db, lease("ln").id);
  expect(ln.get(M0)).toMatchObject({
    status: "draft",
    reviewReason: "negative_total",
    total: RENT.ln - RENT.lnDiscount,
    issueTransactionId: null,
  });

  // L15-07: primer y ultimo periodo incompletos: borradores `partial_period`, la linea del alquiler sin monto (sin prorrateo automatico).
  const lp = await installmentByPeriod(db, lease("lp").id);
  expect([...lp.keys()]).toEqual([month(-1), M0]);
  for (const draft of lp.values()) {
    expect(draft).toMatchObject({
      status: "draft",
      reviewReason: "partial_period",
      issueTransactionId: null,
    });
  }
  const rentLine = await db.one<{ amount: string | null }>(
    `SELECT "amount"::text AS amount FROM "InstallmentLine" WHERE "installmentId" = $1 AND "kind" = 'rent'`,
    [lp.get(month(-1))!.id],
  );
  expect(rentLine.amount, "el alquiler de un periodo parcial no se prorratea solo").toBeNull();

  // Ningun borrador tiene asiento: el libro de A solo guarda las cuotas emitidas.
  const drafts = await db.count(
    `SELECT 1 FROM "Installment" WHERE "tenantId" = $1 AND "status" = 'draft' AND "issueTransactionId" IS NOT NULL`,
    [A.id],
  );
  expect(drafts).toBe(0);
  expect(owner).not.toBe("");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P3 · L16 · ajustes: creacion, ventana de anticipacion e indice faltante
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P3 · L16-07/08 y L15-08 · `adjustments-prepare`: sin los valores del indice el ajuste queda `pending_index`, sin monto; fuera de la ventana no se crea", async ({
  world,
  db,
  worker,
}) => {
  const { A, B } = world.tenants;
  const prepared = await worker.runAdjustmentsPrepare({ tenantIds: [A.id] });
  expect(prepared.contractErrors + prepared.tenantErrors).toBe(0);

  for (const key of ["li", "lj", "lr"] as const) {
    const [adjustment, ...rest] = await adjustmentRows(db, lease(key).id);
    expect(rest, `${key}: un solo ajuste`).toHaveLength(0);
    expect(adjustment, key).toMatchObject({
      effectivePeriod: M1,
      status: "pending_index",
      newAmount: null,
      startIndexE6: null,
      endIndexE6: null,
    });
  }
  // Lk (vigencia M0) y Lm (ICL, vigencia M0): el periodo ya empezo y la cuota espera: no se genera y queda `pending_index`.
  for (const key of ["lk", "lm"] as const) {
    const [adjustment] = await adjustmentRows(db, lease(key).id);
    expect(adjustment, key).toMatchObject({
      effectivePeriod: M0,
      status: "pending_index",
      newAmount: null,
    });
    expect(
      (await installmentByPeriod(db, lease(key).id)).has(M0),
      `${key}: la cuota de M0 espera su ajuste`,
    ).toBe(false);
  }
  // L16-07: Lq ajusta cada 12 meses: su proximo periodo esta fuera de la ventana (90 dias): nada todavia.
  expect(await adjustmentRows(db, lease("lq").id)).toHaveLength(0);
  // Un contrato sin indice no tiene ajustes.
  expect(await adjustmentRows(db, lease("lf").id)).toHaveLength(0);

  // Idempotente y una sola vez por dia local: la segunda corrida del dia no cambia nada.
  const again = await worker.runAdjustmentsPrepare({ tenantIds: [A.id] });
  expect(again).toMatchObject({ skippedAlreadyRan: 1, created: 0, promoted: 0 });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

test("E2E-14c · P4 · L16-01/02/03 · `index-sync`: el proveedor guarda lo suyo, un valor manual no se pisa y una falla del proveedor no inventa nada", async ({
  api,
  world,
  db,
  worker,
}) => {
  const adminToken = await adminLogin(api, world, "gestion");
  const manualDay = dayOf(month(-1), 15);
  const providerDay = dayOf(month(-1), 14);
  // Un valor cargado a mano para el dia 15; el proveedor trae otro distinto para ese dia y uno nuevo para el 14.
  await loadIndexValue(api, adminToken, "icl", manualDay, 8_500_000);
  const provider = new FakeIndexProvider()
    .set("icl", manualDay, 9_999_000n)
    .set("icl", providerDay, 8_400_000n);

  const ok = await worker.runIndexSync({ icl: provider });
  expect(ok.series.icl).toMatchObject({ status: "ok", inserted: 1, skippedManual: 1 });
  expect(await indexValueRow(db, "icl", providerDay)).toMatchObject({
    valueE6: 8_400_000,
    source: "provider",
    loadedBy: null,
  });
  expect(await indexValueRow(db, "icl", manualDay), "L16-03: el manual no se pisa").toMatchObject({
    valueE6: 8_500_000,
    source: "manual",
  });

  // L16-02: el proveedor no responde: la pasada lo anota, no guarda nada nuevo ni inventa un valor.
  provider.failWith = "unavailable";
  provider.set("icl", dayOf(month(-1), 13), 8_300_000n);
  const down = await worker.runIndexSync({ icl: provider });
  expect(down.series.icl.status).toBe("unavailable");
  expect(await indexValueRow(db, "icl", dayOf(month(-1), 13))).toBeNull();
  // Cuando vuelve, el valor entra en la pasada siguiente (reintento).
  provider.failWith = null;
  const back = await worker.runIndexSync({ icl: provider });
  expect(back.series.icl).toMatchObject({ status: "ok", inserted: 1 });
  expect(await indexValueRow(db, "icl", dayOf(month(-1), 13))).toMatchObject({
    source: "provider",
  });
});

test("E2E-14c · P5 · L16-05/06 · la API rechaza valores invalidos (422) y un usuario de una inmobiliaria no escribe indices (403)", async ({
  api,
  world,
}) => {
  const adminToken = await adminLogin(api, world, "gestion");
  const ownerA = await loginAs(api, world, world.tenants.A.owner);

  const zero = await putIndexValue(api, adminToken, "ipc", month(-6), 0);
  expectFail(zero, 422, "INDEX_VALUE_INVALID");
  const notFirstDay = await putIndexValue(
    api,
    adminToken,
    "ipc",
    dayOf(month(-6), 15),
    100_000_000,
  );
  expectFail(notFirstDay, 422, "INDEX_VALUE_INVALID");
  const future = await putIndexValue(api, adminToken, "ipc", shiftMonth(M0, 3), 100_000_000);
  expectFail(future, 422, "INDEX_VALUE_INVALID");

  // L16-06: el dueño de una inmobiliaria no es superadmin.
  const forbidden = await putIndexValue(api, ownerA, "ipc", month(-6), 100_000_000);
  expect(forbidden.status, JSON.stringify(forbidden.body)).toBe(403);
  const list = await api.get(`${ADMIN_INDEXES_PATH}/ipc`, { token: ownerA });
  expect(list.status).toBe(403);
});

// ---------------------------------------------------------------------------------------------------------------
// P6 · el indice se carga (una parte por la interfaz de B5 en la prueba siguiente) y llega el corte de dia
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P7 · L16-04 · el superadmin carga los niveles del IPC: tres por la API y el cuarto por la pantalla B5", async ({
  api,
  world,
  db,
}) => {
  const adminToken = await adminLogin(api, world, "gestion");
  await loadIndexValue(api, adminToken, "ipc", IPC_LEVELS.start1.date, IPC_LEVELS.start1.valueE6);
  await loadIndexValue(api, adminToken, "ipc", IPC_LEVELS.start2.date, IPC_LEVELS.start2.valueE6);
  await loadIndexValue(api, adminToken, "ipc", IPC_LEVELS.end2.date, IPC_LEVELS.end2.valueE6);
  expect(await indexValueRow(db, "ipc", IPC_LEVELS.start1.date)).toMatchObject({
    source: "manual",
  });
  // Todavia falta el nivel final de M-1: los ajustes de M1 siguen esperando (el otro nivel lo carga la pantalla B5).
  expect(await indexValueRow(db, "ipc", IPC_LEVELS.end1.date)).toBeNull();
  expect(await fullFingerprint(db, world.tenants.B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// Ayudas de interfaz
// ---------------------------------------------------------------------------------------------------------------

async function signIn(page: Page, smartpropUrl: string, world: World, user: WorldUser) {
  await submitLogin(page, smartpropUrl, user.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/panel`);
}

/** `$ 1.234,50` como lo muestra la interfaz (con espacio duro): una expresion que tolera cualquier espacio. */
const moneyRe = (centavos: number): RegExp => {
  const text = (Math.abs(centavos) / 100).toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return new RegExp(`${centavos < 0 ? "-" : ""}\\$\\s?${text.replace(/\./g, "\\.")}`);
};

/** Espera a que React haya hidratado un elemento (un clic antes de eso no hace nada). */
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

const installmentUrl = (base: string, leaseId: string, installmentId: string): string =>
  `${base}/panel/gestion/contratos/${leaseId}/cuotas/${installmentId}`;

/** Posicion de la linea del editor cuyo campo `field` (`kind` o `description`) vale `value`. */
async function lineIndex(
  page: Page,
  field: "kind" | "description",
  value: string,
): Promise<number> {
  const controls = page.locator(`[id^="line-"][id$="-${field}"]`);
  const count = await controls.count();
  for (let i = 0; i < count; i += 1) {
    if ((await controls.nth(i).inputValue()) === value) return i;
  }
  throw new Error(`No hay una linea con ${field} = ${value}`);
}

// ---------------------------------------------------------------------------------------------------------------
// P7b · B5 · el superadmin carga el nivel que falta desde la pantalla de indices
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P7b · L16-04/05 · B5: el superadmin carga el nivel final del IPC por la pantalla (con validacion junto al campo) y queda en la auditoria sin inmobiliaria", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  await loginBackoffice(page, smartpropUrl, world, "indices");
  await page.goto(`${smartpropUrl}/admin/indices?serie=ipc`);
  await expect(page.getByRole("heading", { level: 1, name: "Índices" })).toBeVisible();
  await expect(page.getByRole("link", { name: "IPC" })).toHaveAttribute("aria-current", "page");
  const load = page.getByRole("button", { name: "Cargar valor" });
  await whenHydrated(load);

  // El valor 0 no se acepta: el error aparece junto al campo y no se llama a la API.
  await load.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Cargar un valor de IPC" })).toBeVisible();
  await dialog.getByLabel("Mes (AAAA-MM)").fill(IPC_LEVELS.end1.date.slice(0, 7));
  await dialog.getByLabel("Valor (nivel del índice)").fill("0");
  await dialog.getByRole("button", { name: "Revisar" }).click();
  await expect(dialog.getByText("El valor tiene que ser mayor a cero.")).toBeVisible();
  expect(await indexValueRow(db, "ipc", IPC_LEVELS.end1.date)).toBeNull();

  // El valor correcto: revisar, confirmar y guardar.
  await dialog.getByLabel("Valor (nivel del índice)").fill("106,118");
  await dialog.getByRole("button", { name: "Revisar" }).click();
  await expect(dialog.getByText("Confirmá la carga manual")).toBeVisible();
  await expect(dialog.getByText(/Todavía no hay un valor para esta fecha/)).toBeVisible();
  await dialog.getByRole("button", { name: "Confirmar y guardar" }).click();
  await expect(
    page.getByText(`Guardamos IPC del ${localDayLabel(IPC_LEVELS.end1.date)}`, { exact: false }),
  ).toBeVisible();

  // La tabla lo muestra como manual y la base lo guarda con el superadmin que lo cargo.
  const row = page.getByRole("row").filter({ hasText: localDayLabel(IPC_LEVELS.end1.date) });
  await expect(row.getByText("Manual")).toBeVisible();
  const saved = await indexValueRow(db, "ipc", IPC_LEVELS.end1.date);
  expect(saved).toMatchObject({ valueE6: IPC_LEVELS.end1.valueE6, source: "manual" });
  expect(saved?.loadedBy).toBe(world.catalogAdmins.indices?.id);
  // L16-04: la auditoria no lleva inmobiliaria (los indices son globales).
  const audit = await db.rows<{ action: string; tenantId: string | null }>(
    `SELECT "action", "tenantId" FROM "AuditLog" WHERE "action" LIKE 'admin.index.%' AND "createdAt" > $1`,
    [new Date(S.startedAt)],
  );
  expect(audit.length).toBeGreaterThanOrEqual(5);
  expect(audit.every((a) => a.tenantId === null)).toBe(true);
  expect(await fullFingerprint(db, world.tenants.B.id)).toBe(S.bBefore);

  // Movil 375 px: sin desborde y sin violaciones graves de axe.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${smartpropUrl}/admin/indices?serie=ipc`);
  await expect(page.getByRole("heading", { level: 1, name: "Índices" })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  expect(await seriousViolations(page)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------------
// P8 · L15-05 · el corte de dia de cada inmobiliaria (I2 y I3)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P8 · L15-05/12 · a las 02:50Z es 1 de M1 en Tokyo (C emite M1) y todavia M0 en Cordoba (A no)", async ({
  world,
  db,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  const lc = req(S.lc, "el contrato de C");
  worker.clock.advanceTo(I2);
  const now = worker.clock.now();
  expect(localDayIn(TZ_CORDOBA, now)).toBe(lastDayBefore(M1));
  expect(localDayIn(TZ_TOKYO, now)).toBe(M1);

  const run = await worker.runInstallmentsGenerate({ tenantIds: [A.id, C.id] });
  expect(run.contractErrors + run.tenantErrors).toBe(0);
  expect(run.tenants).toBe(2);

  // C (Tokyo): M-1, M0 y M1, con su vencimiento el dia 10 y su asiento A.
  const c = await installmentByPeriod(db, lc.id);
  expect([...c.keys()]).toEqual([month(-1), M0, M1]);
  expect(c.get(M1)).toMatchObject({ status: "issued", dueDate: dayOf(M1, 10), total: RENT.lc });
  expect(await entriesOf(db, c.get(M1)!.issueTransactionId!)).toEqual(
    expectedIssueEntries(lc.id, req(S.ownerPersonIdC, "el propietario de C"), RENT.lc),
  );

  // A (Cordoba): todavia es el ultimo dia de M0: ningun contrato tiene cuota de M1.
  for (const key of ["lf", "lv", "ln", "li", "lj", "lr", "lk", "lm", "lq"] as const) {
    expect((await installmentByPeriod(db, lease(key).id)).has(M1), `${key}: sin cuota de M1`).toBe(
      false,
    );
  }
  // L15-12: el contrato con todas las cuotas generadas y fecha de fin pasada termino (sus borradores siguen ahi, cobrables).
  const lp = lease("lp");
  const status = await db.one<{ status: string }>(
    `SELECT "status" FROM "LeaseContract" WHERE "id" = $1`,
    [lp.id],
  );
  expect(status.status).toBe("ended");
  expect((await installmentRows(db, lp.id)).map((i) => i.status)).toEqual(["draft", "draft"]);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

test("E2E-14c · P9 · L15-05/08 y L16-09/10/11 · a las 03:10Z empieza M1 en Cordoba: A emite M1, los ajustes pasan a `proposed` y las cuotas con ajuste sin resolver esperan", async ({
  world,
  db,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  const owner = req(S.ownerPersonId, "el propietario");
  worker.clock.advanceTo(I3);
  expect(localDayIn(TZ_CORDOBA, worker.clock.now())).toBe(M1);

  // L15-05: recien ahora A emite M1 (vencimiento el dia 28 en Lf), con su asiento A.
  const generated = await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  expect(generated.contractErrors + generated.tenantErrors).toBe(0);
  const lf = (await installmentByPeriod(db, lease("lf").id)).get(M1)!;
  expect(lf).toMatchObject({ status: "issued", total: RENT.lf, dueDate: dayOf(M1, 28) });
  expect(await entriesOf(db, lf.issueTransactionId!)).toEqual(
    expectedIssueEntries(lease("lf").id, owner, RENT.lf),
  );
  // Los borradores de M1: expensas variables y total negativo.
  expect((await installmentByPeriod(db, lease("lv").id)).get(M1)).toMatchObject({
    status: "draft",
    reviewReason: "variable_amount",
  });
  expect((await installmentByPeriod(db, lease("ln").id)).get(M1)).toMatchObject({
    status: "draft",
    reviewReason: "negative_total",
  });

  // L16-23 y L15-08: los contratos con ajuste de M1 sin resolver NO tienen cuota de M1.
  expect(generated.blocked).toBeGreaterThanOrEqual(5);
  for (const key of ["li", "lj", "lr"] as const) {
    expect((await installmentByPeriod(db, lease(key).id)).has(M1), `${key}: espera su ajuste`).toBe(
      false,
    );
  }

  // `adjustments-prepare` (una vez por dia local): con los cuatro niveles cargados los ajustes pasan a `proposed`.
  const prepared = await worker.runAdjustmentsPrepare({ tenantIds: [A.id] });
  expect(prepared.promoted).toBeGreaterThanOrEqual(4);
  expect(prepared.contractErrors + prepared.tenantErrors).toBe(0);
  const expected: Array<[LeaseKey, string, number, number, number, number]> = [
    // clave, vigencia, alquiler actual, alquiler propuesto, nivel inicial, nivel final
    ["li", M1, RENT.li, 21_223_600, 100_000_000, 106_118_000],
    ["lj", M1, RENT.lj, 10_611_800, 100_000_000, 106_118_000],
    ["lr", M1, RENT.lr, 12_734_160, 100_000_000, 106_118_000],
    // L16-11: el indice bajo (102 sobre 104): el alquiler baja y exige confirmacion explicita.
    ["lk", M0, RENT.lk, 25_500_000, 104_000_000, 102_000_000],
  ];
  for (const [key, period, previous, next, start, end] of expected) {
    const [adjustment] = await adjustmentRows(db, lease(key).id);
    expect(adjustment, key).toMatchObject({
      effectivePeriod: period,
      status: "proposed",
      source: "index",
      previousAmount: previous,
      newAmount: next,
      startIndexE6: start,
      endIndexE6: end,
    });
  }
  // Lm es ICL y no hay valores: sigue esperando el indice (no se inventa).
  expect((await adjustmentRows(db, lease("lm").id))[0]).toMatchObject({
    status: "pending_index",
    newAmount: null,
  });
  // Resolver nada todavia: las cuotas siguen esperando.
  const again = await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  expect(again.issued).toBe(0);

  // Alertas por zona horaria: a las 00:10 de Cordoba todavia no (antes de las 07:00 locales); en Tokyo (12:10) si.
  const alerts = await worker.runManagementAlerts({ tenantIds: [A.id, C.id] });
  expect(alerts).toMatchObject({ skippedNotDue: 1, processed: 1 });
  const lastRun = async (tenantId: string): Promise<string | null> =>
    (
      await db.one<{ day: string | null }>(
        `SELECT "alertsLastRunOn"::text AS day FROM "ManagementSettings" WHERE "tenantId" = $1`,
        [tenantId],
      )
    ).day;
  expect(await lastRun(C.id), "el dia de C es el de Tokyo").toBe(M1);
  expect(await lastRun(A.id)).not.toBe(M1);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

async function expectDigestMail(address: string): Promise<{ text: string; html: string }> {
  let found: { text: string; html: string } | null = null;
  await expect
    .poll(
      async () => {
        const mails = (await fullMailsTo(address)).filter(
          (mail) => mail.Subject === "Resumen diario de alertas de gestión",
        );
        const last = mails.at(-1);
        found = last ? { text: last.Text, html: last.HTML } : null;
        return mails.length;
      },
      { message: "el resumen diario llega a Mailpit" },
    )
    .toBeGreaterThanOrEqual(1);
  return found!;
}

test("E2E-14c · P10 · L21 · a las 07:10 de Cordoba corren las alertas de A, una sola vez por dia, y el resumen diario llega por mail sin nombres", async ({
  world,
  db,
  worker,
}) => {
  const { A, B } = world.tenants;
  worker.clock.advanceTo(I4);
  expect(localHourIn(TZ_CORDOBA, worker.clock.now())).toBe(7);

  const first = await worker.runManagementAlerts({ tenantIds: [A.id] });
  expect(first).toMatchObject({
    processed: 1,
    digestsEnqueued: 1,
    tenantErrors: 0,
    invalidAlerts: 0,
  });
  const rows = await alertRows(db, A.id);
  const of = (key: LeaseKey, type: string) =>
    rows.filter((a) => a.contractId === lease(key).id && a.type === type);
  // Ajuste propuesto sin resolver con el periodo empezado: critica (L16-23). Indice faltante (Lm): tambien.
  for (const key of ["li", "lj", "lr", "lk"] as const) {
    expect(of(key, "adjustment_proposed"), `${key}: ajuste propuesto`).toHaveLength(1);
    expect(of(key, "adjustment_proposed")[0]).toMatchObject({
      status: "open",
      severity: "critical",
    });
  }
  expect(of("lm", "adjustment_pending_index")).toHaveLength(1);
  expect(of("lm", "adjustment_pending_index")[0]).toMatchObject({
    status: "open",
    severity: "critical",
  });
  // Cuotas en borrador (O-39): una alerta por borrador.
  expect(of("lv", "installment_draft").length).toBeGreaterThanOrEqual(2);
  expect(of("ln", "installment_draft").length).toBeGreaterThanOrEqual(1);

  // Idempotente (L21-10): la segunda pasada del mismo dia local no cambia nada.
  const total = (await alertRows(db, A.id)).length;
  const second = await worker.runManagementAlerts({ tenantIds: [A.id] });
  expect(second).toMatchObject({ skippedNotDue: 1, processed: 0, digestsEnqueued: 0 });
  expect((await alertRows(db, A.id)).length).toBe(total);

  // El resumen diario sale por el outbox: solo conteos, nunca nombres, direcciones ni montos (SEC-30, INV-14).
  const outbox = await db.rows<{ payload: Record<string, unknown> }>(
    `SELECT "payload" FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'email' AND "payload"->>'template' = 'alerts_digest'
      ORDER BY "createdAt" DESC LIMIT 1`,
    [A.id],
  );
  expect(outbox).toHaveLength(1);
  expect(JSON.stringify(outbox[0]!.payload)).not.toMatch(/@|Calle|Inquilino|Propietario/);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// Defecto GM3-12 (corregido): el resumen diario no salia. `enqueue` guarda la clave del job con el prefijo `<tenantId>:` y el handler
// del email de gestion lee el dia local con `job.idempotencyKey.split(":")[2]` (`management-email.handler.ts`, `alertsDigest`): con el
// prefijo ese elemento es el tenant y no el dia, el handler lanza «clave del resumen de alertas invalida» y el job reintenta hasta
// fallar. Corregido (BUG-GM312-1): llega un solo email al dueño, sin nombres (L21-12, D47).
test("E2E-14c · P10b · L21-12 · el resumen diario llega por mail al dueño (solo conteos, sin nombres)", async ({
  world,
  db,
  worker,
}) => {
  const { A, B } = world.tenants;
  const sent = await worker.runOnce({ tenantIds: [A.id] });
  const jobs = await db.rows<{ status: string; attempts: number; lastError: string | null }>(
    `SELECT "status", "attempts", "lastError" FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'template' = 'alerts_digest'`,
    [A.id],
  );
  expect(jobs, JSON.stringify({ sent, jobs })).toEqual([
    { status: "done", attempts: expect.any(Number), lastError: null },
  ]);
  // El asunto «Resumen diario de alertas de gestión» ya lo exige `expectDigestMail`; el cuerpo lleva conteos y la aclaracion.
  const digest = await expectDigestMail(A.owner.email);
  expect(digest.text).toMatch(/Tenés \d+ alertas abiertas de gestión al \d{2}\/\d{2}\/\d{4}/);
  expect(digest.text).toContain("este resumen no incluye nombres ni montos");
  for (const forbidden of [U, "Calle", "Inquilino", "Propietario"]) {
    expect(digest.text, `el resumen no lleva «${forbidden}»`).not.toContain(forbidden);
    expect(digest.html).not.toContain(forbidden);
  }
  expect(digest.text).toMatch(/\/panel\/gestion\/alertas/);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P11 · G5 · cuotas por la interfaz: completar un monto variable y emitir, parcial, total negativo
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P11 · L15-03/06/07/14 y O-36/O-37 · G5: el dueño completa las expensas y emite, completa el periodo parcial, y un total negativo no se emite (se descarta)", async ({
  page,
  world,
  db,
  smartpropUrl,
  worker,
}) => {
  const { A, B } = world.tenants;
  const owner = req(S.ownerPersonId, "el propietario");
  await signIn(page, smartpropUrl, world, A.owner);

  // --- Lv: tres borradores (M-1, M0 y M1) con expensas sin monto.
  const lv = lease("lv");
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${lv.id}/cuotas`);
  await expect(page.getByRole("heading", { level: 1, name: lv.address })).toBeVisible();
  await expect(
    page.getByText("Hay 3 cuotas en borrador: completalas para poder emitirlas."),
  ).toBeVisible();
  const table = page.getByRole("table", { name: "Cuotas" });
  await expect(table.getByRole("row")).toHaveCount(4); // encabezado + 3
  await expect(table.getByText("Monto variable")).toHaveCount(3);
  await expect(table.getByText("Borrador")).toHaveCount(3);
  await expect(table.getByText("Provisorio")).toHaveCount(3);

  await page.getByRole("link", { name: `Ver la cuota de ${periodLabel(month(-1))}` }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `Cuota de ${periodLabel(month(-1))}` }),
  ).toBeVisible();
  await expect(page.getByText("Falta cargar un monto variable")).toBeVisible();
  const issue = page.getByRole("button", { name: "Emitir cuota" });
  await whenHydrated(page.getByRole("button", { name: "Guardar las líneas" }));
  await expect(issue).toBeDisabled();
  await expect(
    page.getByText("Completá los montos que faltan y guardalos para poder emitirla."),
  ).toBeVisible();

  const expenses = await lineIndex(page, "description", "Expensas");
  await page.locator(`#line-${String(expenses)}-amount`).fill("2500,50");
  await clickAndWaitAction(page, page.getByRole("button", { name: "Guardar las líneas" }));
  await expect(page.getByText("Guardamos las líneas. El total quedó actualizado.")).toBeVisible();
  // Alquiler 100.000,00 + expensas 2.500,50 - descuento 10.000,00 = 92.500,50 (L15-14: el descuento resta).
  const lvTotal = RENT.lv + 250_050 - RENT.lvDiscount;
  await expect(page.getByText(moneyRe(lvTotal)).first()).toBeVisible();
  await expect(issue).toBeEnabled();

  await issue.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "¿Emitir esta cuota?" })).toBeVisible();
  await expect(dialog.getByText(moneyRe(lvTotal))).toBeVisible();
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Emitir cuota" }));
  await expect(
    page.getByText("Emitimos la cuota. Ya figura en la cuenta del inquilino."),
  ).toBeVisible();

  // Efecto en datos: emitida con su asiento A (1.4 al debe, 2.2 del propietario al haber) y su auditoria.
  const issued = (await installmentByPeriod(db, lv.id)).get(month(-1))!;
  expect(issued).toMatchObject({ status: "issued", reviewReason: null, total: lvTotal });
  expect(await entriesOf(db, issued.issueTransactionId!)).toEqual(
    expectedIssueEntries(lv.id, owner, lvTotal),
  );
  const audit = await db.rows<{ action: string }>(
    `SELECT "action" FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 ORDER BY "createdAt", "id"`,
    [A.id, issued.id],
  );
  expect(audit.map((a) => a.action)).toEqual(
    expect.arrayContaining([
      "management.installment.lines_replaced",
      "management.installment.issued",
    ]),
  );
  // Las otras dos siguen en borrador (una cuota a la vez).
  const lvRows = await installmentByPeriod(db, lv.id);
  expect(lvRows.get(M0)?.status).toBe("draft");
  expect(lvRows.get(M1)?.status).toBe("draft");

  // --- Lp: el periodo parcial no se prorratea solo: el dueño carga el alquiler que corresponde y emite.
  const lp = lease("lp");
  const lpFirst = (await installmentByPeriod(db, lp.id)).get(month(-1))!;
  await page.goto(installmentUrl(smartpropUrl, lp.id, lpFirst.id));
  await expect(page.getByText("El período está incompleto")).toBeVisible();
  await whenHydrated(page.getByRole("button", { name: "Guardar las líneas" }));
  const rent = await lineIndex(page, "kind", "rent");
  await page.locator(`#line-${String(rent)}-amount`).fill("45000,00");
  await clickAndWaitAction(page, page.getByRole("button", { name: "Guardar las líneas" }));
  await expect(page.getByText("Guardamos las líneas. El total quedó actualizado.")).toBeVisible();
  const lpIssue = page.getByRole("button", { name: "Emitir cuota" });
  await expect(lpIssue).toBeEnabled();
  await lpIssue.click();
  await clickAndWaitAction(
    page,
    page.getByRole("dialog").getByRole("button", { name: "Emitir cuota" }),
  );
  await expect(
    page.getByText("Emitimos la cuota. Ya figura en la cuenta del inquilino."),
  ).toBeVisible();
  const lpIssued = (await installmentByPeriod(db, lp.id)).get(month(-1))!;
  expect(lpIssued).toMatchObject({ status: "issued", total: 4_500_000 });
  expect(await entriesOf(db, lpIssued.issueTransactionId!)).toEqual(
    expectedIssueEntries(lp.id, owner, 4_500_000),
  );
  expect((await installmentByPeriod(db, lp.id)).get(M0)?.status).toBe("draft");

  // --- Ln (O-37): el total provisorio es negativo; la API no lo emite y la cuota sigue en borrador.
  const ln = lease("ln");
  const lnDraft = (await installmentByPeriod(db, ln.id)).get(M0)!;
  const before = await transactionCount(db, A.id);
  await page.goto(installmentUrl(smartpropUrl, ln.id, lnDraft.id));
  await expect(page.getByText("El total da negativo")).toBeVisible();
  await expect(page.getByText(moneyRe(RENT.ln - RENT.lnDiscount)).first()).toBeVisible();
  // O-37: con total menor a 1, «Emitir cuota» queda deshabilitado y la pantalla explica por que (la API tambien lo rechazaria).
  const lnIssue = page.getByRole("button", { name: "Emitir cuota" });
  await whenHydrated(lnIssue);
  await expect(lnIssue).toBeDisabled();
  await expect(page.getByText("El total tiene que ser mayor a cero para emitirla")).toBeVisible();
  await expect(page.getByText("Emitimos la cuota")).toHaveCount(0);
  expect((await installmentByPeriod(db, ln.id)).get(M0)).toMatchObject({
    status: "draft",
    issueTransactionId: null,
  });
  expect(await transactionCount(db, A.id), "una cuota negativa nunca se asienta").toBe(before);

  // ...y se descarta con confirmacion: queda anulada, sin asiento; el dialogo avisa que el periodo se vuelve a generar.
  await page.getByRole("button", { name: "Descartar borrador" }).click();
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "¿Descartar este borrador?" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText(
    "el período se vuelve a crear como borrador",
  );
  await clickAndWaitAction(
    page,
    page.getByRole("dialog").getByRole("button", { name: "Descartar borrador" }),
  );
  await expect(page.getByText("Descartamos el borrador.")).toBeVisible();
  const lnRows = await installmentRows(db, ln.id);
  expect(lnRows.find((i) => i.id === lnDraft.id)).toMatchObject({
    status: "void",
    issueTransactionId: null,
  });
  // L15 (nodo «ya existe una cuota NO ANULADA para ese periodo?») y modelo-datos §8.3.5 («una cuota anulada se puede volver a emitir»):
  // con la cuota anulada, la corrida siguiente crea un borrador nuevo para el mismo periodo. La anulada queda como historia (sin asiento).
  // El dialogo de «Descartar borrador» lo avisa (BUG-GM312-2 corregido en el texto, segun el diseño).
  await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  const afterDiscard = (await installmentRows(db, ln.id)).filter((i) => i.periodMonth === M0);
  expect(afterDiscard.map((i) => i.status).sort()).toEqual(["draft", "void"]);
  expect(afterDiscard.find((i) => i.status === "draft")).toMatchObject({
    reviewReason: "negative_total",
    issueTransactionId: null,
  });
  expect(await transactionCount(db, A.id)).toBe(before);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P12 · G12 · alertas por la interfaz
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P12 · L21 · G12: las alertas del hito aparecen con su detalle y enlace, y el dueño descarta una", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/alertas`);
  await expect(page.getByRole("heading", { level: 1, name: "Alertas" })).toBeVisible();
  const summary = page.getByRole("region", { name: "Resumen de alertas abiertas" });
  await expect(summary).toContainText(/\d+ alertas? abiertas?/);
  await expect(summary).toContainText("Ajustes por confirmar");

  const item = (key: LeaseKey): Locator =>
    page.getByRole("listitem").filter({
      has: page.getByRole("link", { name: `Contrato N.º ${String(lease(key).number)}` }),
    });
  // La bandeja pagina de a 20 y ordena por gravedad: con la mora de GM4 (`overdue`, una alerta critica por cuota vencida; el
  // catch-up de A deja decenas) las alertas de este hito pueden caer en otra pagina segun el desempate. Cada alerta se busca con el
  // filtro por tipo (el que ofrece la pantalla), asi la prueba no depende de cuantas alertas de otros tipos haya.
  const goToType = async (type: string): Promise<void> => {
    await page.goto(`${smartpropUrl}/panel/gestion/alertas?tipo=${type}`);
    await expect(page.getByRole("heading", { level: 1, name: "Alertas" })).toBeVisible();
  };

  // Ajuste propuesto (Li): critica, con su periodo y el enlace a los ajustes del contrato.
  await goToType("adjustment_proposed");
  const li = item("li").filter({ hasText: "Ajustes por confirmar" });
  await expect(li).toHaveCount(1);
  await expect(li).toContainText("Crítica");
  await expect(li).toContainText(`Ajuste de ${periodLabel(M1)} propuesto`);
  await expect(li.getByRole("link", { name: "Ver los ajustes" })).toHaveAttribute(
    "href",
    new RegExp(`/panel/gestion/ajustes\\?contrato=${lease("li").id}`),
  );
  // Indice faltante (Lm).
  await goToType("adjustment_pending_index");
  const lm = item("lm").filter({ hasText: "Ajustes a la espera de un índice" });
  await expect(lm).toHaveCount(1);
  await expect(lm).toContainText("falta un valor del índice");
  // Cuota en borrador (Lv, monto variable): enlaza a la cuota.
  await goToType("installment_draft");
  const lv = item("lv").filter({ hasText: "Cuotas en borrador" }).first();
  await expect(lv).toContainText("monto variable");
  await expect(lv.getByRole("link", { name: "Ver la cuota" })).toBeVisible();

  // El dueño descarta la alerta de borrador de Ln (M1, la que sigue abierta).
  const lnAlert = item("ln").filter({ hasText: "Cuotas en borrador" }).first();
  await expect(lnAlert).toHaveCount(1);
  const openBefore = await db.count(
    `SELECT 1 FROM "Alert" WHERE "tenantId" = $1 AND "status" = 'open'`,
    [A.id],
  );
  const dismiss = lnAlert.getByRole("button", { name: "Descartar la alerta: Cuotas en borrador" });
  await whenHydrated(dismiss);
  await clickAndWaitAction(page, dismiss);
  await expect(
    page.getByText("Descartamos la alerta. Si el problema empeora, vuelve a aparecer."),
  ).toBeVisible();
  expect(
    await db.count(`SELECT 1 FROM "Alert" WHERE "tenantId" = $1 AND "status" = 'open'`, [A.id]),
  ).toBe(openBefore - 1);
  const dismissed = await db.rows<{ id: string; contractId: string | null }>(
    `SELECT "id", "contractId" FROM "Alert" WHERE "tenantId" = $1 AND "status" = 'dismissed'`,
    [A.id],
  );
  expect(dismissed.map((a) => a.contractId)).toContain(lease("ln").id);
  const audit = await db.count(
    `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "action" = 'management.alert.dismissed'`,
    [A.id],
  );
  expect(audit).toBe(1);

  // El filtro «Descartadas» la muestra, sin boton para descartarla de nuevo.
  await page.goto(`${smartpropUrl}/panel/gestion/alertas?estado=dismissed`);
  const again = item("ln").filter({ hasText: "Cuotas en borrador" });
  await expect(again).toHaveCount(1);
  await expect(again.getByRole("button", { name: /Descartar la alerta/ })).toHaveCount(0);
  // Un filtro sin resultados explica que no hay y ofrece quitarlo.
  await page.goto(`${smartpropUrl}/panel/gestion/alertas?tipo=coverage_deficit`);
  await expect(page.getByText("No hay alertas con esos filtros")).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P13 · G7 · ajustes por la interfaz
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P13 · L16-10/12/13/18 · G7: vista previa de Li, el indice cambia (INDEX_CHANGED), se vuelve a confirmar y el aviso llega por Mailpit", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
  worker,
}) => {
  const { A, B } = world.tenants;
  const li = lease("li");
  const lessee = req(S.lessees.li, "el inquilino de Li");
  const [adjustment] = await adjustmentRows(db, li.id);
  const adminToken = await adminLogin(api, world, "gestion");
  await signIn(page, smartpropUrl, world, A.owner);

  // La pestaña «Ajustes» de la ficha lleva a la lista filtrada por contrato.
  await page.goto(`${smartpropUrl}/panel/gestion/ajustes?contrato=${li.id}`);
  await expect(page.getByText("Mostrando solo los ajustes de un contrato.")).toBeVisible();
  await page.getByRole("link", { name: `Ver el ajuste de ${li.address}` }).click();
  await expect(page).toHaveURL(new RegExp(`/panel/gestion/ajustes/${adjustment!.id}$`));
  await expect(page.getByRole("heading", { level: 1, name: li.address })).toBeVisible();

  // Vista previa: niveles, factor, variacion, alquiler actual y nuevo (L16-10).
  const preview = page.getByRole("region", { name: "Vista previa" });
  await expect(preview).toContainText("100,00");
  await expect(preview).toContainText("106,118");
  await expect(preview).toContainText("1,06118");
  await expect(preview).toContainText("+6,118");
  await expect(preview).toContainText(moneyRe(RENT.li));
  await expect(preview).toContainText(moneyRe(21_223_600));

  // El usuario abre la confirmacion; mientras tanto el superadmin corrige el nivel final (107): L16-13.
  const apply = page.getByRole("button", { name: "Aplicar ajuste" });
  await whenHydrated(apply);
  await apply.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(moneyRe(21_223_600))).toBeVisible();
  await loadIndexValue(api, adminToken, "ipc", IPC_LEVELS.end1.date, END1_CORRECTED);
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Aplicar ajuste" }));
  await expect(
    page.getByText("El índice cambió desde que viste la vista previa", { exact: false }),
  ).toBeVisible();
  expect((await adjustmentRows(db, li.id))[0]).toMatchObject({ status: "proposed" });
  // Se vuelve a mostrar con los valores nuevos.
  await expect(preview).toContainText("107,00");
  await expect(preview).toContainText("1,07");
  await expect(preview).toContainText(moneyRe(21_400_000));

  await apply.click();
  await expect(dialog.getByText(moneyRe(21_400_000))).toBeVisible();
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Aplicar ajuste" }));
  await expect(
    page.getByText(`Aplicamos el ajuste: el alquiler nuevo es`, { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(/Le avisamos al inquilino por email/)).toBeVisible();

  // Efecto en datos (L16-12): aplicado con la copia de los niveles usados, alquiler vigente nuevo y ancla en M1 (O-32).
  expect((await adjustmentRows(db, li.id))[0]).toMatchObject({
    status: "applied",
    source: "index",
    previousAmount: RENT.li,
    newAmount: 21_400_000,
    startIndexE6: IPC_LEVELS.start1.valueE6,
    endIndexE6: END1_CORRECTED,
  });
  expect(await currentRent(db, li.id)).toBe(21_400_000);
  const anchor = await db.one<{ anchor: string }>(
    `SELECT "adjustmentAnchor"::text AS anchor FROM "LeaseContract" WHERE "id" = $1`,
    [li.id],
  );
  expect(anchor.anchor).toBe(M1);
  const applied = await db.count(
    `SELECT 1 FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 AND "action" = 'management.rent_adjustment.applied'`,
    [A.id, adjustment!.id],
  );
  expect(applied).toBe(1);

  // L16-18: el aviso sale por el outbox con SOLO el id del ajuste (sin email, nombre ni montos) y el worker lo envia.
  const job = await db.rows<{ payload: Record<string, unknown> }>(
    `SELECT "payload" FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'email' AND "payload"->>'template' = 'rent_adjustment_notice'`,
    [A.id],
  );
  expect(job).toHaveLength(1);
  expect(job[0]!.payload, "el outbox no guarda datos personales: solo la etiqueta y el id").toEqual(
    {
      template: "rent_adjustment_notice",
      adjustmentId: adjustment!.id,
    },
  );
  await worker.runOnce({ tenantIds: [A.id] });
  let notice: { text: string; html: string } | null = null;
  await expect
    .poll(
      async () => {
        const mails = (await fullMailsTo(lessee.email!)).filter(
          (mail) => mail.Subject === "Actualización de tu alquiler",
        );
        notice = mails[0] ? { text: mails[0].Text, html: mails[0].HTML } : null;
        return mails.length;
      },
      { message: "el aviso de ajuste llega al inquilino" },
    )
    .toBe(1);
  expect(notice!.text).toContain("Alquiler anterior: $ 200.000,00");
  expect(notice!.text).toContain("Alquiler nuevo: $ 214.000,00");
  expect(notice!.text).toContain("Factor de actualización: 1,07000");
  // Solo el nombre del propio inquilino (el saludo): ni el inmueble, ni el propietario, ni otros inquilinos.
  for (const forbidden of ["Calle", "Propietario", req(S.lessees.lj, "el inquilino de Lj").name]) {
    expect(notice!.text, `el aviso no lleva «${forbidden}»`).not.toContain(forbidden);
  }
  // La pantalla informa que el aviso salio (se recarga el detalle).
  await page.reload();
  await expect(page.getByRole("heading", { name: "Aviso al inquilino" })).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

test("E2E-14c · P14 · L16-11/16/17/19/20 · G7: aplicar una baja con confirmacion explicita, aplicar sin email y revertir, omitir con motivo y monto manual con nota", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);
  const openAdjustment = async (key: LeaseKey): Promise<void> => {
    await page.goto(`${smartpropUrl}/panel/gestion/ajustes?contrato=${lease(key).id}`);
    await page.getByRole("link", { name: `Ver el ajuste de ${lease(key).address}` }).click();
    await expect(page.getByRole("heading", { level: 1, name: lease(key).address })).toBeVisible();
  };

  // --- Lk (L16-11): el indice bajo. La API exige la confirmacion explicita (422 sobre `acknowledgeDecrease`).
  const lk = lease("lk");
  const [lkAdjustment] = await adjustmentRows(db, lk.id);
  const noAck = await api.post(`${ADJUSTMENTS_PATH}/${lkAdjustment!.id}/apply`, {
    token: ownerA,
    data: {
      expectedStartIndexE6: IPC_LEVELS.start2.valueE6,
      expectedEndIndexE6: IPC_LEVELS.end2.valueE6,
    },
  });
  expectFail(noAck, 422);
  expect(envelope(noAck).errors?.map((e) => e.field)).toContain("acknowledgeDecrease");
  expect((await adjustmentRows(db, lk.id))[0]!.status).toBe("proposed");

  await openAdjustment("lk");
  // Su periodo (M0) ya empezo para la API: el ajuste frena la cuota y la pantalla lo dice (L16-23).
  await expect(page.getByText("La cuota de este período espera este ajuste")).toBeVisible();
  await expect(page.getByText("Este ajuste baja el alquiler").first()).toBeVisible();
  const preview = page.getByRole("region", { name: "Vista previa" });
  await expect(preview).toContainText("-1,9231");
  await whenHydrated(page.getByRole("button", { name: "Aplicar ajuste" }));
  await page.getByRole("button", { name: "Aplicar ajuste" }).click();
  const dialog = page.getByRole("dialog");
  const confirmDecrease = dialog.getByRole("button", { name: "Aplicar la baja" });
  await expect(confirmDecrease).toBeDisabled();
  await dialog
    .getByRole("checkbox", {
      name: "Entiendo que este ajuste baja el alquiler y quiero aplicarlo igual",
    })
    .check();
  await expect(confirmDecrease).toBeEnabled();
  await clickAndWaitAction(page, confirmDecrease);
  await expect(
    page.getByText("Aplicamos el ajuste: el alquiler nuevo es", { exact: false }),
  ).toBeVisible();
  // L16-19 (desactivado): este contrato no avisa al inquilino y la pantalla lo dice.
  await expect(
    page.getByText("Este contrato no avisa al inquilino de los ajustes", { exact: false }),
  ).toBeVisible();
  expect((await adjustmentRows(db, lk.id))[0]).toMatchObject({
    status: "applied",
    newAmount: 25_500_000,
    noticeSentAt: null,
  });
  expect(await currentRent(db, lk.id)).toBe(25_500_000);

  // --- Lj (L16-19 sin email, L16-20 revertir): aplicar -> la pantalla avisa que no hay email -> revertir.
  const lj = lease("lj");
  await openAdjustment("lj");
  await whenHydrated(page.getByRole("button", { name: "Aplicar ajuste" }));
  await page.getByRole("button", { name: "Aplicar ajuste" }).click();
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Aplicar ajuste" }));
  await expect(
    page.getByText("El inquilino no tiene un email cargado", { exact: false }),
  ).toBeVisible();
  expect((await adjustmentRows(db, lj.id))[0]).toMatchObject({
    status: "applied",
    newAmount: 10_700_000,
  });
  expect(await currentRent(db, lj.id)).toBe(10_700_000);
  expect(
    await db.count(
      `SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'adjustmentId' = $2`,
      [A.id, (await adjustmentRows(db, lj.id))[0]!.id],
    ),
    "sin email no se encola ningun aviso",
  ).toBe(0);

  await page.getByRole("button", { name: "Revertir ajuste" }).click();
  await expect(dialog.getByRole("heading", { name: "¿Revertir este ajuste?" })).toBeVisible();
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Revertir ajuste" }));
  await expect(
    page.getByText("Revertimos el ajuste: el alquiler volvió a", { exact: false }),
  ).toBeVisible();
  expect((await adjustmentRows(db, lj.id))[0]!.status).toBe("reverted");
  expect(await currentRent(db, lj.id), "O-31: el alquiler vuelve al anterior").toBe(RENT.lj);

  // --- Lr (L16-16): omitir con motivo; el alquiler no cambia.
  const lr = lease("lr");
  await openAdjustment("lr");
  await whenHydrated(page.getByRole("button", { name: "Omitir ajuste" }));
  await page.getByRole("button", { name: "Omitir ajuste" }).click();
  await expect(dialog.getByRole("heading", { name: "¿Omitir este ajuste?" })).toBeVisible();
  await dialog.getByLabel("Motivo").selectOption("agreed_no_adjustment");
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Omitir ajuste" }));
  await expect(
    page.getByText("Omitimos el ajuste: el alquiler no cambia", { exact: false }),
  ).toBeVisible();
  expect((await adjustmentRows(db, lr.id))[0]).toMatchObject({
    status: "skipped",
    skipReason: "agreed_no_adjustment",
  });
  expect(await currentRent(db, lr.id)).toBe(RENT.lr);

  // --- Lm (L16-17): sin indice (ICL sin valores), monto manual con nota obligatoria.
  const lm = lease("lm");
  await openAdjustment("lm");
  await expect(page.getByText("Falta un valor del índice")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aplicar ajuste" })).toHaveCount(0);
  await whenHydrated(page.getByRole("button", { name: "Cargar monto manual" }));
  await page.getByRole("button", { name: "Cargar monto manual" }).click();
  await dialog.locator("#manual-amount").fill("310000,00");
  await dialog.getByRole("button", { name: "Aplicar monto manual" }).click();
  await expect(dialog.getByText("Escribí una nota para dejar constancia")).toBeVisible();
  await dialog.locator("#manual-note").fill("Acuerdo escalonado del contrato");
  await clickAndWaitAction(page, dialog.getByRole("button", { name: "Aplicar monto manual" }));
  await expect(
    page.getByText("Aplicamos el monto manual: el alquiler nuevo es", { exact: false }),
  ).toBeVisible();
  expect((await adjustmentRows(db, lm.id))[0]).toMatchObject({
    status: "applied",
    source: "manual",
    previousAmount: RENT.lm,
    newAmount: 31_000_000,
  });
  expect(await currentRent(db, lm.id)).toBe(31_000_000);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

test("E2E-14c · P15 · L15-09 y L16-15/23 · con los ajustes resueltos las cuotas se emiten con el monto que corresponde y una cuota ya emitida impide revertir", async ({
  page,
  world,
  db,
  smartpropUrl,
  worker,
}) => {
  const { A, B } = world.tenants;
  const owner = req(S.ownerPersonId, "el propietario");
  const run = await worker.runInstallmentsGenerate({ tenantIds: [A.id] });
  expect(run.contractErrors + run.tenantErrors).toBe(0);
  const periodsOf = async (key: LeaseKey) => installmentByPeriod(db, lease(key).id);
  const check = async (key: LeaseKey, period: string, total: number): Promise<void> => {
    const row = (await periodsOf(key)).get(period);
    expect(row, `${key} ${period}`).toMatchObject({ status: "issued", total });
    expect(await entriesOf(db, row!.issueTransactionId!)).toEqual(
      expectedIssueEntries(lease(key).id, owner, total),
    );
  };
  // L15-09: la cuota sale con el alquiler nuevo (Li, Lk, Lm) o con el anterior (Lj revertido, Lr omitido: O-31).
  await check("li", M1, 21_400_000);
  await check("lj", M1, RENT.lj);
  await check("lr", M1, RENT.lr);
  await check("lk", M0, 25_500_000);
  await check("lk", M1, 25_500_000);
  await check("lm", M0, 31_000_000);
  await check("lm", M1, 31_000_000);
  // Las cuotas anteriores al ajuste conservan el alquiler que tenian (inmutables).
  await check("li", month(-1), RENT.li);
  await check("lk", month(-1), RENT.lk);
  const totals = await ledgerTotals(db, A.id);
  expect(totals.debit, "INV-01: el libro de A balancea").toBe(totals.credit);

  // L16-15: la cuota del periodo ya se emitio: revertir el ajuste de Li se rechaza y el alquiler no cambia.
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/ajustes?contrato=${lease("li").id}`);
  await page.getByRole("link", { name: `Ver el ajuste de ${lease("li").address}` }).click();
  await expect(page.getByText("Aplicado").first()).toBeVisible();
  await whenHydrated(page.getByRole("button", { name: "Revertir ajuste" }));
  await page.getByRole("button", { name: "Revertir ajuste" }).click();
  await clickAndWaitAction(
    page,
    page.getByRole("dialog").getByRole("button", { name: "Revertir ajuste" }),
  );
  await expect(
    page.getByText(
      "La cuota de ese período ya se emitió. Hay que anularla antes de cambiar el ajuste.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Ver las cuotas del contrato" }).first(),
  ).toBeVisible();
  expect((await adjustmentRows(db, lease("li").id))[0]!.status).toBe("applied");
  expect(await currentRent(db, lease("li").id)).toBe(21_400_000);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P16 · roles y aislamiento
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P16 · roles · el agente edita las lineas pero no emite, no descarta, no aplica ajustes y no ve alertas; el admin si; otra inmobiliaria recibe 404", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const adminA = await loginAs(api, world, req(A.admin, "el admin de A"));
  const agentA = await loginAs(api, world, req(A.agent, "el agente de A"));
  const ownerC = await loginAs(api, world, C.owner);

  const lv = lease("lv");
  const draft = (await installmentByPeriod(db, lv.id)).get(M0)!;
  expect(draft.status).toBe("draft");
  const alertId = (await alertRows(db, A.id)).find((a) => a.status === "open")!.id;
  const adjustmentId = (await adjustmentRows(db, lease("li").id))[0]!.id;

  // --- Agente: 403 en todo lo que decide.
  for (const call of [
    () => api.post(`${INSTALLMENTS_PATH}/${draft.id}/issue`, { token: agentA, data: {} }),
    () => api.post(`${INSTALLMENTS_PATH}/${draft.id}/void`, { token: agentA, data: {} }),
    () => api.get(ADJUSTMENTS_PATH, { token: agentA }),
    () => api.get(`${ADJUSTMENTS_PATH}/${adjustmentId}`, { token: agentA }),
    () => api.post(`${ADJUSTMENTS_PATH}/${adjustmentId}/revert`, { token: agentA, data: {} }),
    () => api.get(ALERTS_PATH, { token: agentA }),
    () => api.get(`${ALERTS_PATH}/summary`, { token: agentA }),
    () => api.post(`${ALERTS_PATH}/${alertId}/dismiss`, { token: agentA, data: {} }),
  ]) {
    const result = await call();
    expectFail(result, 403);
  }
  // ...pero lee las cuotas y completa las lineas de un borrador (el rol lo permite).
  const list = await api.get(`${INSTALLMENTS_PATH}?contractId=${lv.id}`, { token: agentA });
  expect(list.status).toBe(200);
  expect(InstallmentListDtoSchema.safeParse(envelope(list).data).success).toBe(true);
  const detail = await api.get(`${INSTALLMENTS_PATH}/${draft.id}`, { token: agentA });
  const dto = InstallmentDetailDtoSchema.parse(envelope(detail).data);
  const lines = dto.lines.map((line) => ({
    kind: line.kind,
    description: line.description,
    amount: line.kind === "expenses" ? 300_000 : (line.amount as number),
    templateId: line.templateId,
    reimbursesExpenseId: line.reimbursesExpenseId,
  }));
  const edited = await api.put(`${INSTALLMENTS_PATH}/${draft.id}/lines`, {
    token: agentA,
    data: { lines },
  });
  expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  expect((await installmentByPeriod(db, lv.id)).get(M0)!.status, "el agente no emite").toBe(
    "draft",
  );

  // --- Admin: lee alertas y ajustes (contrato de las respuestas) y puede emitir.
  const alerts = await api.get(ALERTS_PATH, { token: adminA });
  expect(alerts.status).toBe(200);
  expect(AlertListDtoSchema.safeParse(envelope(alerts).data).success).toBe(true);
  const adjustments = await api.get(`${ADJUSTMENTS_PATH}?contractId=${lease("li").id}`, {
    token: adminA,
  });
  expect(RentAdjustmentListDtoSchema.safeParse(envelope(adjustments).data).success).toBe(true);
  const adjustmentDetail = await api.get(`${ADJUSTMENTS_PATH}/${adjustmentId}`, { token: adminA });
  expect(RentAdjustmentDetailDtoSchema.safeParse(envelope(adjustmentDetail).data).success).toBe(
    true,
  );
  const issued = await api.post(`${INSTALLMENTS_PATH}/${draft.id}/issue`, {
    token: adminA,
    data: {},
  });
  expect(issued.status, JSON.stringify(issued.body)).toBe(200);
  expect((await installmentByPeriod(db, lv.id)).get(M0)).toMatchObject({
    status: "issued",
    total: RENT.lv + 300_000 - RENT.lvDiscount,
  });

  // --- Aislamiento (L16-22): C no ve nada de A y A no ve lo de C (404, nunca 403).
  const lcInstallment = (await installmentByPeriod(db, req(S.lc, "el contrato de C").id)).get(M1)!;
  for (const call of [
    () => api.get(`${INSTALLMENTS_PATH}/${draft.id}`, { token: ownerC }),
    () =>
      api.post(`${INSTALLMENTS_PATH}/${draft.id}/void`, {
        token: ownerC,
        data: { reasonCode: "entered_in_error" },
      }),
    () => api.get(`${ADJUSTMENTS_PATH}/${adjustmentId}`, { token: ownerC }),
    () => api.post(`${ADJUSTMENTS_PATH}/${adjustmentId}/revert`, { token: ownerC, data: {} }),
    () => api.post(`${ALERTS_PATH}/${alertId}/dismiss`, { token: ownerC, data: {} }),
    () => api.get(`${INSTALLMENTS_PATH}/${lcInstallment.id}`, { token: ownerA }),
  ]) {
    expectFail(await call(), 404);
  }
  // Un contrato ajeno en el filtro: o lista vacia o 404; nunca una cuota de A.
  const cList = await api.get(`${INSTALLMENTS_PATH}?contractId=${lv.id}`, { token: ownerC });
  if (cList.status === 200) expect(envelope(cList).data).toMatchObject({ total: 0 });
  else expectFail(cList, 404);

  // --- Interfaz del agente: no ve Ajustes ni Alertas y una pantalla que no le toca explica por que.
  await signIn(page, smartpropUrl, world, req(A.agent, "el agente de A"));
  await page.goto(`${smartpropUrl}/panel/gestion/contratos`);
  await expect(page.getByRole("link", { name: /^Contratos/ }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^Alertas/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Ajustes$/ })).toHaveCount(0);
  await page.goto(`${smartpropUrl}/panel/gestion/alertas`);
  await expect(page.getByText("No tenés permiso para ver esta pantalla")).toBeVisible();
  await page.goto(`${smartpropUrl}/panel/gestion/ajustes`);
  await expect(page.getByText("No tenés permiso para ver esta pantalla")).toBeVisible();
  // Un borrador (Lp M0): puede completar las lineas pero no ve «Emitir cuota» ni «Descartar borrador».
  const lpDraft = (await installmentByPeriod(db, lease("lp").id)).get(M0)!;
  await page.goto(installmentUrl(smartpropUrl, lease("lp").id, lpDraft.id));
  await expect(page.getByRole("button", { name: "Guardar las líneas" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Emitir cuota" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Descartar borrador" })).toHaveCount(0);
  await expect(
    page.getByText("Emitir o descartar una cuota lo hace el dueño o un administrador."),
  ).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P17 · movil 375 px de las pantallas nuevas
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14c · P17 · movil 375 px · cuotas, detalle del borrador, ajustes, detalle del ajuste y alertas: sin desborde y sin violaciones graves de axe", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, A.owner);
  const lpDraft = (await installmentByPeriod(db, lease("lp").id)).get(M0)!;
  const screens: Array<{ name: string; path: string; ready: (p: Page) => Locator }> = [
    {
      name: "cuotas del contrato",
      path: `/panel/gestion/contratos/${lease("lv").id}/cuotas`,
      ready: (p) => p.getByRole("table", { name: "Cuotas" }),
    },
    {
      name: "detalle de un borrador",
      path: `/panel/gestion/contratos/${lease("lp").id}/cuotas/${lpDraft.id}`,
      ready: (p) => p.getByRole("button", { name: "Guardar las líneas" }),
    },
    {
      name: "ajustes",
      path: `/panel/gestion/ajustes`,
      ready: (p) => p.getByRole("heading", { level: 1, name: "Ajustes de alquiler" }),
    },
    {
      name: "detalle de un ajuste",
      path: `/panel/gestion/ajustes/${(await adjustmentRows(db, lease("li").id))[0]!.id}`,
      ready: (p) => p.getByRole("region", { name: "Cómo se calculó" }),
    },
    {
      name: "alertas",
      path: `/panel/gestion/alertas`,
      ready: (p) => p.getByRole("region", { name: "Resumen de alertas abiertas" }),
    },
  ];
  for (const screen of screens) {
    await page.goto(`${smartpropUrl}${screen.path}`);
    await expect(screen.ready(page)).toBeVisible();
    expect(await hasHorizontalOverflow(page), `${screen.name}: sin desborde horizontal`).toBe(
      false,
    );
    expect(await seriousViolations(page), `${screen.name}: axe`).toEqual([]);
  }
  expect(A.id).not.toBe(B.id);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

test("E2E-14c · P18 · cierre · B no cambio en toda la corrida y el libro de A balancea", async ({
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  const totals = await ledgerTotals(db, A.id);
  expect(totals.debit).toBe(totals.credit);
  expect(totals.transactions).toBeGreaterThan(0);
});
