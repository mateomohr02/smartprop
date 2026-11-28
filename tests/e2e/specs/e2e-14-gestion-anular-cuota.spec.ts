import type { Locator, Page } from "@playwright/test";
import { ContractDebtDtoSchema, type AdminTenantFeaturesDto } from "@smartprop/shared";
import { expect, exclusiveWorker, test } from "../fixtures";
import {
  INSTALLMENTS_PATH,
  TZ_CORDOBA,
  entriesOf,
  expectedIssueEntries,
  installmentRows,
  shiftMonth,
  transactionCount,
  type ActiveLease,
} from "../helpers/management/installments-adjustments";
import {
  apiCreateCashAccount,
  apiPay,
  collectionsFootprint,
  createLeaseWithOwners,
  debtPath,
  installmentCollections,
  sortedLines,
  type CashAccountApi,
} from "../helpers/management/collections";
import { enableManagement, restoreOverrides } from "../helpers/management";
import {
  apiCreatePerson,
  fullFingerprint,
  ledgerBalance,
  monthStart,
  randomDni,
  today,
  uniq,
} from "../helpers/management/people-leases";
import { envelope } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import { submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";

/**
 * E2E-14e · D48 (O-54) · GM4-11b · L22 (L22-09, L22-10) · FUN-19, FUN-32 · SEC-01: «Anular cuota» por la INTERFAZ de gestion
 * inmobiliaria. Navegador real (Chromium) + API real con Postgres real y RLS. Dos inmobiliarias con la gestion: A (la actora) y C
 * (la espectadora del 404). B (sin la feature) NO debe cambiar jamas: se compara su huella completa en cada prueba.
 *
 * El spec de cobros (E2E-14d, P16) prueba la anulacion por la API; este la prueba como la hace una persona: el boton del detalle de la
 * cuota, el dialogo con el motivo codificado, el resultado en pantalla y, debajo, el libro (el asiento A de la emision queda
 * compensado y la cuenta `1.4` del contrato baja por el total de la cuota) y la deuda del contrato.
 *
 * Ramas de L22 cubiertas: L22-09 (cuota emitida sin cobros: anular, por dueño y por admin; con cobros no se ofrece y la API responde
 * 409 `INSTALLMENT_HAS_PAYMENTS`; el agente no la ve y la API responde 403) y L22-10 (anular dos veces: 409 `ALREADY_REVERSED`).
 * Los dos 409 se prueban TAMBIEN desde el dialogo (la otra persona cambia la cuota mientras el dialogo esta abierto).
 *
 * Todo es relativo a HOY en la zona de A (Cordoba); los importes se escriben a mano en centavos. Sin esperas fijas.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 20_000 });
exclusiveWorker();

const U = uniq();
const TODAY = today(TZ_CORDOBA);
const M0 = monthStart(0, TZ_CORDOBA);
const PM1 = shiftMonth(M0, -1);
const RENT = 10_000_000;
const REASON_LABEL = "Se cargó por error";

interface Shared {
  previousA: AdminTenantFeaturesDto["overrides"] | null;
  previousC: AdminTenantFeaturesDto["overrides"] | null;
  bBefore: string | null;
  bCollections: string | null;
  cBefore: string | null;
  leases: Record<string, ActiveLease>;
  bank: CashAccountApi | null;
  ownerId: string | null;
}

const S: Shared = {
  previousA: null,
  previousC: null,
  bBefore: null,
  bCollections: null,
  cBefore: null,
  leases: {},
  bank: null,
  ownerId: null,
};

function req<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Falta ${what}: corre antes la prueba que lo crea`);
  }
  return value;
}

const lease = (key: string): ActiveLease => req(S.leases[key], `el contrato ${key}`);

test.afterAll(async ({ api, world }) => {
  // Pase lo que pase, A y C quedan como estaban: sin `management`.
  const adminToken = await adminLogin(api, world, "gestion");
  setFeatures(world.tenants.A.id, []);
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

/** Animaciones de entrada terminadas: axe no evalua un elemento casi transparente. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
  );
}

const installmentUrl = (base: string, leaseId: string, installmentId: string): string =>
  `${base}/panel/gestion/contratos/${leaseId}/cuotas/${installmentId}`;

/** El boton que abre el dialogo (el del dialogo se llama igual: este es el de la pagina). */
const openButton = (page: Page): Locator =>
  page.locator("main").getByRole("button", { name: "Anular cuota", exact: true });

const dialogOf = (page: Page): Locator => page.getByRole("dialog", { name: "Anular la cuota" });

/** Abre el detalle de una cuota y su dialogo de anulacion. */
async function openVoidDialog(
  page: Page,
  base: string,
  leaseId: string,
  installmentId: string,
): Promise<Locator> {
  await page.goto(installmentUrl(base, leaseId, installmentId));
  await whenHydrated(openButton(page));
  await openButton(page).click();
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Registra si un texto llego a mostrarse alguna vez (el dialogo puede cerrarse al refrescar la pantalla). */
async function watchText(page: Page, text: string): Promise<void> {
  await page.evaluate((needle) => {
    const w = window as unknown as { __seen?: Record<string, boolean> };
    w.__seen = { ...(w.__seen ?? {}), [needle]: false };
    const check = () => {
      if (document.body.innerText.includes(needle)) w.__seen![needle] = true;
    };
    new MutationObserver(check).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, text);
}

async function wasShown(page: Page, text: string): Promise<boolean> {
  return page.evaluate(
    (needle) =>
      (window as unknown as { __seen?: Record<string, boolean> }).__seen?.[needle] === true,
    text,
  );
}

/** Elige el motivo, confirma y espera la respuesta de la Server Action. */
async function confirmVoid(page: Page, dialog: Locator): Promise<void> {
  await dialog.getByLabel("Motivo").selectOption({ label: REASON_LABEL });
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && "next-action" in response.request().headers(),
  );
  await dialog.getByRole("button", { name: "Anular cuota", exact: true }).click();
  await answered;
}

// ---------------------------------------------------------------------------------------------------------------
// P0 · Preparacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P0 · el superadmin habilita `management` en A y C; contratos con sus cuotas emitidas, una caja y un cobro parcial", async ({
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
  // El panel habla con la API que toma las features de un archivo (ver `environment.ts`).
  setFeatures(A.id, ["management"]);
  S.previousC = await enableManagement(api, adminToken, C.id);

  const ownerA = await loginAs(api, world, A.owner);
  const propietario = await apiCreatePerson(api, ownerA, {
    kind: "natural",
    name: `Propietario Anular ${U}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  S.ownerId = propietario.id;
  const make = async (key: string, startDate: string): Promise<void> => {
    S.leases[key] = await createLeaseWithOwners(api, {
      token: ownerA,
      owners: [{ personId: propietario.id, shareBp: 10_000 }],
      address: `Calle ${key} ${U} 100`,
      lesseeName: `Inquilino ${key} ${U}`,
      terms: { dueDay: 5, endDate: shiftMonth(M0, 22), startDate, baseRentAmount: RENT },
    });
  };
  // `two`: dos cuotas emitidas (M-1 y M0): se anula la vieja y la otra sigue en la deuda.
  await make("two", PM1);
  // Una sola cuota emitida: al anularla el contrato queda sin deuda y la cuenta 1.4 en cero.
  await make("admin", M0);
  await make("raceVoid", M0);
  await make("racePaid", M0);
  await make("paid", M0);
  await make("agent", M0);
  await make("mobile", M0);

  S.bank = await apiCreateCashAccount(api, ownerA, {
    name: `Banco Anular ${U}`,
    kind: "bank",
    custody: "third_party",
    currency: "ARS",
  });

  // C (la otra inmobiliaria con la gestion): un contrato con cuota emitida, para el 404 cruzado.
  const ownerC = await loginAs(api, world, C.owner);
  const propietarioC = await apiCreatePerson(api, ownerC, {
    kind: "natural",
    name: `Propietario C Anular ${U}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  S.leases.c = await createLeaseWithOwners(api, {
    token: ownerC,
    owners: [{ personId: propietarioC.id, shareBp: 10_000 }],
    address: `Calle C Anular ${U} 200`,
    lesseeName: `Inquilino C Anular ${U}`,
    terms: { dueDay: 5, endDate: shiftMonth(M0, 22), startDate: M0, baseRentAmount: RENT },
  });

  // Las cuotas emitidas (catch-up del job real con el reloj de la prueba).
  const run = await worker.runInstallmentsGenerate({ tenantIds: [A.id, C.id] });
  expect(run.contractErrors + run.tenantErrors, JSON.stringify(run)).toBe(0);
  for (const [key, count] of [
    ["two", 2],
    ["admin", 1],
    ["raceVoid", 1],
    ["racePaid", 1],
    ["paid", 1],
    ["agent", 1],
    ["mobile", 1],
    ["c", 1],
  ] as const) {
    const rows = await installmentCollections(db, lease(key).id);
    expect(
      rows.filter((r) => r.status === "issued"),
      `cuotas emitidas de ${key}`,
    ).toHaveLength(count);
  }

  // Un cobro parcial sobre `paid` (la cuota queda con cobros imputados).
  await apiPay(api, ownerA, {
    contractId: lease("paid").id,
    cashAccountId: req(S.bank, "la caja").id,
    amount: 1_000_000,
    receivedOn: TODAY,
  });
  expect(
    (await installmentCollections(db, lease("paid").id))[0]!.status,
    "la cuota con un cobro parcial queda en `partial`",
  ).toBe("partial");

  S.cBefore = await fullFingerprint(db, C.id);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P1 · L22-09 · el dueño anula una cuota emitida sin cobros
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P1 · L22-09 · el dueño anula por la interfaz una cuota emitida sin cobros: pide el motivo, la cuota pasa a «Anulada», el asiento A queda revertido y la deuda del contrato ya no la incluye", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const two = lease("two");
  const [old, current] = await installmentRows(db, two.id);
  expect(old!.periodMonth).toBe(PM1);
  expect(old!.status).toBe("issued");
  const issueLines = await entriesOf(db, old!.issueTransactionId!);
  expect(issueLines).toEqual(expectedIssueEntries(two.id, req(S.ownerId, "el propietario"), RENT));
  // Antes: las dos cuotas estan en la cuenta 1.4 del contrato y en la deuda.
  expect((await ledgerBalance(db, A.id, { code: "1.4", contractId: two.id })).net).toBe(2 * RENT);
  const debtBefore = ContractDebtDtoSchema.parse(
    envelope(await api.get(debtPath(two.id), { token })).data,
  );
  expect(debtBefore.installments.map((i) => i.installmentId).sort()).toEqual(
    [old!.id, current!.id].sort(),
  );

  await signIn(page, smartpropUrl, world, A.owner);
  const dialog = await openVoidDialog(page, smartpropUrl, two.id, old!.id);
  // El dialogo avisa lo que hace y no deja confirmar sin motivo (no llega a la API).
  await expect(dialog.getByText(/No se puede deshacer/)).toBeVisible();
  const txBefore = await transactionCount(db, A.id);
  await dialog.getByRole("button", { name: "Anular cuota", exact: true }).click();
  await expect(dialog.getByText("Elegí el motivo de la anulación.")).toBeVisible();
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  expect((await installmentRows(db, two.id))[0]!.status).toBe("issued");
  // Cancelar tampoco cambia nada.
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await expect(dialogOf(page)).toHaveCount(0);
  expect(await transactionCount(db, A.id)).toBe(txBefore);

  // Con motivo: la cuota queda anulada, el aviso de exito y la nota de la cuota anulada.
  await openButton(page).click();
  await confirmVoid(page, dialogOf(page));
  await expect(page.getByText("Anulamos la cuota. La deuda quedó compensada")).toBeVisible();
  await expect(page.getByText("Esta cuota está anulada y no suma deuda.")).toBeVisible();
  await expect(page.getByText("Anulada", { exact: true }).first()).toBeVisible();
  await expect(openButton(page)).toHaveCount(0);

  // Datos: la cuota void, un asiento de reversa con el motivo y las lineas espejo del asiento A.
  const after = await installmentRows(db, two.id);
  expect(after.map((r) => r.status)).toEqual(["void", "issued"]);
  const reversal = await db.one<{ id: string; reasonCode: string }>(
    `SELECT "id", "reasonCode" FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`,
    [old!.issueTransactionId],
  );
  expect(reversal.reasonCode).toBe("entered_in_error");
  expect(sortedLines(await entriesOf(db, reversal.id))).toEqual(
    sortedLines(
      issueLines.map((l) => ({ ...l, direction: l.direction === "debit" ? "credit" : "debit" })),
    ),
  );
  expect(await transactionCount(db, A.id)).toBe(txBefore + 1);
  // La cuenta 1.4 del contrato bajo por la cuota anulada: queda solo la de M0.
  expect((await ledgerBalance(db, A.id, { code: "1.4", contractId: two.id })).net).toBe(RENT);

  // La deuda del contrato (API) ya no incluye la anulada y la pantalla de cobro ofrece solo la vigente.
  const debtAfter = ContractDebtDtoSchema.parse(
    envelope(await api.get(debtPath(two.id), { token })).data,
  );
  expect(debtAfter.installments.map((i) => i.installmentId)).toEqual([current!.id]);
  expect(debtAfter.capitalPending).toBe(RENT);

  // Otras inmobiliarias: ni B ni C cambiaron.
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
  expect(await fullFingerprint(db, C.id)).toBe(S.cBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P2 · L22-09 · el admin anula; contrato sin deuda
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P2 · L22-09 · el admin también anula por la interfaz: la cuenta 1.4 del contrato vuelve a cero, el contrato queda sin deuda y no se puede cobrar", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const admin = req(A.admin, "el admin de A");
  const token = await loginAs(api, world, admin);
  const l = lease("admin");
  const [only] = await installmentRows(db, l.id);
  expect((await ledgerBalance(db, A.id, { code: "1.4", contractId: l.id })).net).toBe(RENT);

  await signIn(page, smartpropUrl, world, admin);
  const dialog = await openVoidDialog(page, smartpropUrl, l.id, only!.id);
  await confirmVoid(page, dialog);
  await expect(page.getByText("Esta cuota está anulada y no suma deuda.")).toBeVisible();

  expect((await installmentRows(db, l.id))[0]!.status).toBe("void");
  expect((await ledgerBalance(db, A.id, { code: "1.4", contractId: l.id })).net).toBe(0);
  const debt = ContractDebtDtoSchema.parse(envelope(await api.get(debtPath(l.id), { token })).data);
  expect(debt.installments).toEqual([]);
  expect(debt.totalDue).toBe(0);
  await page.goto(`${smartpropUrl}/panel/gestion/cobranzas/nuevo?contrato=${l.id}`);
  await expect(page.getByText("No hay nada para cobrar")).toBeVisible();

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
  expect(await fullFingerprint(db, C.id)).toBe(S.cBefore);
  expect(A.id).not.toBe(B.id);
});

// ---------------------------------------------------------------------------------------------------------------
// P3 · L22-09 · con cobros no se ofrece y la API responde 409
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P3 · L22-09 · una cuota con un cobro no ofrece «Anular cuota» y, forzada por la API, responde 409 INSTALLMENT_HAS_PAYMENTS sin tocar el libro", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const l = lease("paid");
  const [partial] = await installmentRows(db, l.id);
  expect(partial!.status).toBe("partial");
  const txBefore = await transactionCount(db, A.id);

  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(installmentUrl(smartpropUrl, l.id, partial!.id));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Cobro parcial", { exact: true }).first()).toBeVisible();
  await expect(openButton(page)).toHaveCount(0);

  // Forzada por la API: 409 con el codigo de dominio y nada cambia (O-54).
  const forced = await api.post(`${INSTALLMENTS_PATH}/${partial!.id}/void`, {
    token,
    data: { reasonCode: "entered_in_error" },
  });
  expectFail(forced, 409, "INSTALLMENT_HAS_PAYMENTS");
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  expect((await installmentRows(db, l.id))[0]!.status).toBe("partial");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await fullFingerprint(db, C.id)).toBe(S.cBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P4 · L22-10 y 409 desde el dialogo
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P4 · L22-10 · otra persona anula la cuota mientras el dialogo esta abierto: al confirmar, 409 ALREADY_REVERSED, una sola reversa y la pantalla queda con la cuota anulada", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const l = lease("raceVoid");
  const [row] = await installmentRows(db, l.id);
  await signIn(page, smartpropUrl, world, A.owner);
  const dialog = await openVoidDialog(page, smartpropUrl, l.id, row!.id);

  // Mientras tanto, otra sesion anula la misma cuota.
  const first = await api.post(`${INSTALLMENTS_PATH}/${row!.id}/void`, {
    token,
    data: { reasonCode: "duplicate" },
  });
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const txBefore = await transactionCount(db, A.id);

  await watchText(page, "Esta cuota ya estaba anulada");
  await confirmVoid(page, dialog);
  // La segunda anulacion la rechaza el servidor (409) y no crea un segundo asiento.
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  expect(
    await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`, [
      row!.issueTransactionId,
    ]),
  ).toBe(1);
  // La pantalla se refresca con el estado real: anulada, sin el boton.
  await expect(page.getByText("Esta cuota está anulada y no suma deuda.")).toBeVisible();
  await expect(openButton(page)).toHaveCount(0);
  expect(await wasShown(page, "Esta cuota ya estaba anulada"), "el mensaje del 409 se mostro").toBe(
    true,
  );
  // Por la API, repetirla da siempre 409 ALREADY_REVERSED.
  expectFail(
    await api.post(`${INSTALLMENTS_PATH}/${row!.id}/void`, {
      token,
      data: { reasonCode: "entered_in_error" },
    }),
    409,
    "ALREADY_REVERSED",
  );
});

test("E2E-14e · P5 · L22-09 · le cobran la cuota mientras el dialogo esta abierto: al confirmar, 409 INSTALLMENT_HAS_PAYMENTS, la cuota no se anula y el dialogo no deja la ficha anulada", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const token = await loginAs(api, world, A.owner);
  const l = lease("racePaid");
  const [row] = await installmentRows(db, l.id);
  await signIn(page, smartpropUrl, world, A.owner);
  const dialog = await openVoidDialog(page, smartpropUrl, l.id, row!.id);

  // Mientras tanto, se cobra una parte de la cuota por otra via.
  await apiPay(api, token, {
    contractId: l.id,
    cashAccountId: req(S.bank, "la caja").id,
    amount: 1_000_000,
    receivedOn: TODAY,
  });
  const txBefore = await transactionCount(db, A.id);

  await watchText(page, "La cuota ya tiene cobros");
  await confirmVoid(page, dialog);
  // El servidor rechaza (409): la cuota sigue con su cobro, sin reversa del asiento A.
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  expect((await installmentRows(db, l.id))[0]!.status).toBe("partial");
  expect(
    await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "reversesTransactionId" = $1`, [
      row!.issueTransactionId,
    ]),
  ).toBe(0);
  // La pantalla se refresca con el estado real: ya no se ofrece anular.
  await expect(openButton(page)).toHaveCount(0);
  await expect(page.getByText("Esta cuota está anulada y no suma deuda.")).toHaveCount(0);
  expect(await wasShown(page, "La cuota ya tiene cobros"), "el mensaje del 409 se mostro").toBe(
    true,
  );
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await fullFingerprint(db, C.id)).toBe(S.cBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P6 · roles
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P6 · L22-01 · el agente no ve «Anular cuota» y la API le responde 403 sin tocar el libro", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const agentUser = req(A.agent, "el agente de A");
  const agent = await loginAs(api, world, agentUser);
  const l = lease("agent");
  const [row] = await installmentRows(db, l.id);
  const txBefore = await transactionCount(db, A.id);

  await signIn(page, smartpropUrl, world, agentUser);
  await page.goto(installmentUrl(smartpropUrl, l.id, row!.id));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("Emitida", { exact: true }).first()).toBeVisible();
  await expect(openButton(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Anular/ })).toHaveCount(0);

  expectFail(
    await api.post(`${INSTALLMENTS_PATH}/${row!.id}/void`, {
      token: agent,
      data: { reasonCode: "entered_in_error" },
    }),
    403,
    "FORBIDDEN",
  );
  expect(await transactionCount(db, A.id)).toBe(txBefore);
  expect((await installmentRows(db, l.id))[0]!.status).toBe("issued");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await fullFingerprint(db, C.id)).toBe(S.cBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P7 · otra inmobiliaria
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P7 · SEC-01 · otra inmobiliaria: la cuota de A responde 404 a la API de C, y la de C responde 404 a la API y a la pantalla de A", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const tokenA = await loginAs(api, world, A.owner);
  const tokenC = await loginAs(api, world, C.owner);
  const [ownRow] = await installmentRows(db, lease("mobile").id);
  const [otherRow] = await installmentRows(db, lease("c").id);
  const txA = await transactionCount(db, A.id);
  const txC = await transactionCount(db, C.id);

  expectFail(
    await api.post(`${INSTALLMENTS_PATH}/${ownRow!.id}/void`, {
      token: tokenC,
      data: { reasonCode: "entered_in_error" },
    }),
    404,
  );
  expectFail(
    await api.post(`${INSTALLMENTS_PATH}/${otherRow!.id}/void`, {
      token: tokenA,
      data: { reasonCode: "entered_in_error" },
    }),
    404,
  );
  expect(await transactionCount(db, A.id)).toBe(txA);
  expect(await transactionCount(db, C.id)).toBe(txC);

  // Interfaz de A con la cuota de C: no existe para ella (el panel de C no tiene la feature en la API del navegador de la prueba).
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(installmentUrl(smartpropUrl, lease("c").id, otherRow!.id));
  await expect(page.getByRole("heading", { level: 1, name: /^No encontramos/ })).toBeVisible();
  await expect(openButton(page)).toHaveCount(0);
  expect((await installmentRows(db, lease("mobile").id))[0]!.status).toBe("issued");
  expect((await installmentRows(db, lease("c").id))[0]!.status).toBe("issued");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
});

