import type { Locator, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  ImportJobDtoSchema,
  ImportPreviewDtoSchema,
  ImportRowListDtoSchema,
  type AdminTenantFeaturesDto,
  type ImportJobDto,
  type ImportPreviewDto,
} from "@smartprop/shared";
import {
  buildCsv,
  buildXlsx,
  rawCsv,
  sheetCells,
  type SheetRows,
} from "../../../apps/api/test-utils/import-fixtures.js";
import { URLS } from "../environment";
import { expect, exclusiveWorker, test } from "../fixtures";
import { createApi, envelope, type Api, type ApiResult } from "../support/api";
import { adminLogin, expectFail, loginAs } from "../support/catalog";
import { setFeatures } from "../support/features";
import type { TestDb } from "../support/db";
import { fullMailsTo } from "../support/mailpit";
import { submitLogin } from "../support/ui";
import type { World, WorldUser } from "../support/world";
import { hasHorizontalOverflow, seriousViolations } from "../support/axe";
import {
  apiCashAccounts,
  apiCreateCashAccount,
  fmt,
  newKey,
} from "../helpers/management/collections";
import { enableManagement, restoreOverrides, SETTINGS_PATH } from "../helpers/management";
import {
  ALERTS_BASE,
  IMPORTS_PATH,
  apiUploadImport,
  csvFile,
  readZipParts,
  xlsxFile,
  xlsxSheetNames,
  type UploadFile,
} from "../helpers/management/imports";
import {
  TZ_CORDOBA,
  TZ_TOKYO,
  dayOf,
  localDayIn,
  localHourIn,
  shiftMonth,
} from "../helpers/management/installments-adjustments";
import {
  apiCreatePerson,
  fullFingerprint,
  monthStart,
  randomCbu,
  randomCuit,
  randomDni,
  today,
  uniq,
  withBadCbu,
} from "../helpers/management/people-leases";

/**
 * E2E-14g · D47 · D48 (O-66, O-69 a O-76) · GM6-10 · L20 (L20-01 a L20-19) · L21 (L21-01 a L21-16, con `owner_unsettled` y
 * `coverage_deficit`) · FUN-27, FUN-28 · SEC-30, SEC-31 · NF-08: importacion desde una planilla por la interfaz G14 y alertas completas de
 * la gestion. (La matriz de trazabilidad y el plan la llaman «E2E-14f»; ese nombre ya lo usa GM5-12, por eso este archivo es 14g.)
 *
 * Navegador real (Chromium) + API real con Postgres real y RLS + el worker de la prueba (los MISMOS handlers `management_import` y `email`,
 * y los crons `management-alerts` y `management-sweep`, con el reloj de la prueba). Dos inmobiliarias con la gestion: A (la que importa) y C
 * (el espectador del 404 y de la zona horaria de Tokyo). B (sin la feature) NO debe cambiar jamas.
 *
 * La API de subida admite 10 planillas por hora y tenant (arquitectura «Limites»): cada prueba cuenta cuantas sube y el total de A y de C
 * queda por debajo de ese tope. Los valores de las planillas estan ESCRITOS A MANO (centavos, filas y errores esperados): ninguno se calcula
 * con el codigo bajo prueba. Nada depende de lo que dejen otras pruebas: A y C se preparan aca (feature, configuracion, dia del cron) y las
 * cuentas que importan (cobertura, alertas abiertas) se comparan contra lo que dicen la API y la base para el mismo universo.
 */
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 20_000 });
exclusiveWorker();

const U = uniq();

const MANAGEMENT = "/api/v1/management";
const NIL_UUID = "00000000-0000-4000-8000-000000000000";
const TODAY = today(TZ_CORDOBA);
const M0 = monthStart(0, TZ_CORDOBA);
const month = (offset: number): string => shiftMonth(M0, offset);
const PM1 = month(-1);
const PM2 = month(-2);
const PM3 = month(-3);
const DAY_MS = 86_400_000;
/** El umbral de «propietario sin liquidar» que fija la preparacion (dias). */
const UNSETTLED_DAYS = 30;

// ---------------------------------------------------------------------------------------------------------------
// Estado compartido de la corrida
// ---------------------------------------------------------------------------------------------------------------

interface Shared {
  previousA: AdminTenantFeaturesDto["overrides"] | null;
  previousC: AdminTenantFeaturesDto["overrides"] | null;
  bBefore: string | null;
  bImports: number | null;
  /** Documentos de las personas de la planilla (los de las filas con error no cuentan). */
  ids: Ids | null;
  /** La importacion principal (la planilla de ejemplo con errores). */
  mainJob: ImportJobDto | null;
  mainFile: UploadFile | null;
  /** Personas y cajas que existian antes de importar. */
  preexistingCash: string | null;
}

const S: Shared = {
  previousA: null,
  previousC: null,
  bBefore: null,
  bImports: null,
  ids: null,
  mainJob: null,
  mainFile: null,
  preexistingCash: null,
};

function req<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Falta ${what}: corre antes la prueba que lo crea`);
  }
  return value;
}

test.afterAll(async ({ api, world, db }) => {
  // Pase lo que pase, A y C quedan como estaban: sin `management` y con el dia del cron en blanco.
  const adminToken = await adminLogin(api, world, "gestion");
  setFeatures(world.tenants.A.id, []);
  setFeatures(world.tenants.C.id, []);
  if (S.previousA !== null) {
    await restoreOverrides(api, adminToken, world.tenants.A.id, S.previousA);
  }
  if (S.previousC !== null) {
    await restoreOverrides(api, adminToken, world.tenants.C.id, S.previousC);
  }
  for (const tenant of [world.tenants.A, world.tenants.C]) {
    await db.exec(
      `UPDATE "ManagementSettings" SET "alertsLastRunOn" = NULL WHERE "tenantId" = $1`,
      [tenant.id],
    );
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

/** Espera a que terminen las animaciones de entrada: axe no evalua un elemento casi transparente. */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState === "finished" || a.playState === "idle"),
  );
}

const rowWith = (page: Page, text: string | RegExp): Locator =>
  page.getByRole("row").filter({ hasText: text });

const IMPORT_URL = (base: string): string => `${base}/panel/gestion/importar`;

/** Abre G14 y espera a que el paso de subida este listo (hidratado). */
async function openImport(page: Page, smartpropUrl: string, query = ""): Promise<void> {
  await page.goto(`${IMPORT_URL(smartpropUrl)}${query}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Importar desde una planilla" }),
  ).toBeVisible();
}

