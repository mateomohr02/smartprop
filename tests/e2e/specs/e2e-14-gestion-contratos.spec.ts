import type { Locator, Page } from "@playwright/test";
import {
  LeaseContractDetailDtoSchema,
  PersonDtoSchema,
  TrialBalanceDtoSchema,
  type AdminTenantFeaturesDto,
} from "@smartprop/shared";
import { expect, test } from "../fixtures";
import {
  apiCreateLease,
  apiCreatePerson,
  apiCreateProperty,
  apiPostLease,
  apiUploadDocument,
  CONTRACTS_PATH,
  DOCUMENTS_PATH,
  depositCall,
  fullFingerprint,
  ledgerBalance,
  ledgerTotals,
  leaseBody,
  managementFootprint,
  monthStart,
  newKey,
  PEOPLE_PATH,
  pdfBytes,
  randomCbu,
  randomCuit,
  randomDni,
  seedThirdPartyCash,
  sha256,
  superadminVisibleRows,
  today,
  uniq,
  withBadCbu,
  withBadCheckDigit,
} from "../helpers/management/people-leases";
import {
  enableManagement,
  restoreOverrides,
  SETTINGS_PATH,
  TRIAL_BALANCE_PATH,
} from "../helpers/management";
import { envelope } from "../support/api";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import type { TestDb } from "../support/db";
import { openHydrated, submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";

/**
 * E2E-14b · D47 · GM2-10 · L14 (ramas L14-01 a L14-18) · FUN-33 · SEC-19 · SEC-38: gestion inmobiliaria v1, hito de personas,
 * contratos y documentos. Navegador real (Chromium) + API real con Postgres real y RLS, y DOS inmobiliarias: A (con la feature
 * `management`, el actor) y B (sin ella, el espectador: NO debe cambiar jamas; tambien se mira su huella en las tablas de gestion).
 * Un tercer tenant (C) recibe la feature solo para probar el 404 entre inmobiliarias con recursos que EXISTEN.
 *
 * Recorrido (serial, un solo estado compartido):
 *  P0 · el superadmin habilita `management` en A y en C; se siembran cajas de terceros en A.
 *  P1 · personas por la interfaz: propietarios, inquilino y garante, con DNI, CUIT y CBU validos; DNI, CUIT y CBU invalidos se
 *       rechazan junto al campo; documento repetido = `PERSON_DUPLICATE` con enlace a la existente (L14-04); CBU enmascarado.
 *  P2 · titulares de un inmueble por la interfaz: no suman 100 % = no se guarda; suman = se guarda; la API rechaza con 422.
 *  P3 · alta guiada del contrato en 6 pasos (reglas por regimen: Ley 27.551 con ICL fijo a 12 meses; DNU con IPC), garante, cargos,
 *       deposito y un PDF subido; borrador con numero propio y propietarios copiados (L14-08).
 *  P4 · ficha: activar (owner), contrato solapado = 409 visible, borrador eliminado, activo inmutable (FUN-33).
 *  P5 · documentos: enlace firmado de 5 minutos con nombre generico, borrar con confirmacion, tipo y tamano por la API.
 *  P6 · deposito por la API con `Idempotency-Key`: recibir, repetir, conflicto; saldos del libro al centavo.
 *  P7 · rescindir por la interfaz y devolver el deposito (reparto entre inquilino y propietarios).
 *  P8 · roles: agent (sin CBU, sin activar/rescindir/deposito, documentos solo de contrato, no borra) y admin.
 *  P9 · aislamiento: recursos de C desde A y de A desde C dan 404; el superadmin no ve datos de gestion de A (SEC-19).
 *  P10 · movil 375 px: alta del contrato y ficha, sin desborde y sin violaciones graves de axe.
 *
 * Lo que NO se prueba aca y por que esta en el informe de la tarea: L14-02 a nivel contrato (la base no deja guardar titulares que no
 * suman 100 %: se prueba en el alta de titulares), la descarga real de los bytes (el almacen falso vive en la memoria de la API:
 * se prueba la subida byte a byte con el `sha256` de la base y la URL firmada), y las cajas por la interfaz (GM4).
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });
test.use({ actionTimeout: 20_000 });

const U = uniq();
const TZ_TODAY = today();

// ---------------------------------------------------------------------------------------------------------------
// Estado compartido de la corrida (cada prueba usa lo que dejaron las anteriores)
// ---------------------------------------------------------------------------------------------------------------

interface Shared {
  previousA: AdminTenantFeaturesDto["overrides"] | null;
  previousC: AdminTenantFeaturesDto["overrides"] | null;
  // personas
  owner1: { id: string; name: string; dni: string; cbu: string; alias: string } | null;
  owner2: { id: string; name: string; dni: string } | null;
  lessee: { id: string; name: string; cuit: string } | null;
  guarantor: { id: string; name: string; dni: string } | null;
  // inmuebles
  p1: { id: string; address: string } | null;
  p2: { id: string; address: string } | null;
  p0: { id: string; address: string } | null;
  // contrato 1 (alta por la interfaz) y documento
  lease1: string | null;
  doc1: string | null;
  doc1Sha: string | null;
  // cajas
  cash1: string | null;
  cash2: string | null;
}

const S: Shared = {
  previousA: null,
  previousC: null,
  owner1: null,
  owner2: null,
  lessee: null,
  guarantor: null,
  p1: null,
  p2: null,
  p0: null,
  lease1: null,
  doc1: null,
  doc1Sha: null,
  cash1: null,
  cash2: null,
};

function req<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`Falta ${what}: corre antes la prueba que lo crea`);
  return value;
}

test.afterAll(async ({ api, world }) => {
  // Pase lo que pase, A y C quedan con las filas manuales que tenian (otras pruebas suponen que no tienen `management`).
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

const money = (centavos: number): RegExp => {
  const text = (centavos / 100).toLocaleString("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return new RegExp(text.replace(/\./g, "\\."));
};

interface PersonUi {
  name: string;
  roles: string[];
  documentType: "DNI" | "CUIT" | "CUIL";
  documentNumber: string;
  cbu?: string;
  alias?: string;
}

async function fillPerson(page: Page, person: PersonUi): Promise<void> {
  await page.getByLabel("Nombre o razón social").fill(person.name);
  for (const role of person.roles) await page.getByRole("checkbox", { name: role }).check();
  await page.getByLabel("Tipo de documento").selectOption({ label: person.documentType });
  await page.getByLabel("Número de documento").fill(person.documentNumber);
  if (person.cbu !== undefined) await page.getByLabel("CBU", { exact: true }).fill(person.cbu);
  if (person.alias !== undefined) await page.getByLabel("Alias del CBU").fill(person.alias);
}

async function createPersonUi(page: Page, smartpropUrl: string, person: PersonUi): Promise<string> {
  await openHydrated(page, `${smartpropUrl}/panel/gestion/personas/nueva`);
  await fillPerson(page, person);
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page).toHaveURL(/\/panel\/gestion\/personas\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1, name: person.name })).toBeVisible();
  return /([0-9a-f-]{36})$/.exec(page.url())?.[1] ?? "";
}

/** Elige una opcion de un campo de busqueda (combobox) escribiendo parte del texto. */
async function pickFrom(
  box: Locator,
  page: Page,
  query: string,
  option: string | RegExp,
): Promise<void> {
  await box.fill(query);
  await page.getByRole("option", { name: option }).click();
}

async function openWizard(page: Page, smartpropUrl: string): Promise<void> {
  await openHydrated(page, `${smartpropUrl}/panel/gestion/contratos/nuevo`);
  await expect(page.getByRole("heading", { level: 2, name: "Inmueble y partes" })).toBeVisible();
}

async function wizardStep1(
  page: Page,
  options: { address: string; lessee: string; guarantor?: string },
): Promise<void> {
  await pickFrom(
    page.getByRole("combobox", { name: "Inmueble", exact: true }),
    page,
    options.address,
    new RegExp(options.address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  );
  await expect(page.getByRole("region", { name: "Propietarios del inmueble" })).toBeVisible();
  await pickFrom(
    page.getByRole("combobox", { name: "Inquilino", exact: true }),
    page,
    options.lessee,
    options.lessee,
  );
  if (options.guarantor !== undefined) {
    await pickFrom(
      page.getByRole("combobox", { name: /Buscar un garante/ }),
      page,
      options.guarantor,
      options.guarantor,
    );
    await expect(page.getByRole("button", { name: `Quitar a ${options.guarantor}` })).toBeVisible();
  }
}

const NEXT = "Guardar y seguir";

async function wizardTerms(
  page: Page,
  terms: { start: string; end: string; rent: string; dueDay?: string },
): Promise<void> {
  await page.locator("#lease-start").fill(terms.start);
  await page.locator("#lease-end").fill(terms.end);
  await page.locator("#lease-rent").fill(terms.rent);
  await page.locator("#lease-due-day").fill(terms.dueDay ?? "10");
}

async function leaseRow(db: TestDb, tenantId: string, leaseId: string) {
  return db.one<{
    status: string;
    number: number;
    regime: string;
    indexType: string;
    adjustEveryMonths: number | null;
    indexLagMonths: number;
    lateFeeDailyBp: number;
    lateFeeDestination: string;
    adminFeeBp: number;
    depositAmount: string;
    depositStatus: string;
    firstInstallmentPeriod: string | null;
    adjustmentAnchor: string | null;
    activatedBy: string | null;
    terminatedOn: string | null;
    terminationReason: string | null;
    lesseeId: string;
    propertyId: string;
  }>(
    `SELECT "status", "number", "regime", "indexType", "adjustEveryMonths", "indexLagMonths", "lateFeeDailyBp",
            "lateFeeDestination", "adminFeeBp", "depositAmount"::text, "depositStatus",
            "firstInstallmentPeriod"::text, "adjustmentAnchor"::text, "activatedBy", "terminatedOn"::text,
            "terminationReason", "lesseeId", "propertyId"
       FROM "LeaseContract" WHERE "tenantId" = $1 AND "id" = $2`,
    [tenantId, leaseId],
  );
}

async function auditActions(db: TestDb, tenantId: string, entityId: string): Promise<string[]> {
  const rows = await db.rows<{ action: string }>(
    `SELECT "action" FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 ORDER BY "createdAt", "id"`,
    [tenantId, entityId],
  );
  return rows.map((row) => row.action);
}

// ---------------------------------------------------------------------------------------------------------------
// P0 · La feature y las cajas
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P0 · el superadmin habilita `management` en A y C; se siembran cajas de terceros en A", async ({
  api,
  world,
  db,
}) => {
  const { A, B, C } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const adminToken = await adminLogin(api, world, "gestion");
  S.previousA = await enableManagement(api, adminToken, A.id);
  // El panel habla con la API que toma las features de un archivo (ver `environment.ts`): la interfaz de A necesita la feature ahi tambien.
  setFeatures(A.id, ["management"]);
  S.previousC = await enableManagement(api, adminToken, C.id);

  S.cash1 = await seedThirdPartyCash(db, A.id, `Caja terceros 1 ${U}`);
  S.cash2 = await seedThirdPartyCash(db, A.id, `Caja terceros 2 ${U}`);
  expect(await db.count(`SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1`, [B.id])).toBe(0);
  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P1 · Personas por la interfaz
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P1 · L14-03/L14-04 · personas: propietarios, inquilino y garante con DNI, CUIT y CBU validados; duplicado propone la existente; CBU enmascarado", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  await signIn(page, smartpropUrl, world, A.owner);

  // --- Validacion con digito verificador: nada se guarda y el error aparece junto al campo.
  await openHydrated(page, `${smartpropUrl}/panel/gestion/personas/nueva`);
  const invalidName = `Persona Invalida ${U}`;
  await fillPerson(page, {
    name: invalidName,
    roles: ["Propietario"],
    documentType: "DNI",
    documentNumber: "123",
    cbu: withBadCbu(randomCbu()),
    alias: "alias.valido",
  });
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("El DNI debe tener entre 6 y 8 dígitos")).toBeVisible();
  await expect(page.getByText(/El CBU no es válido: debe tener 22 dígitos/)).toBeVisible();
  await page.getByLabel("Tipo de documento").selectOption({ label: "CUIT" });
  await page.getByLabel("Número de documento").fill(withBadCheckDigit(randomCuit()));
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("El CUIT no es válido")).toBeVisible();
  await expect(page).toHaveURL(`${smartpropUrl}/panel/gestion/personas/nueva`);
  expect(await db.count(`SELECT 1 FROM "Person" WHERE "name" = $1`, [invalidName])).toBe(0);

  // --- Altas validas.
  const owner1 = {
    name: `Propietario Uno ${U}`,
    dni: randomDni(),
    cbu: randomCbu(),
    alias: `uno.${U}`.slice(0, 20),
  };
  owner1.alias = owner1.alias.replace(/[^A-Za-z0-9.-]/g, "x");
  const owner1Id = await createPersonUi(page, smartpropUrl, {
    name: owner1.name,
    roles: ["Propietario"],
    documentType: "DNI",
    documentNumber: owner1.dni,
    cbu: owner1.cbu,
    alias: owner1.alias,
  });
  S.owner1 = { id: owner1Id, ...owner1 };

  // El CBU se ve enmascarado y solo se muestra cuando la persona lo pide.
  await expect(page.getByText(`••••${owner1.cbu.slice(-4)}`)).toBeVisible();
  await expect(page.getByText(owner1.cbu)).toHaveCount(0);
  await page.getByRole("button", { name: "Mostrar CBU" }).click();
  await expect(page.getByText(owner1.cbu)).toBeVisible();

  const owner2 = { name: `Propietario Dos ${U}`, dni: randomDni() };
  S.owner2 = {
    id: await createPersonUi(page, smartpropUrl, {
      name: owner2.name,
      roles: ["Propietario"],
      documentType: "DNI",
      documentNumber: owner2.dni,
    }),
    ...owner2,
  };

  const lessee = { name: `Inquilino Uno ${U}`, cuit: randomCuit("27") };
  S.lessee = {
    id: await createPersonUi(page, smartpropUrl, {
      name: lessee.name,
      roles: ["Inquilino"],
      documentType: "CUIT",
      documentNumber: lessee.cuit,
    }),
    ...lessee,
  };

  const guarantor = { name: `Garante Uno ${U}`, dni: randomDni() };
  S.guarantor = {
    id: await createPersonUi(page, smartpropUrl, {
      name: guarantor.name,
      roles: ["Garante"],
      documentType: "DNI",
      documentNumber: guarantor.dni,
    }),
    ...guarantor,
  };

  // --- Datos guardados normalizados y roles.
  const saved = await db.one<{ roles: string[]; cbu: string | null; documentNumber: string }>(
    `SELECT "roles", "cbu", "documentNumber" FROM "Person" WHERE "tenantId" = $1 AND "id" = $2`,
    [A.id, owner1Id],
  );
  expect(saved).toMatchObject({ roles: ["owner"], cbu: owner1.cbu, documentNumber: owner1.dni });
  expect(
    (
      await db.one<{ roles: string[] }>(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [
        S.lessee.id,
      ])
    ).roles,
  ).toEqual(["lessee"]);

  // --- L14-04 · el mismo documento: aviso y enlace a la existente; no se crea otra.
  await openHydrated(page, `${smartpropUrl}/panel/gestion/personas/nueva`);
  await fillPerson(page, {
    name: `Duplicado ${U}`,
    roles: ["Inquilino"],
    documentType: "DNI",
    documentNumber: owner1.dni,
  });
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText("Ya existe una persona con ese documento")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver la persona existente" })).toHaveAttribute(
    "href",
    new RegExp(`/personas/${owner1Id}$`),
  );
  expect(await db.count(`SELECT 1 FROM "Person" WHERE "name" = $1`, [`Duplicado ${U}`])).toBe(0);
  expect(
    await db.count(
      `SELECT 1 FROM "Person" WHERE "tenantId" = $1 AND "documentType" = 'dni' AND "documentNumber" = $2`,
      [A.id, owner1.dni],
    ),
  ).toBe(1);

  // --- La lista enmascara documento y CBU; la ficha completa solo la ve el owner.
  await openHydrated(page, `${smartpropUrl}/panel/gestion/personas`).catch(async () => {
    await page.goto(`${smartpropUrl}/panel/gestion/personas`);
  });
  const row = page.getByRole("row", { name: new RegExp(owner1.name) });
  await expect(row).toContainText(`••••${owner1.dni.slice(-4)}`);
  await expect(row).toContainText(`••••${owner1.cbu.slice(-4)}`);
  await expect(row).not.toContainText(owner1.cbu);

  // --- Auditoria: sin datos personales (L14-03).
  const audit = await db.rows<{ row: string }>(
    `SELECT to_jsonb(t)::text AS row FROM "AuditLog" t WHERE t."tenantId" = $1 AND t."action" LIKE 'management.person.%'`,
    [A.id],
  );
  expect(audit.length).toBeGreaterThanOrEqual(4);
  for (const { row: text } of audit) {
    for (const secret of [owner1.cbu, owner1.dni, owner1.name, lessee.cuit, lessee.name]) {
      expect(text, `AuditLog con datos personales (${secret.slice(0, 4)}…)`).not.toContain(secret);
    }
  }

  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P2 · Titulares de un inmueble
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P2 · L14-01/L14-02 · titulares: sin 100 % no se guarda (UI y API 422), con 100 % se guarda; un inmueble sin titulares no se ofrece al armar el contrato", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const owner1 = req(S.owner1, "propietario 1");
  const owner2 = req(S.owner2, "propietario 2");
  const ownerToken = await loginAs(api, world, A.owner);

  S.p1 = { id: "", address: `Av. E2E ${U} 100` };
  S.p1.id = await apiCreateProperty(api, ownerToken, S.p1.address);
  S.p2 = { id: "", address: `Calle Segunda ${U} 200` };
  S.p2.id = await apiCreateProperty(api, ownerToken, S.p2.address, [
    { personId: owner2.id, shareBp: 10_000 },
  ]);
  S.p0 = { id: "", address: `Calle Sin Titular ${U} 300` };
  S.p0.id = await apiCreateProperty(api, ownerToken, S.p0.address);
  const p1 = S.p1;

  // API: porcentajes que no suman 10000 bp -> 422 OWNER_SHARES_INVALID y nada cambia.
  const invalid = await api.put(`/api/v1/management/properties/${p1.id}/owners`, {
    token: ownerToken,
    data: {
      owners: [
        { personId: owner1.id, shareBp: 5000 },
        { personId: owner2.id, shareBp: 4000 },
      ],
    },
  });
  expectFail(invalid, 422, "OWNER_SHARES_INVALID");
  expect(await db.count(`SELECT 1 FROM "PropertyOwner" WHERE "propertyId" = $1`, [p1.id])).toBe(0);

  await signIn(page, smartpropUrl, world, A.owner);
  await openHydrated(page, `${smartpropUrl}/panel/gestion/inmuebles/${p1.id}`);
  await expect(page.getByText("Este inmueble todavía no tiene titulares cargados.")).toBeVisible();

  const titular = (n: number) => page.getByRole("group", { name: `Titular ${String(n)}` });
  await page.getByRole("button", { name: "+ Agregar titular" }).click();
  await pickFrom(
    titular(1).getByRole("combobox", { name: "Buscar persona" }),
    page,
    owner1.name,
    owner1.name,
  );
  await titular(1).getByLabel("Porcentaje").fill("50");
  await page.getByRole("button", { name: "+ Agregar titular" }).click();
  await pickFrom(
    titular(2).getByRole("combobox", { name: "Buscar persona" }),
    page,
    owner2.name,
    owner2.name,
  );
  await titular(2).getByLabel("Porcentaje").fill("40");

  // 90 %: el panel avisa que faltan 10 % y, al intentar guardar, no se guarda nada.
  await expect(page.getByTestId("owners-total-status")).toContainText(
    /Falta .*10.* para llegar a 100/,
  );
  await page.getByRole("button", { name: "Guardar titulares" }).click();
  await expect(page.getByText("Titulares guardados.")).toHaveCount(0);
  expect(await db.count(`SELECT 1 FROM "PropertyOwner" WHERE "propertyId" = $1`, [p1.id])).toBe(0);

  // 100 %: se guarda.
  await titular(2).getByLabel("Porcentaje").fill("50");
  await expect(page.getByTestId("owners-total-status")).toContainText("Suma 100 %");
  await page.getByRole("button", { name: "Guardar titulares" }).click();
  await expect(page.getByText("Titulares guardados.")).toBeVisible();
  const owners = await db.rows<{ personId: string; shareBp: number }>(
    `SELECT "personId", "shareBp" FROM "PropertyOwner" WHERE "tenantId" = $1 AND "propertyId" = $2 ORDER BY "shareBp", "personId"`,
    [A.id, p1.id],
  );
  expect(owners.map((o) => o.shareBp)).toEqual([5000, 5000]);
  expect(owners.map((o) => o.personId).sort()).toEqual([owner1.id, owner2.id].sort());
  expect(await auditActions(db, A.id, p1.id)).toContain("management.property_owners.replaced");

  // L14-01 · el inmueble sin titulares no aparece en la busqueda del contrato (solo existen los administrados) y la API lo rechaza.
  await openWizard(page, smartpropUrl);
  await page.getByRole("combobox", { name: "Inmueble", exact: true }).fill(S.p0.address);
  await expect(
    page.getByRole("status").filter({ hasText: "No encontramos inmuebles con esa búsqueda." }),
  ).toBeVisible();
  const noOwners = await apiPostLease(
    api,
    ownerToken,
    leaseBody(S.p0.id, req(S.lessee, "inquilino").id),
  );
  expectFail(noOwners, 422, "OWNERS_REQUIRED");
  expect(
    await db.count(`SELECT 1 FROM "LeaseContract" WHERE "tenantId" = $1 AND "propertyId" = $2`, [
      A.id,
      S.p0.id,
    ]),
  ).toBe(0);

  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P3 · Alta guiada del contrato (6 pasos)
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P3 · L14-05..L14-11 · alta guiada: partes, plazo, regimen (Ley 27.551 y DNU), punitorios, deposito, cargos y documento; borrador con numero y propietarios copiados", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const p1 = req(S.p1, "inmueble 1");
  const lessee = req(S.lessee, "inquilino");
  const guarantor = req(S.guarantor, "garante");
  const owner1 = req(S.owner1, "propietario 1");
  const start = monthStart(-2);
  const end = monthStart(22);

  await signIn(page, smartpropUrl, world, A.owner);
  await openWizard(page, smartpropUrl);

  // Paso 1 · inmueble con sus propietarios, inquilino y garante.
  await wizardStep1(page, { address: p1.address, lessee: lessee.name, guarantor: guarantor.name });
  const owners = page.getByRole("region", { name: "Propietarios del inmueble" });
  await expect(owners).toContainText(owner1.name);
  await expect(owners).toContainText(/50[^\d]{0,3}%/);
  await page.getByRole("button", { name: NEXT }).click();

  // Paso 2 · datos invalidos se marcan junto al campo y no crean nada (L14-07 en la interfaz).
  await expect(page.getByRole("heading", { level: 2, name: "Plazo y monto" })).toBeVisible();
  await wizardTerms(page, { start, end: start, rent: "150.000", dueDay: "31" });
  await page.getByRole("button", { name: NEXT }).click();
  await expect(page.locator("#lease-end")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#lease-due-day")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText(/entre 1 y 28/)).toBeVisible();
  expect(
    await db.count(`SELECT 1 FROM "LeaseContract" WHERE "tenantId" = $1 AND "propertyId" = $2`, [
      A.id,
      p1.id,
    ]),
  ).toBe(0);
  await page.locator("#lease-rent").fill("0");
  await page.locator("#lease-end").fill(end);
  await page.locator("#lease-due-day").fill("10");
  await page.getByRole("button", { name: NEXT }).click();
  await expect(page.locator("#lease-rent")).toHaveAttribute("aria-invalid", "true");
  await page.locator("#lease-rent").fill("150.000");
  await page.getByRole("button", { name: NEXT }).click();

  // Se creo el borrador: numero propio, propietarios copiados del inmueble y el garante (L14-08, L14-05).
  await expect(page.getByRole("heading", { level: 2, name: "Ajuste" })).toBeVisible();
  const draft = await db.one<{ id: string; number: number; status: string }>(
    `SELECT "id", "number", "status" FROM "LeaseContract" WHERE "tenantId" = $1 AND "propertyId" = $2`,
    [A.id, p1.id],
  );
  S.lease1 = draft.id;
  expect(draft.status).toBe("draft");
  expect(draft.number).toBeGreaterThanOrEqual(1);
  const signers = await db.rows<{ personId: string; shareBp: number }>(
    `SELECT "personId", "shareBp" FROM "LeaseContractOwner" WHERE "tenantId" = $1 AND "contractId" = $2`,
    [A.id, draft.id],
  );
  expect(signers.map((s) => s.shareBp)).toEqual([5000, 5000]);
  expect(
    await db.count(
      `SELECT 1 FROM "LeaseContractGuarantor" WHERE "tenantId" = $1 AND "contractId" = $2 AND "personId" = $3`,
      [A.id, draft.id, guarantor.id],
    ),
  ).toBe(1);
  expect(
    (await db.one<{ roles: string[] }>(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [lessee.id]))
      .roles,
  ).toContain("lessee");
  expect(await auditActions(db, A.id, draft.id)).toContain("management.lease.created");

  // Paso 3 · regimen: Ley 27.551 solo admite ICL y fija el ajuste en 12 meses.
  await page.locator("#lease-regime").selectOption({ label: "Ley 27.551 (ajuste anual por ICL)" });
  await expect(page.locator("#lease-index option")).toHaveText(["ICL"]);
  await expect(page.locator("#lease-adjust")).toBeDisabled();
  await expect(page.getByText("El régimen fija el ajuste cada 12 meses.")).toBeVisible();
  await page.getByRole("button", { name: NEXT }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Punitorios y honorarios" }),
  ).toBeVisible();
  expect(await leaseRow(db, A.id, draft.id)).toMatchObject({
    regime: "law27551",
    indexType: "icl",
    adjustEveryMonths: 12,
  });

  // Volver y pasar a DNU con IPC cada 3 meses (desfase por defecto: 2 meses).
  await page.getByRole("button", { name: /3 · Ajuste/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Ajuste" })).toBeVisible();
  await page.locator("#lease-regime").selectOption({ label: "DNU 70/2023 (libre)" });
  await expect(page.locator("#lease-index option")).toHaveText([
    "ICL",
    "IPC",
    "Monto fijo (sin ajuste)",
  ]);
  await page.locator("#lease-index").selectOption({ label: "IPC" });
  await page.locator("#lease-adjust").selectOption("3");
  await expect(page.locator("#lease-lag-months")).toHaveValue("2");
  await page.getByRole("button", { name: NEXT }).click();

  // Paso 4 · punitorios (0,10 % por dia a la inmobiliaria) y honorarios (5 %).
  await expect(
    page.getByRole("heading", { level: 2, name: "Punitorios y honorarios" }),
  ).toBeVisible();
  await page.locator("#lease-late-fee").fill("0,10");
  await page.locator("#lease-late-fee-to").selectOption({ label: "A la inmobiliaria" });
  await page.locator("#lease-admin-fee").fill("5");
  await page.getByRole("button", { name: NEXT }).click();

  // Paso 5 · deposito y cargos programados (uno variable, uno fijo).
  await expect(page.getByRole("heading", { level: 2, name: "Depósito y cargos" })).toBeVisible();
  await page.locator("#lease-deposit").fill("300.000");
  await page.getByRole("button", { name: "Agregar un cargo" }).click();
  await page.locator("#line-0-description").fill("Expensas ordinarias");
  await page.getByRole("button", { name: "Agregar un cargo" }).click();
  await page.locator("#line-1-kind").selectOption({ label: "Servicios" });
  await page.locator("#line-1-description").fill("Agua corriente");
  await page.locator("#line-1-amount").fill("12.000");
  await page.getByRole("button", { name: NEXT }).click();

  // Paso 6 · revision y documento.
  await expect(page.getByRole("heading", { level: 2, name: "Revisión" })).toBeVisible();
  const saved = await leaseRow(db, A.id, draft.id);
  expect(saved).toMatchObject({
    status: "draft",
    regime: "dnu70_2023",
    indexType: "ipc",
    adjustEveryMonths: 3,
    indexLagMonths: 2,
    lateFeeDailyBp: 10,
    lateFeeDestination: "agency",
    adminFeeBp: 500,
    depositAmount: "30000000",
    depositStatus: "pending",
  });
  const lines = await db.rows<{ kind: string; amount: string | null; description: string }>(
    `SELECT "kind", "amount"::text, "description" FROM "ContractLineTemplate"
      WHERE "tenantId" = $1 AND "contractId" = $2 ORDER BY "createdAt", "description"`,
    [A.id, draft.id],
  );
  expect(lines).toHaveLength(2);
  expect(lines.find((l) => l.description === "Expensas ordinarias")).toMatchObject({
    kind: "expenses",
    amount: null,
  });
  expect(lines.find((l) => l.description === "Agua corriente")).toMatchObject({
    kind: "utilities",
    amount: "1200000",
  });

  // Documentos de la revision: tipo y tamano se avisan antes de enviar; un PDF valido se guarda (L14-11).
  const input = page.getByTestId("document-file-input");
  await input.setInputFiles({
    name: "no-es-pdf.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("esto no es un pdf"),
  });
  await expect(
    page.getByText("El archivo tiene que ser un PDF, una foto JPEG o una imagen PNG."),
  ).toBeVisible();
  await input.setInputFiles({
    name: "enorme.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.concat([pdfBytes("enorme"), Buffer.alloc(10 * 1024 * 1024)]),
  });
  await expect(
    page.getByText("El archivo pesa más de 10 MB. Probá con uno más liviano."),
  ).toBeVisible();
  expect(await db.count(`SELECT 1 FROM "Document" WHERE "tenantId" = $1`, [A.id])).toBe(0);

  const bytes = pdfBytes(`contrato-${U}`);
  await input.setInputFiles({
    name: `contrato-${U}.pdf`,
    mimeType: "application/pdf",
    buffer: bytes,
  });
  await expect(page.getByText(`Subimos contrato-${U}.pdf.`)).toBeVisible();
  const doc = await db.one<{
    id: string;
    status: string;
    kind: string;
    sizeBytes: string;
    sha256: string;
    storageKey: string;
    mimeType: string;
    ownerType: string;
    ownerId: string;
  }>(
    `SELECT "id", "status", "kind", "sizeBytes"::text, "sha256", "storageKey", "mimeType", "ownerType", "ownerId"
       FROM "Document" WHERE "tenantId" = $1`,
    [A.id],
  );
  S.doc1 = doc.id;
  S.doc1Sha = sha256(bytes);
  expect(doc).toMatchObject({
    status: "available",
    kind: "contract",
    sizeBytes: String(bytes.length),
    sha256: sha256(bytes),
    mimeType: "application/pdf",
    ownerType: "lease_contract",
    ownerId: draft.id,
    storageKey: `tenants/${A.id}/documents/${doc.id}`,
  });

  // Ver el contrato: la ficha del borrador.
  await page.getByRole("button", { name: "Ver el contrato" }).click();
  await expect(page).toHaveURL(`${smartpropUrl}/panel/gestion/contratos/${draft.id}`);
  await expect(page.getByRole("heading", { level: 1, name: p1.address })).toBeVisible();
  await expect(page.getByText("Borrador", { exact: true })).toBeVisible();
  await expect(
    page.getByText(new RegExp(`Contrato N\\.º ${String(draft.number)} · `)),
  ).toBeVisible();
  await expect(page.getByText(guarantor.name)).toBeVisible();
  await expect(page.getByText("DNU 70/2023 (libre)")).toBeVisible();
  await expect(page.getByText(money(30_000_000)).first()).toBeVisible();

  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P4 · Activar y la inmutabilidad
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P4 · L14-13/L14-14/L14-16/L14-17 · activar: propietarios al firmar inmutables, contrato en el pasado desde su primer periodo, solapado = 409 visible; un borrador se borra, uno activo no", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const lease1 = req(S.lease1, "contrato 1");
  const p1 = req(S.p1, "inmueble 1");
  const owner1 = req(S.owner1, "propietario 1");
  const owner2 = req(S.owner2, "propietario 2");
  const ownerToken = await loginAs(api, world, A.owner);

  // El inmueble cambia de titulares despues de armar el borrador (70/30): el contrato conserva los que se copiaron al crearlo.
  const changed = await api.put(`/api/v1/management/properties/${p1.id}/owners`, {
    token: ownerToken,
    data: {
      owners: [
        { personId: owner1.id, shareBp: 7000 },
        { personId: owner2.id, shareBp: 3000 },
      ],
    },
  });
  expect(changed.status, JSON.stringify(changed.body)).toBe(200);

  await signIn(page, smartpropUrl, world, A.owner);
  await openHydrated(page, `${smartpropUrl}/panel/gestion/contratos/${lease1}`);
  await expect(
    page.getByText("Es un borrador: todavía no genera cuotas ni se puede cobrar."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Activar contrato" }).click();
  const dialog = page.getByRole("dialog", { name: "Activar el contrato" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Activar", exact: true }).click();
  await expect(page.getByText(/El contrato quedó activo/)).toBeVisible();
  await expect(page.getByText("Vigente", { exact: true })).toBeVisible();

  // Datos: activo, activado por el owner, primer periodo = el mes actual (el contrato empezo hace dos meses: L14-17), depositos pendiente (L14-16).
  const row = await leaseRow(db, A.id, lease1);
  expect(row.status).toBe("active");
  expect(row.activatedBy).toBe(A.owner.id);
  expect(row.firstInstallmentPeriod).toBe(monthStart(0));
  expect(row.adjustmentAnchor).toBe(monthStart(-2));
  expect(row.depositStatus).toBe("pending");
  expect(await auditActions(db, A.id, lease1)).toContain("management.lease.activated");
  const signers = await db.rows<{ shareBp: number }>(
    `SELECT "shareBp" FROM "LeaseContractOwner" WHERE "tenantId" = $1 AND "contractId" = $2`,
    [A.id, lease1],
  );
  expect(signers.map((s) => s.shareBp)).toEqual([5000, 5000]);

  // Inmutable: ni los propietarios ni las condiciones cambian, ni se borra.
  expectFail(
    await api.put(`${CONTRACTS_PATH}/${lease1}/owners`, {
      token: ownerToken,
      data: { owners: [{ personId: owner1.id, shareBp: 10_000 }] },
    }),
    409,
    "INVALID_TRANSITION",
  );
  expectFail(
    await api.put(`${CONTRACTS_PATH}/${lease1}`, {
      token: ownerToken,
      data: { baseRentAmount: 99_999_999 },
    }),
    409,
    "INVALID_TRANSITION",
  );
  expectFail(await api.call("DELETE", `${CONTRACTS_PATH}/${lease1}`, { token: ownerToken }), 409);
  expect((await leaseRow(db, A.id, lease1)).status).toBe("active");

  // L14-13 · un segundo borrador del mismo inmueble que se superpone no se puede activar: error visible, queda en borrador.
  const draft2 = await apiCreateLease(
    api,
    ownerToken,
    leaseBody(p1.id, req(S.lessee, "inquilino").id, {
      startDate: monthStart(-1),
      endDate: monthStart(23),
    }),
  );
  await openHydrated(page, `${smartpropUrl}/panel/gestion/contratos/${draft2.id}`);
  await page.getByRole("button", { name: "Activar contrato" }).click();
  await page
    .getByRole("dialog", { name: "Activar el contrato" })
    .getByRole("button", { name: "Activar", exact: true })
    .click();
  await expect(
    page.getByText(/Hay otro contrato activo en este inmueble que se superpone/),
  ).toBeVisible();
  expect((await leaseRow(db, A.id, draft2.id)).status).toBe("draft");
  // La API: mismo 409 CONTRACT_OVERLAP.
  expectFail(
    await api.post(`${CONTRACTS_PATH}/${draft2.id}/activate`, { token: ownerToken, data: {} }),
    409,
    "CONTRACT_OVERLAP",
  );

  // El borrador se elimina con confirmacion y se lleva sus hijos.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Eliminar borrador" }).click();
  await page
    .getByRole("dialog", { name: "¿Eliminar el borrador?" })
    .getByRole("button", { name: "Eliminar" })
    .click();
  await expect(page).toHaveURL(`${smartpropUrl}/panel/gestion/contratos`);
  expect(await db.count(`SELECT 1 FROM "LeaseContract" WHERE "id" = $1`, [draft2.id])).toBe(0);
  expect(
    await db.count(`SELECT 1 FROM "LeaseContractOwner" WHERE "contractId" = $1`, [draft2.id]),
  ).toBe(0);

  // La lista muestra el contrato activo.
  await expect(
    page.getByRole("row", { name: new RegExp(p1.address.replace(/\./g, "\\.")) }),
  ).toContainText("Vigente");

  // L14-03 · el aviso de la rama: una regla del regimen que la interfaz no deja armar la prueba la API (L14-06, L14-07).
  const lessee = req(S.lessee, "inquilino");
  const p2 = req(S.p2, "inmueble 2");
  expectFail(
    await apiPostLease(
      api,
      ownerToken,
      leaseBody(p2.id, lessee.id, { regime: "law27551", indexType: "ipc", adjustEveryMonths: 12 }),
    ),
    422,
    "LEASE_REGIME_MISMATCH",
  );
  expectFail(
    await apiPostLease(
      api,
      ownerToken,
      leaseBody(p2.id, lessee.id, { regime: "law27551", indexType: "icl", adjustEveryMonths: 6 }),
    ),
    422,
    "LEASE_REGIME_MISMATCH",
  );
  for (const [label, override] of [
    ["fin <= inicio", { endDate: monthStart(-3) }],
    ["monto 0", { baseRentAmount: 0 }],
    ["dia de vencimiento 29", { dueDay: 29 }],
    ["moneda invalida", { currency: "EUR" }],
  ] as const) {
    const result = await apiPostLease(api, ownerToken, leaseBody(p2.id, lessee.id, override));
    expect(result.status, `${label}: ${JSON.stringify(result.body)}`).toBe(422);
    expect(envelope(result).errors?.length ?? 0, label).toBeGreaterThan(0);
  }
  expect(
    await db.count(`SELECT 1 FROM "LeaseContract" WHERE "tenantId" = $1 AND "propertyId" = $2`, [
      A.id,
      p2.id,
    ]),
  ).toBe(0);

  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P5 · Documentos
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P5 · L14-09/L14-10/L14-11 · documentos: enlace firmado de 5 minutos con nombre generico, borrar con confirmacion, tipo y tamano verificados por la API", async ({
  page,
  api,
  playwright,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const lease1 = req(S.lease1, "contrato 1");
  const doc1 = req(S.doc1, "documento 1");
  const ownerToken = await loginAs(api, world, A.owner);

  // --- API · tipo por los primeros bytes (no por la extension) y tamano.
  const fields = { kind: "contract", ownerType: "lease_contract", ownerId: lease1 };
  const disguised = await apiUploadDocument(playwright, ownerToken, fields, {
    name: "falso.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("MZ este es un ejecutable disfrazado"),
  });
  expectFail(disguised, 422, "DOCUMENT_TYPE_NOT_ALLOWED");
  const tooBig = await apiUploadDocument(playwright, ownerToken, fields, {
    name: "grande.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.concat([pdfBytes("grande"), Buffer.alloc(10 * 1024 * 1024)]),
  });
  expectFail(tooBig, 413, "DOCUMENT_TOO_LARGE");
  expect(await db.count(`SELECT 1 FROM "Document" WHERE "tenantId" = $1`, [A.id])).toBe(1);
  // Nombre de archivo malicioso: se sanea (sin ruta ni caracteres de control) y el archivo se guarda.
  const hostile = await apiUploadDocument(playwright, ownerToken, fields, {
    name: "..\\..\\etc\\pasaporte.pdf",
    mimeType: "application/pdf",
    buffer: pdfBytes(`hostil-${U}`),
  });
  expect(hostile.status, JSON.stringify(hostile.body)).toBe(201);
  const hostileDoc = envelope(hostile).data as { id: string; fileName: string };
  expect(hostileDoc.fileName).not.toMatch(/[\\/]|\.\./);
  expect(JSON.stringify(envelope(hostile).data)).not.toContain("storageKey");

  // --- Interfaz · descargar con el enlace firmado.
  await signIn(page, smartpropUrl, world, A.owner);
  await openHydrated(page, `${smartpropUrl}/panel/gestion/contratos/${lease1}`);
  const requested: string[] = [];
  await page.route("https://fake-r2.test/**", async (route) => {
    requested.push(route.request().url());
    await route.fulfill({ status: 204 });
  });
  const before = Math.floor(Date.now() / 1000);
  await page.getByRole("button", { name: `Descargar contrato-${U}.pdf` }).click();
  await expect.poll(() => requested.length).toBe(1);
  const link = new URL(requested[0] ?? "");
  expect(link.pathname).toBe(`/tenants/${A.id}/documents/${doc1}`);
  const expires = Number(link.searchParams.get("expires"));
  expect(expires - before, "el enlace vence a los 5 minutos").toBeGreaterThan(240);
  expect(expires - before).toBeLessThanOrEqual(305);
  expect(link.searchParams.get("type")).toBe("application/pdf");
  expect(link.searchParams.get("name")).toBe(`documento-${doc1}.pdf`);
  expect(link.searchParams.get("signature")).toMatch(/^[0-9a-f]{64}$/);
  expect(link.search).not.toContain(U); // el nombre original (dato personal) no viaja en la URL
  const linkAudit = await db.rows<{ row: string }>(
    `SELECT to_jsonb(t)::text AS row FROM "AuditLog" t WHERE t."tenantId" = $1 AND t."entityId" = $2 AND t."action" = 'management.document.link_issued'`,
    [A.id, doc1],
  );
  expect(linkAudit).toHaveLength(1);
  expect(linkAudit[0]?.row).not.toContain(U);

  // El enlace por la API lleva el mismo contrato; la prueba byte a byte de lo guardado es el sha256 de la base (ver P3).
  const apiLink = await api.get(`${DOCUMENTS_PATH}/${doc1}/link`, { token: ownerToken });
  expect(apiLink.status, JSON.stringify(apiLink.body)).toBe(200);
  expect(
    (await db.one<{ sha256: string }>(`SELECT "sha256" FROM "Document" WHERE "id" = $1`, [doc1]))
      .sha256,
  ).toBe(S.doc1Sha);

  // --- Borrar con confirmacion: cancelar no borra; confirmar borra (logico) y el enlace ya no se entrega.
  await page.getByRole("button", { name: `Eliminar contrato-${U}.pdf` }).click();
  const confirm = page.getByRole("dialog", { name: "¿Eliminar el documento?" });
  await confirm.getByRole("button", { name: "Cancelar" }).click();
  expect(
    (await db.one<{ status: string }>(`SELECT "status" FROM "Document" WHERE "id" = $1`, [doc1]))
      .status,
  ).toBe("available");
  await page.getByRole("button", { name: `Eliminar contrato-${U}.pdf` }).click();
  await confirm.getByRole("button", { name: "Eliminar" }).click();
  await expect(page.getByText("Eliminamos el documento.")).toBeVisible();
  const deleted = await db.one<{ status: string; deletedAt: string | null }>(
    `SELECT "status", "deletedAt"::text FROM "Document" WHERE "id" = $1`,
    [doc1],
  );
  expect(deleted.status).toBe("deleted");
  expect(deleted.deletedAt).not.toBeNull();
  expectFail(
    await api.get(`${DOCUMENTS_PATH}/${doc1}/link`, { token: ownerToken }),
    409,
    "DOCUMENT_NOT_AVAILABLE",
  );
  expect(await auditActions(db, A.id, doc1)).toContain("management.document.deleted");
  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P6 · Deposito por la API con `Idempotency-Key`
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P6 · L14-15 · deposito recibido por la API: asiento F, saldos del libro al centavo, reintento identico = mismo resultado, conflicto = 409", async ({
  api,
  world,
  db,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const lease1 = req(S.lease1, "contrato 1");
  const cash1 = req(S.cash1, "caja 1");
  const cash2 = req(S.cash2, "caja 2");
  const ownerToken = await loginAs(api, world, A.owner);
  const own = await seedThirdPartyCash(db, A.id, `Caja propia ${U}`, "ARS", "own");
  const usd = await seedThirdPartyCash(db, A.id, `Caja USD ${U}`, "USD");
  const receivedOn = TZ_TODAY;
  const body = { cashAccountId: cash1, receivedOn };
  const ledgerBefore = await ledgerTotals(db, A.id);

  // Sin `Idempotency-Key`: 422 y el libro no se toca.
  const noKey = await depositCall(api, ownerToken, lease1, "receive", body, null);
  expect(noKey.status, JSON.stringify(noKey.body)).toBe(422);
  // Caja propia o de otra moneda: el deposito solo se mueve con una caja de terceros en la moneda del contrato.
  expectFail(
    await depositCall(
      api,
      ownerToken,
      lease1,
      "receive",
      { cashAccountId: own, receivedOn },
      newKey(),
    ),
    422,
    "CASH_ACCOUNT_CUSTODY_INVALID",
  );
  expectFail(
    await depositCall(
      api,
      ownerToken,
      lease1,
      "receive",
      { cashAccountId: usd, receivedOn },
      newKey(),
    ),
    422,
    "CURRENCY_MISMATCH",
  );
  expect(await ledgerTotals(db, A.id)).toEqual(ledgerBefore);

  // Recibir.
  const key = newKey();
  const received = await depositCall(api, ownerToken, lease1, "receive", body, key);
  expect(received.status, JSON.stringify(received.body)).toBe(200);
  expect(LeaseContractDetailDtoSchema.parse(envelope(received).data).depositStatus).toBe("held");
  const afterReceive = await ledgerTotals(db, A.id);
  expect(afterReceive.transactions).toBe(ledgerBefore.transactions + 1);
  expect(afterReceive.debit - ledgerBefore.debit).toBe(30_000_000);
  expect(afterReceive.credit - ledgerBefore.credit).toBe(30_000_000);
  expect(await ledgerBalance(db, A.id, { code: "2.3", contractId: lease1 })).toMatchObject({
    debit: 0,
    credit: 30_000_000,
  });
  const tx = await db.one<{ kind: string; occurredOn: string }>(
    `SELECT "kind", "occurredOn"::text FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "sourceId" = $2 AND "kind" = 'deposit_received'`,
    [A.id, lease1],
  );
  expect(tx).toMatchObject({ kind: "deposit_received", occurredOn: receivedOn });

  // Balance de comprobacion del producto: la caja de terceros y el pasivo del deposito, al centavo, y cuadra.
  const trial = await api.get(TRIAL_BALANCE_PATH, { token: ownerToken });
  expect(trial.status, JSON.stringify(trial.body)).toBe(200);
  const balance = TrialBalanceDtoSchema.parse(envelope(trial).data);
  const ars = balance.currencies.find((c) => c.currency === "ARS");
  expect(ars?.balanced).toBe(true);
  expect(ars?.rows.find((r) => r.account.cashAccountId === cash1)).toMatchObject({
    debitBalance: 30_000_000,
    creditBalance: 0,
  });
  expect(
    ars?.rows.find((r) => r.account.code === "2.3" && r.account.contractId === lease1),
  ).toMatchObject({
    debitBalance: 0,
    creditBalance: 30_000_000,
  });

  // Reintento identico (misma clave y mismo cuerpo, como tras un corte de red): mismo resultado y el libro no cambia.
  const replay = await depositCall(api, ownerToken, lease1, "receive", body, key);
  expect(replay.status, JSON.stringify(replay.body)).toBe(200);
  expect(LeaseContractDetailDtoSchema.parse(envelope(replay).data)).toEqual(
    LeaseContractDetailDtoSchema.parse(envelope(received).data),
  );
  expect(await ledgerTotals(db, A.id)).toEqual(afterReceive);

  // Misma operacion con otra caja: 409 IDEMPOTENCY_CONFLICT y el libro no cambia.
  expectFail(
    await depositCall(
      api,
      ownerToken,
      lease1,
      "receive",
      { cashAccountId: cash2, receivedOn },
      newKey(),
    ),
    409,
    "IDEMPOTENCY_CONFLICT",
  );
  expect(await ledgerTotals(db, A.id)).toEqual(afterReceive);
  expect(
    await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "sourceId" = $2`, [
      A.id,
      lease1,
    ]),
  ).toBe(1);
  expect(await auditActions(db, A.id, lease1)).toContain("management.lease.deposit_received");
  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P7 · Rescindir y devolver el deposito
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P7 · rescindir por la interfaz y devolver el deposito (inquilino y propietarios) por la API, con saldos al centavo y reintento identico", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const lease1 = req(S.lease1, "contrato 1");
  const cash1 = req(S.cash1, "caja 1");
  const owner1 = req(S.owner1, "propietario 1");
  const owner2 = req(S.owner2, "propietario 2");
  const ownerToken = await loginAs(api, world, A.owner);

  await signIn(page, smartpropUrl, world, A.owner);
  await openHydrated(page, `${smartpropUrl}/panel/gestion/contratos/${lease1}`);
  await page.getByRole("button", { name: "Rescindir contrato" }).click();
  const dialog = page.getByRole("dialog", { name: "Rescindir el contrato" });
  await dialog.getByLabel("Motivo").selectOption({ label: "Pedido del inquilino" });
  await dialog.getByRole("button", { name: "Rescindir", exact: true }).click();
  await expect(page.getByText("El contrato quedó rescindido.")).toBeVisible();
  await expect(page.getByText("Rescindido", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Rescindir contrato" })).toHaveCount(0);
  expect(await leaseRow(db, A.id, lease1)).toMatchObject({
    status: "terminated",
    terminatedOn: TZ_TODAY,
    terminationReason: "lessee_request",
  });
  expect(await auditActions(db, A.id, lease1)).toContain("management.lease.terminated");
  // Ya terminado: no se vuelve a rescindir.
  expectFail(
    await api.post(`${CONTRACTS_PATH}/${lease1}/terminate`, {
      token: ownerToken,
      data: { terminatedOn: TZ_TODAY, reason: "other" },
    }),
    409,
    "INVALID_TRANSITION",
  );

  // Devolucion: el reparto tiene que sumar el deposito entero.
  const ledgerBefore = await ledgerTotals(db, A.id);
  const split = {
    cashAccountId: cash1,
    returnedOn: TZ_TODAY,
    toLesseeAmount: 25_000_000,
    toOwnersAmount: 5_000_000,
  };
  const bad = await depositCall(
    api,
    ownerToken,
    lease1,
    "return",
    { ...split, toOwnersAmount: 4_000_000 },
    newKey(),
  );
  expect(bad.status, JSON.stringify(bad.body)).toBe(422);
  expect(await ledgerTotals(db, A.id)).toEqual(ledgerBefore);

  const key = newKey();
  const returned = await depositCall(api, ownerToken, lease1, "return", split, key);
  expect(returned.status, JSON.stringify(returned.body)).toBe(200);
  expect(LeaseContractDetailDtoSchema.parse(envelope(returned).data).depositStatus).toBe(
    "returned",
  );
  const afterReturn = await ledgerTotals(db, A.id);
  expect(afterReturn.transactions).toBe(ledgerBefore.transactions + 1);
  expect(afterReturn.debit).toBe(afterReturn.credit); // el libro entero balancea
  // Saldos al centavo: el deposito se cancela; la caja conserva los 50.000 de los propietarios; cada uno (50 %) tiene 25.000.
  expect(await ledgerBalance(db, A.id, { code: "2.3", contractId: lease1 })).toMatchObject({
    debit: 30_000_000,
    credit: 30_000_000,
    net: 0,
  });
  expect(await ledgerBalance(db, A.id, { code: "2.1", personId: owner1.id })).toMatchObject({
    credit: 2_500_000,
    net: -2_500_000,
  });
  expect(await ledgerBalance(db, A.id, { code: "2.1", personId: owner2.id })).toMatchObject({
    credit: 2_500_000,
    net: -2_500_000,
  });
  const trial = TrialBalanceDtoSchema.parse(
    envelope(await api.get(TRIAL_BALANCE_PATH, { token: ownerToken })).data,
  );
  const ars = trial.currencies.find((c) => c.currency === "ARS");
  expect(ars?.balanced).toBe(true);
  expect(ars?.rows.find((r) => r.account.cashAccountId === cash1)).toMatchObject({
    debitBalance: 5_000_000,
    creditBalance: 0,
  });

  // Reintento identico: mismo resultado, sin un asiento nuevo. Otro reparto con la misma operacion: 409.
  const replay = await depositCall(api, ownerToken, lease1, "return", split, key);
  expect(replay.status, JSON.stringify(replay.body)).toBe(200);
  expect(await ledgerTotals(db, A.id)).toEqual(afterReturn);
  expectFail(
    await depositCall(
      api,
      ownerToken,
      lease1,
      "return",
      { ...split, toLesseeAmount: 30_000_000, toOwnersAmount: 0 },
      newKey(),
    ),
    409,
    "IDEMPOTENCY_CONFLICT",
  );
  expect(await ledgerTotals(db, A.id)).toEqual(afterReturn);
  expect(await auditActions(db, A.id, lease1)).toContain("management.lease.deposit_returned");

  // La ficha muestra el deposito devuelto.
  await openHydrated(page, `${smartpropUrl}/panel/gestion/contratos/${lease1}`).catch(async () => {
    await page.goto(`${smartpropUrl}/panel/gestion/contratos/${lease1}`);
  });
  await expect(page.getByText("Devuelto", { exact: true })).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P8 · Roles
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P8 · L14-12 · roles: el agent arma borradores pero no activa, rescinde ni toca el deposito; sin CBU; documentos solo de contrato y sin borrar; el admin activa", async ({
  page,
  api,
  playwright,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const p2 = req(S.p2, "inmueble 2");
  const guarantor = req(S.guarantor, "garante");
  const owner1 = req(S.owner1, "propietario 1");
  const cash2 = req(S.cash2, "caja 2");
  const ownerToken = await loginAs(api, world, A.owner);
  const adminToken = await loginAs(api, world, A.admin!);
  const agentToken = await loginAs(api, world, A.agent!);

  // --- SEC-38 · el CBU no viaja al agent; al owner, enmascarado en la lista y completo en el detalle.
  const agentList = await api.get(`${PEOPLE_PATH}?q=${encodeURIComponent(owner1.name)}`, {
    token: agentToken,
  });
  expect(agentList.status, JSON.stringify(agentList.body)).toBe(200);
  expect(JSON.stringify(agentList.body)).not.toContain("cbu");
  expect(JSON.stringify(agentList.body)).not.toContain(owner1.cbu);
  const agentDetail = await api.get(`${PEOPLE_PATH}/${owner1.id}`, { token: agentToken });
  expect(agentDetail.status).toBe(200);
  expect(JSON.stringify(agentDetail.body)).not.toContain(owner1.cbu);
  expect(Object.keys(envelope(agentDetail).data as object)).not.toContain("cbu");
  const ownerDetail = PersonDtoSchema.parse(
    envelope(await api.get(`${PEOPLE_PATH}/${owner1.id}`, { token: ownerToken })).data,
  );
  expect(ownerDetail.cbu).toBe(owner1.cbu);
  const ownerList = await api.get(`${PEOPLE_PATH}?q=${encodeURIComponent(owner1.name)}`, {
    token: ownerToken,
  });
  expect(JSON.stringify(ownerList.body)).not.toContain(owner1.cbu);
  expect(JSON.stringify(ownerList.body)).toContain(`••••${owner1.cbu.slice(-4)}`);
  // El agent no puede cargar un CBU (403) ni archivar personas (403).
  expectFail(
    await api.put(`${PEOPLE_PATH}/${owner1.id}`, { token: agentToken, data: { cbu: randomCbu() } }),
    403,
  );
  expectFail(
    await api.post(`${PEOPLE_PATH}/${owner1.id}/archive`, { token: agentToken, data: {} }),
    403,
  );
  expect(
    (await db.one<{ cbu: string }>(`SELECT "cbu" FROM "Person" WHERE "id" = $1`, [owner1.id])).cbu,
  ).toBe(owner1.cbu);

  // --- El agent arma un borrador (Ley 27.551, con deposito) con un garante que pasa a ser inquilino (L14-05).
  const draft = await apiCreateLease(
    api,
    agentToken,
    leaseBody(p2.id, guarantor.id, {
      regime: "law27551",
      indexType: "icl",
      adjustEveryMonths: 12,
      depositAmount: 10_000_000,
      startDate: monthStart(-1),
      endDate: monthStart(35),
    }),
  );
  expect(
    (
      await db.one<{ roles: string[] }>(`SELECT "roles" FROM "Person" WHERE "id" = $1`, [
        guarantor.id,
      ])
    ).roles.sort(),
  ).toEqual(["guarantor", "lessee"]);

  // --- L14-12 · el agent no puede activar, rescindir ni mover el deposito; ni borrar el borrador.
  expectFail(
    await api.post(`${CONTRACTS_PATH}/${draft.id}/activate`, { token: agentToken, data: {} }),
    403,
    "FORBIDDEN",
  );
  expectFail(
    await api.post(`${CONTRACTS_PATH}/${draft.id}/terminate`, {
      token: agentToken,
      data: { terminatedOn: TZ_TODAY, reason: "other" },
    }),
    403,
    "FORBIDDEN",
  );
  expectFail(
    await depositCall(
      api,
      agentToken,
      draft.id,
      "receive",
      { cashAccountId: cash2, receivedOn: TZ_TODAY },
      newKey(),
    ),
    403,
    "FORBIDDEN",
  );
  expectFail(
    await api.call("DELETE", `${CONTRACTS_PATH}/${draft.id}`, { token: agentToken }),
    403,
    "FORBIDDEN",
  );
  expect((await leaseRow(db, A.id, draft.id)).status).toBe("draft");

  // --- Pantalla del agent: ficha sin los botones de activar, rescindir ni eliminar; aviso de rol.
  await signIn(page, smartpropUrl, world, A.agent!);
  await openHydrated(page, `${smartpropUrl}/panel/gestion/contratos/${draft.id}`).catch(
    async () => {
      await page.goto(`${smartpropUrl}/panel/gestion/contratos/${draft.id}`);
    },
  );
  await expect(page.getByRole("heading", { level: 1, name: p2.address })).toBeVisible();
  await expect(page.getByRole("link", { name: "Seguir editando" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Activar contrato" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Eliminar borrador" })).toHaveCount(0);
  await expect(page.getByText(/Tu rol puede armar borradores/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Registrar recepción" })).toHaveCount(0);

  // --- Documentos del agent: sube un contrato (UI), lo descarga, no ve el boton de borrar.
  const bytes = pdfBytes(`agente-${U}`);
  await page.getByTestId("document-file-input").setInputFiles({
    name: `anexo-${U}.pdf`,
    mimeType: "application/pdf",
    buffer: bytes,
  });
  await expect(page.getByText(`Subimos anexo-${U}.pdf.`)).toBeVisible();
  await expect(page.getByRole("button", { name: `Descargar anexo-${U}.pdf` })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Eliminar anexo/ })).toHaveCount(0);
  const agentDoc = await db.one<{ id: string; uploadedBy: string }>(
    `SELECT "id", "uploadedBy" FROM "Document" WHERE "tenantId" = $1 AND "ownerId" = $2 AND "status" = 'available'`,
    [A.id, draft.id],
  );
  expect(agentDoc.uploadedBy).toBe(A.agent!.id);
  expectFail(
    await api.call("DELETE", `${DOCUMENTS_PATH}/${agentDoc.id}`, { token: agentToken }),
    403,
    "FORBIDDEN",
  );
  expect(
    (await api.call("DELETE", `${DOCUMENTS_PATH}/${agentDoc.id}`, { token: adminToken })).status,
  ).toBe(204);

  // API: el agent solo sube `contract` de un contrato, y no ve ni baja los de identidad.
  const lease = { ownerType: "lease_contract", ownerId: draft.id };
  const identityByAgent = await apiUploadDocument(
    playwright,
    agentToken,
    { kind: "identity", ...lease },
    {
      name: "dni.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes("dni"),
    },
  );
  expectFail(identityByAgent, 403, "FORBIDDEN");
  const personByAgent = await apiUploadDocument(
    playwright,
    agentToken,
    { kind: "contract", ownerType: "person", ownerId: guarantor.id },
    { name: "x.pdf", mimeType: "application/pdf", buffer: pdfBytes("persona") },
  );
  expectFail(personByAgent, 403, "FORBIDDEN");
  const identityByOwner = await apiUploadDocument(
    playwright,
    ownerToken,
    { kind: "identity", ...lease },
    {
      name: `dni-${U}.pdf`,
      mimeType: "application/pdf",
      buffer: pdfBytes(`dni-${U}`),
    },
  );
  expect(identityByOwner.status, JSON.stringify(identityByOwner.body)).toBe(201);
  const identityId = (envelope(identityByOwner).data as { id: string }).id;
  const agentDocs = await api.get(
    `${DOCUMENTS_PATH}?ownerType=lease_contract&ownerId=${draft.id}`,
    { token: agentToken },
  );
  expect(agentDocs.status).toBe(200);
  expect(JSON.stringify(agentDocs.body)).not.toContain(identityId);
  const ownerDocs = await api.get(
    `${DOCUMENTS_PATH}?ownerType=lease_contract&ownerId=${draft.id}`,
    { token: ownerToken },
  );
  expect(JSON.stringify(ownerDocs.body)).toContain(identityId);
  expectFail(
    await api.get(`${DOCUMENTS_PATH}/${identityId}/link`, { token: agentToken }),
    403,
    "FORBIDDEN",
  );
  expectFail(
    await api.get(`${DOCUMENTS_PATH}?ownerType=person&ownerId=${guarantor.id}`, {
      token: agentToken,
    }),
    403,
    "FORBIDDEN",
  );

  // --- El admin activa con el deposito recibido en el mismo paso (L14-15) y el libro lo refleja.
  const totalsBefore = await ledgerTotals(db, A.id);
  const activated = await api.post(`${CONTRACTS_PATH}/${draft.id}/activate`, {
    token: adminToken,
    data: { deposit: { cashAccountId: cash2, receivedOn: TZ_TODAY } },
  });
  expect(activated.status, JSON.stringify(activated.body)).toBe(200);
  const detail = LeaseContractDetailDtoSchema.parse(envelope(activated).data);
  expect(detail).toMatchObject({ status: "active", depositStatus: "held" });
  expect((await leaseRow(db, A.id, draft.id)).activatedBy).toBe(A.admin!.id);
  const totalsAfter = await ledgerTotals(db, A.id);
  expect(totalsAfter.transactions).toBe(totalsBefore.transactions + 1);
  expect(totalsAfter.debit - totalsBefore.debit).toBe(10_000_000);
  expect(await ledgerBalance(db, A.id, { code: "2.3", contractId: draft.id })).toMatchObject({
    credit: 10_000_000,
  });
  // Un contrato con el deposito todavia pendiente (borrador): ni se recibe ni se devuelve (L14-16: se registra despues, con el activo).
  const pending = await apiCreateLease(
    api,
    ownerToken,
    leaseBody(p2.id, guarantor.id, {
      depositAmount: 5_000_000,
      startDate: monthStart(40),
      endDate: monthStart(60),
    }),
  );
  expect((await leaseRow(db, A.id, pending.id)).depositStatus).toBe("pending");
  const totalsPending = await ledgerTotals(db, A.id);
  expectFail(
    await depositCall(
      api,
      ownerToken,
      pending.id,
      "receive",
      { cashAccountId: cash2, receivedOn: TZ_TODAY },
      newKey(),
    ),
    409,
    "INVALID_TRANSITION",
  );
  expectFail(
    await depositCall(
      api,
      ownerToken,
      pending.id,
      "return",
      { cashAccountId: cash2, returnedOn: TZ_TODAY, toLesseeAmount: 5_000_000, toOwnersAmount: 0 },
      newKey(),
    ),
    409,
    "INVALID_TRANSITION",
  );
  expect(await ledgerTotals(db, A.id)).toEqual(totalsPending);

  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P9 · Aislamiento y superadmin
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P9 · L14-18 · SEC-19 · recursos de otra inmobiliaria dan 404 (nunca 403); el superadmin no ve datos de gestion de A", async ({
  api,
  playwright,
  world,
  db,
}) => {
  const { A, B, C } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const lessee = req(S.lessee, "inquilino");
  const lease1 = req(S.lease1, "contrato 1");
  const owner1 = req(S.owner1, "propietario 1");
  const p1 = req(S.p1, "inmueble 1");
  const ownerToken = await loginAs(api, world, A.owner);
  const ownerC = await loginAs(api, world, C.owner);

  // Datos de C (tiene la feature): una persona, un inmueble con titular, un contrato borrador y un documento.
  const cPerson = await apiCreatePerson(api, ownerC, {
    kind: "natural",
    name: `Persona de C ${U}`,
    roles: ["owner", "lessee"],
    documentType: "dni",
    documentNumber: randomDni(),
  });
  const cProperty = await apiCreateProperty(api, ownerC, `Calle de C ${U} 1`, [
    { personId: cPerson.id, shareBp: 10_000 },
  ]);
  const cLease = await apiCreateLease(api, ownerC, leaseBody(cProperty, cPerson.id));
  const cDoc = await apiUploadDocument(
    playwright,
    ownerC,
    { kind: "contract", ownerType: "lease_contract", ownerId: cLease.id },
    { name: "c.pdf", mimeType: "application/pdf", buffer: pdfBytes(`c-${U}`) },
  );
  expect(cDoc.status, JSON.stringify(cDoc.body)).toBe(201);
  const cDocId = (envelope(cDoc).data as { id: string }).id;
  const cFootprint = await managementFootprint(db, C.id);

  // --- A pide lo de C: 404 en todas las formas (no 403).
  expectFail(await api.get(`${CONTRACTS_PATH}/${cLease.id}`, { token: ownerToken }), 404);
  expectFail(
    await api.put(`${CONTRACTS_PATH}/${cLease.id}`, { token: ownerToken, data: { dueDay: 5 } }),
    404,
  );
  expectFail(
    await api.post(`${CONTRACTS_PATH}/${cLease.id}/activate`, { token: ownerToken, data: {} }),
    404,
  );
  expectFail(
    await api.call("DELETE", `${CONTRACTS_PATH}/${cLease.id}`, { token: ownerToken }),
    404,
  );
  expectFail(await api.get(`${PEOPLE_PATH}/${cPerson.id}`, { token: ownerToken }), 404);
  expectFail(
    await api.put(`${PEOPLE_PATH}/${cPerson.id}`, {
      token: ownerToken,
      data: { name: "Hackeado" },
    }),
    404,
  );
  expectFail(
    await api.get(`/api/v1/management/properties/${cProperty}/owners`, { token: ownerToken }),
    404,
  );
  expectFail(
    await api.put(`/api/v1/management/properties/${cProperty}/owners`, {
      token: ownerToken,
      data: { owners: [{ personId: owner1.id, shareBp: 10_000 }] },
    }),
    404,
  );
  expectFail(await api.get(`${DOCUMENTS_PATH}/${cDocId}/link`, { token: ownerToken }), 404);
  expectFail(await api.call("DELETE", `${DOCUMENTS_PATH}/${cDocId}`, { token: ownerToken }), 404);
  expectFail(
    await api.get(`${DOCUMENTS_PATH}?ownerType=lease_contract&ownerId=${cLease.id}`, {
      token: ownerToken,
    }),
    404,
  );
  // Un contrato de A con un inmueble, un inquilino o un garante de C: 404.
  expectFail(await apiPostLease(api, ownerToken, leaseBody(cProperty, lessee.id)), 404);
  expectFail(await apiPostLease(api, ownerToken, leaseBody(p1.id, cPerson.id)), 404);
  expectFail(
    await apiPostLease(
      api,
      ownerToken,
      leaseBody(p1.id, lessee.id, { guarantorIds: [cPerson.id] }),
    ),
    404,
  );
  expectFail(
    await apiUploadDocument(
      playwright,
      ownerToken,
      { kind: "contract", ownerType: "lease_contract", ownerId: cLease.id },
      { name: "x.pdf", mimeType: "application/pdf", buffer: pdfBytes("x") },
    ),
    404,
  );
  // Y al reves: C pide lo de A.
  expectFail(await api.get(`${CONTRACTS_PATH}/${lease1}`, { token: ownerC }), 404);
  expectFail(await api.get(`${PEOPLE_PATH}/${owner1.id}`, { token: ownerC }), 404);
  expectFail(await api.get(`${DOCUMENTS_PATH}/${S.doc1 ?? ""}/link`, { token: ownerC }), 404);
  // Las listas de A no incluyen nada de C.
  const aPeople = JSON.stringify(
    (await api.get(`${PEOPLE_PATH}?pageSize=100`, { token: ownerToken })).body,
  );
  expect(aPeople).not.toContain(cPerson.id);
  const aLeases = JSON.stringify((await api.get(CONTRACTS_PATH, { token: ownerToken })).body);
  expect(aLeases).not.toContain(cLease.id);
  // B (sin la feature) sigue dando 403 FEATURE_NOT_AVAILABLE, y sin tocar nada de A.
  const ownerB = await loginAs(api, world, B.owner);
  expectFail(
    await api.get(`${CONTRACTS_PATH}/${lease1}`, { token: ownerB }),
    403,
    "FEATURE_NOT_AVAILABLE",
  );
  // Nada de lo anterior cambio a C.
  expect(await managementFootprint(db, C.id)).toBe(cFootprint);

  // --- SEC-19 · el superadmin no ve datos de gestion de A: ni por la API ni por consulta directa con su rol.
  const adminToken = await adminLogin(api, world, "gestion");
  for (const path of [
    PEOPLE_PATH,
    CONTRACTS_PATH,
    `${CONTRACTS_PATH}/${lease1}`,
    `${PEOPLE_PATH}/${owner1.id}`,
  ]) {
    const result = await api.get(path, { token: adminToken });
    expect([403, 404], `superadmin GET ${path}: ${JSON.stringify(result.body)}`).toContain(
      result.status,
    );
    expect(JSON.stringify(result.body)).not.toContain(owner1.cbu);
  }
  const tenantDetail = await api.get(`/api/v1/admin/tenants/${A.id}`, { token: adminToken });
  expect(tenantDetail.status).toBe(200);
  const detailText = JSON.stringify(tenantDetail.body);
  for (const secret of [
    owner1.name,
    owner1.dni,
    owner1.cbu,
    lessee.name,
    lessee.cuit,
    p1.address,
  ]) {
    expect(detailText).not.toContain(secret);
  }
  const tables = [
    "Person",
    "PropertyOwner",
    "LeaseContract",
    "LeaseContractOwner",
    "LeaseContractGuarantor",
    "ContractLineTemplate",
    "Document",
    "CashAccount",
    "LedgerAccount",
    "LedgerTransaction",
    "LedgerEntry",
    "ManagementSettings",
  ] as const;
  // La primera lectura de los ajustes crea la fila de A (la prueba no la habia tocado).
  expect((await api.get(SETTINGS_PATH, { token: ownerToken })).status).toBe(200);
  // Control: A SI tiene filas (con el rol `migrator`); el superadmin, con el rol `app` y RLS, no ve ninguna.
  for (const table of tables) {
    expect(
      await db.count(`SELECT 1 FROM "${table}" WHERE "tenantId" = $1`, [A.id]),
      `A debe tener filas en ${table}`,
    ).toBeGreaterThan(0);
  }
  for (const withAuditTenant of [false, true]) {
    const visible = await superadminVisibleRows(world.db.appUri, A.id, tables, withAuditTenant);
    for (const table of tables) {
      expect(
        visible[table],
        `superadmin ve ${table} (audit_tenant=${String(withAuditTenant)})`,
      ).toBe(0);
    }
  }

  // Barrido de datos personales: ni el AuditLog ni el outbox de A guardan nombres, documentos ni CBU (SEC-38, D47).
  const secrets = [
    owner1.name,
    owner1.dni,
    owner1.cbu,
    owner1.alias,
    lessee.name,
    lessee.cuit,
    req(S.guarantor, "garante").dni,
  ];
  for (const table of ["AuditLog", "OutboxJob"] as const) {
    const rows = await db.rows<{ row: string }>(
      `SELECT to_jsonb(t)::text AS row FROM "${table}" t WHERE t."tenantId" = $1`,
      [A.id],
    );
    for (const { row } of rows) {
      for (const secret of secrets)
        expect(row, `${table} con datos personales`).not.toContain(secret);
    }
  }
  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P10 · Movil
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14b · P10 · movil 375 px: el alta del contrato y la ficha, sin desborde horizontal y sin violaciones graves de axe", async ({
  page,
  api,
  world,
  db,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const bBefore = await fullFingerprint(db, B.id);
  const owner1 = req(S.owner1, "propietario 1");
  const lessee = req(S.lessee, "inquilino");
  const ownerToken = await loginAs(api, world, A.owner);
  const p3 = { id: "", address: `Pasaje Movil ${U} 400` };
  p3.id = await apiCreateProperty(api, ownerToken, p3.address, [
    { personId: owner1.id, shareBp: 10_000 },
  ]);

  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, smartpropUrl, world, A.owner);
  await openWizard(page, smartpropUrl);
  expect(await hasHorizontalOverflow(page)).toBe(false);
  expect(await seriousViolations(page)).toEqual([]);
  await wizardStep1(page, { address: p3.address, lessee: lessee.name });
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await page.getByRole("button", { name: NEXT }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Plazo y monto" })).toBeVisible();
  await wizardTerms(page, { start: monthStart(1), end: monthStart(25), rent: "200.000" });
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await page.getByRole("button", { name: NEXT }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Ajuste" })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  for (const heading of ["Punitorios y honorarios", "Depósito y cargos", "Revisión"]) {
    await page.getByRole("button", { name: NEXT }).click();
    await expect(page.getByRole("heading", { level: 2, name: heading })).toBeVisible();
    expect(await hasHorizontalOverflow(page), `desborde en ${heading}`).toBe(false);
  }
  expect(await seriousViolations(page)).toEqual([]);
  const draft = await db.one<{ id: string; status: string }>(
    `SELECT "id", "status" FROM "LeaseContract" WHERE "tenantId" = $1 AND "propertyId" = $2`,
    [A.id, p3.id],
  );
  expect(draft.status).toBe("draft");

  // Ficha del borrador y de un contrato activo.
  await page.getByRole("button", { name: "Ver el contrato" }).click();
  await expect(page).toHaveURL(`${smartpropUrl}/panel/gestion/contratos/${draft.id}`);
  await expect(page.getByRole("heading", { level: 1, name: p3.address })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  expect(await seriousViolations(page)).toEqual([]);
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${req(S.lease1, "contrato 1")}`);
  await expect(page.getByText("Rescindido", { exact: true })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  expect(await seriousViolations(page)).toEqual([]);
  await page.goto(`${smartpropUrl}/panel/gestion/contratos`);
  await expect(page.getByRole("heading", { level: 1, name: "Contratos" })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);

  expect(await fullFingerprint(db, B.id)).toBe(bBefore);
});