// ---------------------------------------------------------------------------------------------------------------
// P8 · movil y accesibilidad
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P8 · movil 375 px · el detalle de la cuota y su dialogo de anulacion no se desbordan y axe no marca violaciones graves", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  const [row] = await installmentRows(db, lease("mobile").id);
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, A.owner);

  await page.goto(installmentUrl(smartpropUrl, lease("mobile").id, row!.id));
  await whenHydrated(openButton(page));
  await settle(page);
  expect(await hasHorizontalOverflow(page), "detalle de la cuota").toBe(false);
  expect(await seriousViolations(page), "detalle de la cuota: axe").toEqual([]);

  await openButton(page).click();
  const dialog = dialogOf(page);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Anular cuota", exact: true }).click();
  await expect(dialog.getByText("Elegí el motivo de la anulación.")).toBeVisible();
  await settle(page);
  expect(await hasHorizontalOverflow(page), "dialogo de anulacion").toBe(false);
  expect(await seriousViolations(page), "dialogo de anulacion: axe").toEqual([]);
  // Cabe en la pantalla: el boton de confirmar queda dentro del ancho visible.
  const box = await dialog.getByRole("button", { name: "Anular cuota", exact: true }).boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  expect((await installmentRows(db, lease("mobile").id))[0]!.status).toBe("issued");
});

// ---------------------------------------------------------------------------------------------------------------
// P9 · cierre
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14e · P9 · cierre · B y C no cambiaron en toda la corrida y el libro de A balancea", async ({
  world,
  db,
}) => {
  const { A, B, C } = world.tenants;
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await collectionsFootprint(db, B.id)).toBe(S.bCollections);
  expect(await fullFingerprint(db, C.id)).toBe(S.cBefore);
  const totals = await db.one<{ debit: string; credit: string }>(
    `SELECT coalesce(sum("amount") FILTER (WHERE "direction" = 'debit'), 0)::text AS debit,
            coalesce(sum("amount") FILTER (WHERE "direction" = 'credit'), 0)::text AS credit
       FROM "LedgerEntry" WHERE "tenantId" = $1`,
    [A.id],
  );
  expect(totals.debit).toBe(totals.credit);
});