/** El boton «Elegir archivo» (el campo oculto de al lado tambien se llama asi: este es el `<button>`). */
const pickButton = (page: Page): Locator => page.locator("button", { hasText: "Elegir archivo" });

/** Elige un archivo en el paso 2 de G14 (el campo esta oculto: se carga por el `input`). */
async function chooseFile(page: Page, file: UploadFile): Promise<void> {
  await page.locator('input[type="file"]').setInputFiles(file);
}

/** Sube el archivo por la interfaz y espera la vista previa. */
async function uploadByUi(page: Page, file: UploadFile): Promise<void> {
  await whenHydrated(pickButton(page));
  await chooseFile(page, file);
  const submit = page.getByRole("button", { name: "Revisar planilla" });
  await expect(submit).toBeEnabled();
  await submit.click();
}

const num = (n: number): string => String(n);

// ---------------------------------------------------------------------------------------------------------------
// La planilla de ejemplo (todo escrito a mano)
// ---------------------------------------------------------------------------------------------------------------

interface Ids {
  anaDni: string;
  brunoDni: string;
  carlaDni: string;
  diegoDni: string;
  srlCuit: string;
  eqDni: string;
  existingDni: string;
  ghostDni: string;
  anaCbu: string;
  /** El CBU que no pasa el digito verificador (fila 9 de «personas»). */
  badCbu: string;
}

const NAME = {
  ana: `Ana Importada ${U}`,
  bruno: `Bruno Importado ${U}`,
  carla: `Carla Inquilina ${U}`,
  diego: `Diego Inquilino ${U}`,
  srl: `Servicios Importados SRL ${U}`,
  formula: `=SUMA(1+1) ${U}`,
  existing: `Preexistente ${U}`,
};
const CASH = {
  bank: `Banco terceros ${U}`,
  cash: `Efectivo terceros ${U}`,
  own: `Caja propia ${U}`,
  usd: `Caja USD terceros ${U}`,
  previous: `Caja previa ${U}`,
};
const ADDRESS = {
  a1: `Mitre 123 ${U}, 3B`,
  b1: `San Martín 456 ${U}`,
};

/**
 * La planilla: 44 filas, 22 validas y 22 con error (ver `EXPECTED_ERRORS`). Los importes son hand-written: la coma decimal es la de Excel
 * en la Argentina (`800,50`); un importe con separador de miles (`1.500`) es ambiguo y se rechaza.
 */
function sampleRows(ids: Ids): SheetRows {
  const person = (
    name: string,
    kind: string,
    roles: string,
    type: string,
    number: string,
    extra: Record<string, string> = {},
  ): Record<string, string> => ({
    name,
    kind,
    roles,
    documentType: type,
    documentNumber: number,
    ...extra,
  });
  return {
    people: [
      person(NAME.ana, "fisica", "propietario", "dni", ids.anaDni, {
        email: `ana.${U}@example.com`,
        phone: "351 555 0111",
        cbu: ids.anaCbu,
      }),
      person(NAME.bruno, "fisica", "propietario/garante", "dni", ids.brunoDni),
      person(NAME.carla, "fisica", "inquilino", "dni", ids.carlaDni, {
        email: `carla.${U}@example.com`,
      }),
      person(NAME.diego, "fisica", "inquilino", "dni", ids.diegoDni),
      person(NAME.srl, "juridica", "proveedor", "cuit", ids.srlCuit),
      // L20-18: un nombre que empieza con `=` es TEXTO.
      person(NAME.formula, "fisica", "inquilino", "dni", ids.eqDni),
      // 7 · la misma persona dos veces en el archivo.
      person(`Ana de nuevo ${U}`, "fisica", "propietario", "dni", ids.anaDni),
      // 8 · ya existe en el sistema.
      person(`Repetida ${U}`, "fisica", "propietario", "dni", ids.existingDni),
      // 9 · sin nombre, con un rol que no existe, el email y el CBU mal (errores de celda: se informan todos juntos).
      person("", "fisica", "dueño", "dni", randomDni(), {
        email: "no-es-un-email",
        cbu: ids.badCbu,
      }),
      // 10 · un DNI con letras. La regla entre campos (documento valido para su tipo) se informa recien cuando las celdas estan bien.
      person(`Documento malo ${U}`, "fisica", "propietario", "dni", "ABC"),
    ],
    properties: [
      {
        ref: "INM-A1",
        address: ADDRESS.a1,
        propertyType: "departamento",
        owner1DocumentType: "dni",
        owner1DocumentNumber: ids.anaDni,
        owner1ShareBp: "100",
      },
      {
        ref: "INM-B1",
        address: ADDRESS.b1,
        propertyType: "casa",
        owner1DocumentType: "dni",
        owner1DocumentNumber: ids.anaDni,
        owner1ShareBp: "60",
        owner2DocumentType: "dni",
        owner2DocumentNumber: ids.brunoDni,
        owner2ShareBp: "40",
      },
      // 3 · los porcentajes suman 90 (L20-08).
      {
        ref: "INM-C1",
        address: `Belgrano 789 ${U}`,
        propertyType: "casa",
        owner1DocumentType: "dni",
        owner1DocumentNumber: ids.anaDni,
        owner1ShareBp: "60",
        owner2DocumentType: "dni",
        owner2DocumentNumber: ids.brunoDni,
        owner2ShareBp: "30",
      },
      // 4 · el propietario no existe ni en el archivo ni en el sistema.
      {
        ref: "INM-D1",
        address: `Sarmiento 321 ${U}`,
        propertyType: "casa",
        owner1DocumentType: "dni",
        owner1DocumentNumber: ids.ghostDni,
        owner1ShareBp: "100",
      },
      // 5 · tipo de inmueble que no esta en el catalogo.
      {
        ref: "INM-E1",
        address: `Rivadavia 654 ${U}`,
        propertyType: "castillo",
        owner1DocumentType: "dni",
        owner1DocumentNumber: ids.anaDni,
        owner1ShareBp: "100",
      },
    ],
    contracts: [
      {
        ref: "CTR-A1",
        propertyRef: "INM-A1",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: ids.carlaDni,
        regime: "dnu_70_2023",
        startDate: PM3,
        endDate: month(21),
        currency: "ARS",
        baseRentAmount: "500000",
        indexType: "ipc",
        adjustEveryMonths: "3",
        dueDay: "10",
        lateFeeDailyBp: "0,1",
        lateFeeDestination: "propietario",
        adminFeeBp: "6",
        adminFeeBase: "alquiler",
        depositAmount: "500000",
      },
      {
        ref: "CTR-B1",
        propertyRef: "INM-B1",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: ids.diegoDni,
        regime: "dnu_70_2023",
        startDate: PM2,
        endDate: month(22),
        currency: "USD",
        baseRentAmount: "800,50",
        indexType: "ninguno",
        dueDay: "5",
        adminFeeBp: "5",
        adminFeeBase: "alquiler",
        depositAmount: "800,50",
      },
      // 3 · el inmueble no existe en el archivo (L20-07).
      {
        ref: "CTR-X1",
        propertyRef: "INM-ZZ",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: ids.carlaDni,
        regime: "dnu_70_2023",
        startDate: PM1,
        endDate: month(20),
        currency: "ARS",
        baseRentAmount: "100000",
        indexType: "ninguno",
        dueDay: "10",
      },
      // 4 · el inmueble esta en el archivo pero con errores.
      {
        ref: "CTR-X2",
        propertyRef: "INM-C1",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: ids.carlaDni,
        regime: "dnu_70_2023",
        startDate: PM1,
        endDate: month(20),
        currency: "ARS",
        baseRentAmount: "100000",
        indexType: "ninguno",
        dueDay: "10",
      },
      // 5 · otro contrato sobre el mismo inmueble y las mismas fechas.
      {
        ref: "CTR-X3",
        propertyRef: "INM-A1",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: ids.diegoDni,
        regime: "dnu_70_2023",
        startDate: PM2,
        endDate: month(18),
        currency: "ARS",
        baseRentAmount: "100000",
        indexType: "ninguno",
        dueDay: "10",
      },
      // 6 · régimen, fecha, moneda, alquiler (con `-` inicial) y día de vencimiento (con `=` inicial) mal.
      {
        ref: "CTR-X4",
        propertyRef: "INM-B1",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: ids.diegoDni,
        regime: "ley_9999",
        startDate: "31/02/2026",
        endDate: month(20),
        currency: "EUR",
        baseRentAmount: "-500",
        indexType: "ninguno",
        dueDay: "=1+1",
      },
    ],
    opening_lessee: [
      {
        contractRef: "CTR-A1",
        periodMonth: PM2.slice(0, 7),
        dueDate: dayOf(PM2, 10),
        amount: "500000",
      },
      {
        contractRef: "CTR-A1",
        periodMonth: PM1.slice(0, 7),
        dueDate: dayOf(PM1, 10),
        amount: "500000",
      },
      {
        contractRef: "CTR-B1",
        periodMonth: PM1.slice(0, 7),
        dueDate: dayOf(PM1, 5),
        amount: "800,50",
      },
      // 4 · la misma cuota dos veces.
      {
        contractRef: "CTR-A1",
        periodMonth: PM1.slice(0, 7),
        dueDate: dayOf(PM1, 10),
        amount: "500000",
      },
      // 5 · el contrato esta en el archivo con errores.
      {
        contractRef: "CTR-X1",
        periodMonth: PM1.slice(0, 7),
        dueDate: dayOf(PM1, 10),
        amount: "100000",
      },
      // 6 · un periodo anterior al inicio del contrato.
      { contractRef: "CTR-A1", periodMonth: "2020-01", dueDate: "2020-01-10", amount: "500000" },
      // 7 · el contrato no existe.
      {
        contractRef: "CTR-QQ",
        periodMonth: PM1.slice(0, 7),
        dueDate: dayOf(PM1, 10),
        amount: "100000",
      },
    ],
    opening_owner: [
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: ids.anaDni,
        currency: "ARS",
        amount: "250000",
      },
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: ids.brunoDni,
        currency: "ARS",
        amount: "100000,50",
      },
      { ownerDocumentType: "dni", ownerDocumentNumber: ids.anaDni, currency: "USD", amount: "300" },
      // 4 · el mismo propietario y moneda dos veces.
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: ids.anaDni,
        currency: "ARS",
        amount: "1000",
      },
      // 5 · la persona no existe.
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: ids.ghostDni,
        currency: "ARS",
        amount: "1000",
      },
      // 6 · `1.500` es ambiguo (¿mil quinientos o uno con cinco?).
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: ids.brunoDni,
        currency: "USD",
        amount: "1.500",
      },
    ],
    opening_deposit: [
      { contractRef: "CTR-A1", amount: "500000" },
      { contractRef: "CTR-B1", amount: "800,50" },
      // 3 · el contrato ya tiene su deposito en la hoja, y este no coincide con el del contrato.
      { contractRef: "CTR-A1", amount: "1" },
    ],
    opening_cash: [
      {
        name: CASH.bank,
        kind: "banco",
        custody: "terceros",
        currency: "ARS",
        amount: "1000000",
        bankName: "Banco Ficticio",
        accountLast4: "1234",
      },
      { name: CASH.cash, kind: "efectivo", custody: "terceros", currency: "ARS", amount: "50000" },
      { name: CASH.own, kind: "efectivo", custody: "propia", currency: "ARS", amount: "200000" },
      { name: CASH.usd, kind: "efectivo", custody: "terceros", currency: "USD", amount: "400" },
      // 5 · ya hay una caja con ese nombre en el sistema.
      { name: CASH.previous, kind: "efectivo", custody: "propia", currency: "ARS", amount: "10" },
      // 6 · el nombre se repite en el archivo.
      { name: CASH.bank, kind: "banco", custody: "terceros", currency: "ARS", amount: "10" },
      // 7 · los ultimos 4 digitos no son 4 digitos.
      {
        name: `Caja rara ${U}`,
        kind: "banco",
        custody: "propia",
        currency: "ARS",
        amount: "10",
        accountLast4: "12",
      },
    ],
  };
}

/** Los conteos por hoja que debe mostrar la vista previa: [total, validas, con error]. */
const EXPECTED_COUNTS = {
  people: [10, 6, 4],
  properties: [5, 2, 3],
  contracts: [6, 2, 4],
  opening_lessee: [7, 3, 4],
  opening_owner: [6, 3, 3],
  opening_deposit: [3, 2, 1],
  opening_cash: [7, 4, 3],
} as const;

/** Sin valores: solo fila (de 1), columna de la plantilla y el texto fijo del codigo. */
const EXPECTED_ERRORS: Record<string, Array<[number, string, string]>> = {
  people: [
    [7, "numero_documento", "Está repetido en el archivo"],
    [8, "numero_documento", "Ya existe en el sistema"],
    [9, "nombre", "Este dato es obligatorio"],
    [9, "roles", "Los roles no son válidos o están repetidos"],
    [9, "email", "El email no es válido"],
    [9, "cbu", "El CBU no es válido: tiene que tener 22 dígitos con sus dígitos verificadores"],
    [10, "numero_documento", "El documento no es válido para su tipo"],
  ],
  properties: [
    [
      3,
      "propietario1_porcentaje",
      "Los porcentajes de los propietarios tienen que sumar exactamente 100",
    ],
    [4, "propietario1_documento", "No existe lo que se indica en el archivo ni en el sistema"],
    [5, "tipo_inmueble", "El tipo de inmueble no está en el catálogo"],
  ],
  contracts: [
    [3, "inmueble", "No existe lo que se indica en el archivo ni en el sistema"],
    [4, "inmueble", "Se refiere a una fila del archivo que tiene errores"],
    [5, "fecha_inicio", "Otro contrato ocupa ese inmueble en esas fechas"],
    [6, "regimen", "El régimen no es válido"],
    [6, "fecha_inicio", "La fecha no es válida: usá AAAA-MM-DD o DD/MM/AAAA"],
    [6, "moneda", "La moneda no es válida: ARS o USD"],
    [
      6,
      "alquiler",
      "El importe no es válido: usá números con hasta dos decimales y sin separador de miles",
    ],
    [6, "dia_vencimiento", "El número no es válido"],
  ],
  opening_lessee: [
    [4, "periodo", "Está repetido en el archivo"],
    [5, "contrato", "Se refiere a una fila del archivo que tiene errores"],
    [6, "periodo", "El período está fuera de la vigencia del contrato"],
    [7, "contrato", "No existe lo que se indica en el archivo ni en el sistema"],
  ],
  opening_owner: [
    [4, "propietario_documento", "Está repetido en el archivo"],
    [5, "propietario_documento", "No existe lo que se indica en el archivo ni en el sistema"],
    [
      6,
      "monto",
      "El importe no es válido: usá números con hasta dos decimales y sin separador de miles",
    ],
  ],
  opening_deposit: [
    [3, "contrato", "Está repetido en el archivo"],
    [3, "monto", "El depósito no coincide con el del contrato"],
  ],
  opening_cash: [
    [5, "nombre", "Ya existe en el sistema"],
    [6, "nombre", "Está repetido en el archivo"],
    [7, "ultimos_4", "El valor no es válido"],
  ],
};

const SHEET_LABELS = {
  people: "Personas",
  properties: "Inmuebles",
  contracts: "Contratos",
  opening_lessee: "Saldos de inquilinos",
  opening_owner: "Saldos de propietarios",
  opening_deposit: "Depósitos en garantía",
  opening_cash: "Cajas y bancos",
} as const;

const SHEET_TITLES = [
  "personas",
  "inmuebles",
  "contratos",
  "saldos_inquilinos",
  "saldos_propietarios",
  "depositos",
  "cajas_y_bancos",
] as const;

/** Saldos iniciales de la planilla (centavos, hand-written): ver el reparto en cada linea. */
const OPENING = {
  ARS: {
    thirdPartyCash: 105_000_000, // 1.000.000,00 + 50.000,00
    ownCash: 20_000_000,
    lesseeReceivable: 100_000_000, // 500.000,00 + 500.000,00
    ownerPayable: 35_000_050, // 250.000,00 + 100.000,50
    deposits: 50_000_000,
    equity: 39_999_950, // 1.050.000 + 200.000 - 350.000,50 - 500.000
    coverageSurplus: 19_999_950, // 1.050.000 - (350.000,50 + 500.000)
  },
  USD: {
    thirdPartyCash: 40_000,
    ownCash: 0,
    lesseeReceivable: 80_050,
    ownerPayable: 30_000,
    deposits: 80_050,
    equity: -70_050, // 400 - 300 - 800,50
    coverageSurplus: -70_050,
  },
} as const;

function newIds(): Ids {
  return {
    anaDni: randomDni(),
    brunoDni: randomDni(),
    carlaDni: randomDni(),
    diegoDni: randomDni(),
    srlCuit: randomCuit("30"),
    eqDni: randomDni(),
    existingDni: randomDni(),
    ghostDni: randomDni(),
    anaCbu: randomCbu(),
    badCbu: withBadCbu(randomCbu()),
  };
}

const MAIN_FILE_NAME = `planilla-${U}.csv`;

function mainFile(ids: Ids): UploadFile {
  return csvFile(MAIN_FILE_NAME, buildCsv(sampleRows(ids)));
}

// ---------------------------------------------------------------------------------------------------------------
// Lecturas por la API
// ---------------------------------------------------------------------------------------------------------------

async function apiImport(api: Api, token: string, id: string): Promise<ImportJobDto> {
  const result = await api.get(`${IMPORTS_PATH}/${id}`, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return ImportJobDtoSchema.parse(envelope(result).data);
}

function importCount(db: TestDb, tenantId: string): Promise<number> {
  return db.count(`SELECT 1 FROM "ImportJob" WHERE "tenantId" = $1`, [tenantId]);
}

/** Cantidad de planillas de una inmobiliaria en cada estado. */
async function importsByStatus(db: TestDb, tenantId: string): Promise<Record<string, number>> {
  const rows = await db.rows<{ status: string; n: string }>(
    `SELECT "status", count(*)::text AS n FROM "ImportJob" WHERE "tenantId" = $1 GROUP BY "status"`,
    [tenantId],
  );
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
}

// ---------------------------------------------------------------------------------------------------------------
// P0 · Preparacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P0 · el superadmin habilita `management` en A y C y se fija la configuracion que necesita la prueba", async ({
  api,
  world,
  db,
}) => {
  const { A, B, C } = world.tenants;
  S.bBefore = await fullFingerprint(db, B.id);
  S.bImports = await importCount(db, B.id);
  const adminToken = await adminLogin(api, world, "gestion");
  S.previousA = await enableManagement(api, adminToken, A.id);
  S.previousC = await enableManagement(api, adminToken, C.id);
  // El panel habla con la API que toma las features de un archivo (ver `environment.ts`).
  setFeatures(A.id, ["management"]);
  setFeatures(C.id, ["management"]);

  // La configuracion de A: no se supone nada de lo que dejaron otras pruebas.
  const ownerA = await loginAs(api, world, A.owner);
  const settings = await api.put(SETTINGS_PATH, {
    token: ownerA,
    data: {
      agentsCanCollect: false,
      unsettledOwnerAlertDays: UNSETTLED_DAYS,
      alertDigestEnabled: true,
    },
  });
  expect(settings.status, JSON.stringify(settings.body)).toBe(200);
  for (const tenant of [A, C]) {
    // El dia del cron vive en la base y es del tenant: otras pruebas lo dejan en un dia lejano.
    await db.exec(
      `UPDATE "ManagementSettings" SET "alertsLastRunOn" = NULL WHERE "tenantId" = $1`,
      [tenant.id],
    );
  }

  // Lo que ya existe antes de importar (las filas 8 de «personas» y 5 de «cajas y bancos» chocan con esto).
  const ids = newIds();
  S.ids = ids;
  await apiCreatePerson(api, ownerA, {
    kind: "natural",
    name: NAME.existing,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: ids.existingDni,
  });
  const previous = await apiCreateCashAccount(api, ownerA, {
    name: CASH.previous,
    kind: "cash",
    custody: "own",
    currency: "ARS",
  });
  S.preexistingCash = previous.id;

  expect(await importCount(db, B.id)).toBe(S.bImports);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P1 · L20 · la plantilla (CSV y Excel) por la interfaz
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P1 · L20 (I15) · G14 lista las siete hojas y baja la plantilla en CSV y en Excel con sus encabezados", async ({
  page,
  world,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  await signIn(page, smartpropUrl, world, A.owner);
  await openImport(page, smartpropUrl);

  // El menu lleva a G14 y el paso 1 lista las siete hojas con la cantidad de columnas (contadas a mano de la plantilla).
  const sheets = page.getByRole("list", { name: "Hojas de la plantilla" });
  const expected: Array<[string, string]> = [
    ["Personas", "10 columnas"],
    ["Inmuebles", "15 columnas"],
    ["Contratos", "19 columnas"],
    ["Saldos de inquilinos", "4 columnas"],
    ["Saldos de propietarios", "4 columnas"],
    ["Depósitos en garantía", "2 columnas"],
    ["Cajas y bancos", "7 columnas"],
  ];
  await expect(sheets.getByRole("listitem")).toHaveCount(7);
  for (const [label, columns] of expected) {
    await expect(sheets.getByRole("listitem").filter({ hasText: label })).toContainText(columns);
  }
  // El aviso de las filas de ejemplo va antes de los botones.
  await expect(page.getByRole("note")).toContainText("La plantilla trae filas de ejemplo");

  // CSV: una seccion `#hoja,<nombre>` por hoja, en orden, con sus encabezados.
  const [csvDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Descargar en CSV" }).click(),
  ]);
  expect(csvDownload.suggestedFilename()).toBe("plantilla-importacion.csv");
  // El CSV lleva la marca de orden de bytes UTF-8 (para que Excel lea las tildes): se descarta antes de mirar las lineas.
  const csv = readFileSync(req(await csvDownload.path(), "el CSV bajado"), "utf8").replace(
    /^\uFEFF/,
    "",
  );
  const markers = [...csv.matchAll(/^#hoja,(.+)$/gm)].map((m) => m[1]!.trim());
  expect(markers).toEqual([...SHEET_TITLES]);
  expect(csv).toContain(
    "nombre,tipo_persona,roles,tipo_documento,numero_documento,email,telefono,domicilio,cbu,alias_cbu",
  );
  expect(csv).toContain("contrato,periodo,vencimiento,monto");
  expect(csv).toContain("nombre,clase,custodia,moneda,saldo,banco,ultimos_4");

  // Excel: un libro con una pestaña por hoja y SIN formulas.
  const [xlsxDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Descargar en Excel" }).click(),
  ]);
  expect(xlsxDownload.suggestedFilename()).toBe("plantilla-importacion.xlsx");
  const xlsxBytes = readFileSync(req(await xlsxDownload.path(), "el Excel bajado"));
  expect(xlsxBytes.subarray(0, 4).toString("hex")).toBe("504b0304");
  const parts = readZipParts(xlsxBytes);
  expect(xlsxSheetNames(parts)).toEqual([...SHEET_TITLES]);
  const sheetXml = Object.entries(parts).filter(([name]) =>
    /^xl\/worksheets\/sheet\d+\.xml$/.test(name),
  );
  expect(sheetXml).toHaveLength(7);
  for (const [name, xml] of sheetXml) {
    expect(xml.toString("utf8"), `${name} no lleva formulas`).not.toMatch(/<f[\s>/]/);
  }
  expect(Object.keys(parts).some((name) => /vbaproject|externallinks/i.test(name))).toBe(false);
});

// ---------------------------------------------------------------------------------------------------------------
// P2 · L20-01 a L20-03 · el archivo
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P2 · L20-01 y L20-02 · G14 avisa antes de enviar un archivo vacio, de mas de 5 MB o que no es planilla", async ({
  page,
  world,
  smartpropUrl,
}) => {
  await signIn(page, smartpropUrl, world, world.tenants.A.owner);
  await openImport(page, smartpropUrl);
  await whenHydrated(pickButton(page));

  const problem = page.getByRole("alert").filter({ hasText: /archivo/i });
  await chooseFile(page, { name: "vacio.csv", mimeType: "text/csv", buffer: Buffer.alloc(0) });
  await expect(problem).toContainText("El archivo está vacío.");
  // 5 MB + 1 byte de texto.
  await chooseFile(page, {
    name: "grande.csv",
    mimeType: "text/csv",
    buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 0x61),
  });
  await expect(problem).toContainText("El archivo pesa más de 5 MB.");
  // Un PDF (bytes nulos al principio): ni xlsx ni texto.
  await chooseFile(page, {
    name: "planilla.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n\u0000\u0000binario\n", "utf8"),
  });
  await expect(problem).toContainText("El archivo no es un .xlsx ni un .csv.");
  // Nada se envio: el boton de revisar sigue apagado y no hay importaciones nuevas de A.
  await expect(page.getByRole("button", { name: "Revisar planilla" })).toBeDisabled();
});

// ---------------------------------------------------------------------------------------------------------------
// Ayudas de la vista previa
// ---------------------------------------------------------------------------------------------------------------

/** El valor de un dato rotulado (`<dt>`/`<dd>`) dentro de una tarjeta. */
const fact = (scope: Locator, label: string): Locator =>
  scope.locator("dt", { hasText: label }).locator("xpath=following-sibling::dd[1]");

type ErrorEntry = [number, string, string];

const sortedErrors = (rows: ErrorEntry[]): ErrorEntry[] =>
  [...rows].sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));

/** Filas de la tabla de errores que se esta mostrando: [fila, columna, problema], ordenadas. */
async function visibleErrors(page: Page, sheetLabel: string): Promise<ErrorEntry[]> {
  const table = page.getByRole("table", { name: `Errores de la hoja: ${sheetLabel}` });
  await expect(table).toBeVisible();
  const rows = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => {
      const head = tr.querySelector("th")?.textContent ?? "";
      const cells = [...tr.querySelectorAll("td")].map((td) => td.textContent?.trim() ?? "");
      return [Number(/\d+/.exec(head)?.[0]), cells[0], cells[1]] as [number, string, string];
    }),
  );
  return sortedErrors(rows);
}

/** El id de la importacion que G14 deja en la URL (`?importacion=`). */
function importIdFromUrl(page: Page): string {
  const id = new URL(page.url()).searchParams.get("importacion");
  return req(id, "el id de la importacion en la URL");
}

// ---------------------------------------------------------------------------------------------------------------
// P3 · L20-05 a L20-09 · subir la planilla de ejemplo y revisar la vista previa
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P3 · L20-05 a L20-09 y L20-18 · G14: la planilla de 44 filas se revisa fila por fila (campo y mensaje, sin el valor) con los saldos de apertura por moneda, y no se carga nada", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const ids = req(S.ids, "los documentos");
  const file = mainFile(ids);
  S.mainFile = file;
  const peopleBefore = await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [A.id]);
  const ledgerBefore = await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1`, [
    A.id,
  ]);
  const cashBefore = await db.count(`SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1`, [A.id]);

  await signIn(page, smartpropUrl, world, A.owner);
  await openImport(page, smartpropUrl);
  await uploadByUi(page, file);

  // Vista previa: conteos hechos a mano.
  await expect(
    page.getByRole("heading", { level: 2, name: "3 · Revisá antes de confirmar" }),
  ).toBeVisible();
  await expect(page.getByText("Leímos 44 filas: 22 están bien y 22 tienen error.")).toBeVisible();
  await expect(page.getByText("Todavía no se cargó nada en el libro.")).toBeVisible();
  const summary = page.getByRole("table", { name: "Qué hay en cada hoja" });
  for (const [sheet, counts] of Object.entries(EXPECTED_COUNTS)) {
    const row = summary
      .getByRole("row")
      .filter({ hasText: SHEET_LABELS[sheet as keyof typeof SHEET_LABELS] });
    await expect(row.getByRole("cell"), `conteos de ${sheet}`).toHaveText(counts.map(num));
  }
  const jobId = importIdFromUrl(page);

  // El trabajo, por la API: validado, 44 filas, 22 con error, el tamano del archivo y el vencimiento a 7 dias.
  const ownerA = await loginAs(api, world, A.owner);
  const job = await apiImport(api, ownerA, jobId);
  S.mainJob = job;
  expect(job).toMatchObject({
    status: "validated",
    fileFormat: "csv",
    sizeBytes: file.buffer.length,
    rowsTotal: 44,
    rowsError: 22,
    skipInvalidRows: false,
    failureCode: null,
  });
  for (const [sheet, [total, valid, error]] of Object.entries(EXPECTED_COUNTS)) {
    expect(job.summary.sheets[sheet as keyof typeof SHEET_LABELS], sheet).toEqual({
      total,
      valid,
      error,
      skipped: 0,
      applied: 0,
    });
  }
  expect(Date.parse(job.expiresAt) - Date.parse(job.createdAt)).toBe(7 * DAY_MS);

  // Los errores por hoja, uno por uno (L20-05 a L20-08): fila, columna de la plantilla y texto fijo del codigo.
  for (const [sheet, label] of Object.entries(SHEET_LABELS)) {
    const errorCount = EXPECTED_COUNTS[sheet as keyof typeof EXPECTED_COUNTS][2];
    const chip = page.getByRole("button", { name: `${label} (${String(errorCount)})` });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(await visibleErrors(page, label), `errores de ${label}`).toEqual(
      sortedErrors(EXPECTED_ERRORS[sheet]!),
    );
  }

  // SEC-30 / L20-05: la pantalla y la API NO muestran el valor de ninguna celda con error.
  const main = await page.locator("main").innerText();
  const forbidden = [
    "no-es-un-email",
    ids.badCbu,
    ids.ghostDni,
    ids.existingDni,
    "castillo",
    "ley_9999",
    "31/02/2026",
    "dueño",
  ];
  for (const value of forbidden) {
    expect(main, `la pantalla no muestra «${value}»`).not.toContain(value);
  }
  const rowsResult = await api.get(`${IMPORTS_PATH}/${jobId}/rows?status=error`, {
    token: ownerA,
  });
  expect(rowsResult.status, JSON.stringify(rowsResult.body)).toBe(200);
  const errorRows = ImportRowListDtoSchema.parse(envelope(rowsResult).data);
  expect(errorRows.total).toBe(22);
  const rowsText = JSON.stringify(rowsResult.body);
  for (const value of forbidden) expect(rowsText).not.toContain(value);
  expect(rowsText).not.toContain(ids.anaDni);
  for (const item of errorRows.items) {
    expect(Object.keys(item).sort(), "la fila no devuelve su dato").toEqual([
      "createdEntityId",
      "createdEntityType",
      "errors",
      "id",
      "rowNo",
      "sheet",
      "status",
    ]);
  }

  // Saldos iniciales por moneda (centavos hechos a mano): nunca se mezclan monedas.
  const openingSection = page.getByRole("region", { name: "Saldos iniciales" });
  await expect(openingSection).toBeVisible();
  for (const [currency, label] of [
    ["ARS", "Pesos (ARS)"],
    ["USD", "Dólares (USD)"],
  ] as const) {
    const card = openingSection.getByRole("listitem").filter({ hasText: label });
    const o = OPENING[currency];
    await expect(fact(card, "Cajas de terceros")).toHaveText(fmt(o.thirdPartyCash, currency));
    await expect(fact(card, "Cajas propias")).toHaveText(fmt(o.ownCash, currency));
    await expect(fact(card, "Cuotas adeudadas por inquilinos")).toHaveText(
      fmt(o.lesseeReceivable, currency),
    );
    await expect(fact(card, "A pagar a propietarios")).toHaveText(fmt(o.ownerPayable, currency));
    await expect(fact(card, "Depósitos en garantía")).toHaveText(fmt(o.deposits, currency));
    await expect(fact(card, "Diferencia con el patrimonio")).toHaveText(fmt(o.equity, currency));
    await expect(
      fact(
        card,
        o.coverageSurplus < 0 ? "Cobertura de terceros: Falta" : "Cobertura de terceros: Sobra",
      ),
    ).toHaveText(fmt(Math.abs(o.coverageSurplus), currency));
  }
  // El caso USD abre dos avisos (falta cobertura y el patrimonio queda negativo); el de ARS ninguno.
  const arsCard = openingSection.getByRole("listitem").filter({ hasText: "Pesos (ARS)" });
  const usdCard = openingSection.getByRole("listitem").filter({ hasText: "Dólares (USD)" });
  await expect(arsCard.getByRole("alert")).toHaveCount(0);
  await expect(usdCard).toContainText(
    "Las cajas de terceros no cubren lo que se debe a propietarios y depósitos. Se abrirá una alerta de fondos de terceros",
  );
  await expect(usdCard).toContainText(
    "Lo que se debe a propietarios y depósitos supera lo que hay en cajas. Revisá los saldos antes de confirmar",
  );

  // La decision es explicita: con errores, el unico camino es omitirlas.
  await expect(page.getByText("Las 22 filas con error no se importan.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Importar y omitir las filas con error" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancelar importación" })).toBeVisible();

  // Nada se cargo: ni personas, ni asientos, ni cajas.
  expect(await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [A.id])).toBe(peopleBefore);
  expect(await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1`, [A.id])).toBe(
    ledgerBefore,
  );
  expect(await db.count(`SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1`, [A.id])).toBe(
    cashBefore,
  );
  // El outbox no tiene trabajos de importacion y B no cambio.
  expect(
    await db.count(
      `SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'management_import'`,
      [A.id],
    ),
  ).toBe(0);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await importCount(db, B.id)).toBe(S.bImports);

  // NF-08: la vista previa, a 375 px, sin desborde y sin violaciones graves de axe.
  await settle(page);
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await settle(page);
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
});

// ---------------------------------------------------------------------------------------------------------------
// P4 · L20-10, L20-11, L20-13 · confirmar omitiendo las filas con error
// ---------------------------------------------------------------------------------------------------------------

/** Trabajos de importacion del outbox de un tenant: [estado, payload]. */
async function importJobsInOutbox(
  db: TestDb,
  tenantId: string,
): Promise<Array<{ status: string; payload: Record<string, unknown> }>> {
  return db.rows(
    `SELECT "status", "payload" FROM "OutboxJob" WHERE "tenantId" = $1 AND "type" = 'management_import' ORDER BY "createdAt"`,
    [tenantId],
  );
}

test("E2E-14g · P4 · L20-10, L20-11 y L20-13 · confirmar con errores y sin omitir da 409; el dialogo de G14 omite las 22 filas con error y el worker aplica las 22 validas", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
  worker,
}) => {
  const { A, B } = world.tenants;
  const job = req(S.mainJob, "la importacion principal");
  const ownerA = await loginAs(api, world, A.owner);

  // L20-10: sin omitir, 409 `IMPORT_HAS_ERRORS`; no se encola nada y el trabajo sigue validado.
  const refused = await api.post(`${IMPORTS_PATH}/${job.id}/confirm`, { token: ownerA, data: {} });
  expectFail(refused, 409, "IMPORT_HAS_ERRORS");
  expect((await apiImport(api, ownerA, job.id)).status).toBe("validated");
  expect(await importJobsInOutbox(db, A.id)).toEqual([]);

  // Por la interfaz: se vuelve a la importacion desde la URL (los saldos iniciales solo se ven al subir) y se confirma omitiendo.
  await signIn(page, smartpropUrl, world, A.owner);
  await openImport(page, smartpropUrl, `?importacion=${job.id}`);
  await expect(page.getByText("Leímos 44 filas: 22 están bien y 22 tienen error.")).toBeVisible();
  await expect(
    page.getByText(
      "Los saldos iniciales se muestran al subir la planilla. Si hace falta verlos de nuevo, cancelá y volvé a subirla.",
    ),
  ).toBeVisible();
  const confirmButton = page.getByRole("button", { name: "Importar y omitir las filas con error" });
  await whenHydrated(confirmButton);
  await confirmButton.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "¿Cargar la importación en el libro?" }),
  ).toBeVisible();
  await expect(dialog).toContainText(
    "Se van a cargar 22 filas y se van a omitir 22 con error. Las omitidas no se cargan después: hay que volver a subirlas.",
  );
  await expect(dialog).toContainText(
    "Esto escribe en el libro y no se deshace de una vez: lo que quede mal se corrige con reversas, una por una.",
  );
  // «Volver a la vista previa» no confirma nada.
  await dialog.getByRole("button", { name: "Volver a la vista previa" }).click();
  await expect(dialog).toBeHidden();
  expect((await apiImport(api, ownerA, job.id)).status).toBe("validated");
  expect(await importJobsInOutbox(db, A.id)).toEqual([]);

  await confirmButton.click();
  await dialog.getByRole("button", { name: "Sí, importar" }).click();
  const running = page.getByRole("status").filter({ hasText: "Estamos cargando tu planilla" });
  await expect(running).toBeVisible();
  await expect(running).toContainText(
    "Puede tardar un minuto. Podés salir de esta pantalla: la importación sigue sola.",
  );

  // Confirmado: el outbox lleva SOLO el id del trabajo y el libro sigue sin cambios hasta que corre el worker.
  const confirmed = await apiImport(api, ownerA, job.id);
  expect(confirmed).toMatchObject({ status: "confirmed", skipInvalidRows: true });
  const queued = await importJobsInOutbox(db, A.id);
  expect(queued).toHaveLength(1);
  expect(queued[0]!.payload).toEqual({ importJobId: job.id });
  expect(
    await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "sourceId" = $2`, [
      A.id,
      job.id,
    ]),
  ).toBe(0);
  const ids = req(S.ids, "los documentos");
  expect(
    await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1 AND "documentNumber" = $2`, [
      A.id,
      ids.anaDni,
    ]),
  ).toBe(0);

  // El worker aplica (el MISMO handler `management_import`, una transaccion del tenant): sin esperas, `runOnce`.
  const run = await worker.runOnce({ tenantIds: [A.id] });
  expect(run.tenantErrors, JSON.stringify(run)).toBe(0);
  expect((await importJobsInOutbox(db, A.id))[0]!.status).toBe("done");

  // La pantalla sondea y muestra el resultado con los conteos por hoja (hechos a mano).
  await expect(
    page.getByRole("heading", { level: 2, name: "Importación terminada" }),
  ).toBeVisible();
  await expect(page.getByText("Se cargaron 22 filas en el libro.")).toBeVisible();
  await expect(page.getByText("Se omitieron 22 filas con error.")).toBeVisible();
  const result = page.getByRole("table", { name: "4 · Resultado" });
  for (const [sheet, [, valid, error]] of Object.entries(EXPECTED_COUNTS)) {
    const row = result
      .getByRole("row")
      .filter({ hasText: SHEET_LABELS[sheet as keyof typeof SHEET_LABELS] });
    await expect(row.getByRole("cell"), `resultado de ${sheet}`).toHaveText([
      num(valid),
      num(error),
    ]);
  }
  const next = page.getByRole("navigation", { name: "Seguí por acá" });
  await expect(next.getByRole("link", { name: "Personas" })).toBeVisible();
  await expect(next.getByRole("link", { name: "Inmuebles" })).toBeVisible();
  await expect(next.getByRole("link", { name: "Contratos" })).toBeVisible();

  // El trabajo: completado, con quien confirmo y cuando; las filas validas `applied` y las otras `skipped` (L20-11).
  const done = await apiImport(api, ownerA, job.id);
  expect(done.status).toBe("completed");
  expect(done.failureCode).toBeNull();
  for (const [sheet, [, valid, error]] of Object.entries(EXPECTED_COUNTS)) {
    expect(done.summary.sheets[sheet as keyof typeof SHEET_LABELS], sheet).toMatchObject({
      applied: valid,
      skipped: error,
      valid: 0,
      error: 0,
    });
  }
  const dbJob = await db.one<{
    status: string;
    confirmedBy: string | null;
    confirmedAt: string | null;
    finishedAt: string | null;
  }>(
    `SELECT "status", "confirmedBy", "confirmedAt"::text, "finishedAt"::text FROM "ImportJob" WHERE "id" = $1`,
    [job.id],
  );
  expect(dbJob.status).toBe("completed");
  expect(dbJob.confirmedBy).toBe(A.owner.id);
  expect(dbJob.confirmedAt).not.toBeNull();
  expect(dbJob.finishedAt).not.toBeNull();
  const byStatus = await db.rows<{ status: string; n: string }>(
    `SELECT "status", count(*)::text AS n FROM "ImportRow" WHERE "jobId" = $1 GROUP BY "status" ORDER BY "status"`,
    [job.id],
  );
  expect(byStatus).toEqual([
    { status: "applied", n: "22" },
    { status: "skipped", n: "22" },
  ]);

  // Auditoria: solo conteos, nunca nombres, documentos ni el nombre del archivo (SEC-30).
  const audits = await db.rows<{ action: string; before: unknown; after: unknown }>(
    `SELECT "action", "before", "after" FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 ORDER BY "createdAt"`,
    [A.id, job.id],
  );
  expect(audits.map((a) => a.action)).toEqual([
    "management.import.uploaded",
    "management.import.confirmed",
    "management.import.completed",
  ]);
  const auditText = JSON.stringify(audits);
  for (const value of [NAME.ana, NAME.bruno, ids.anaDni, ids.carlaDni, MAIN_FILE_NAME, "@"]) {
    expect(auditText, `la auditoria no lleva «${value}»`).not.toContain(value);
  }
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await importCount(db, B.id)).toBe(S.bImports);
});
