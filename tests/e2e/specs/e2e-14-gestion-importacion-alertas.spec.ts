import type { Locator, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  ApiFailSchema,
  AlertSummaryDtoSchema,
  CoverageDtoSchema,
  ImportJobDtoSchema,
  ImportPreviewDtoSchema,
  ImportRowListDtoSchema,
  type AdminTenantFeaturesDto,
  type AlertSummaryDto,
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
import { envelope, type Api, type ApiResult } from "../support/api";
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
  daysBetween,
  fmt,
  inputAmount,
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
  addDays,
  dayOf,
  localDayIn,
  localDayLabel,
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
const COVERAGE_PATH = `${MANAGEMENT}/cash/coverage`;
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
  /** Cuerpos de las respuestas 422 `IMPORT_FILE_INVALID` de P11 (los mira P11b). */
  invalidBodies: unknown[];
  /** Sobrante de la cobertura de terceros de A por moneda, antes de importar. */
  coverageBefore: Record<
    "ARS" | "USD",
    { surplus: number; deficit: number; covered: boolean }
  > | null;
  /** Alertas `coverage_deficit` abiertas de A antes de importar (otros E2E-14 dejan alguna de ARS que el cron diario aun no cerro). */
  coverageAlertsBefore: string[] | null;
  /** La zona horaria que tenia C antes de pasarla a Tokyo. */
  cTimezone: string | null;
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
  invalidBodies: [],
  coverageBefore: null,
  coverageAlertsBefore: null,
  cTimezone: null,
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
  if (S.cTimezone !== null) {
    await db.execAsSuperadmin(`UPDATE "Tenant" SET "timezone" = $2 WHERE "id" = $1`, [
      world.tenants.C.id,
      S.cTimezone,
    ]);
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
      {
        ownerDocumentType: "dni",
        ownerDocumentNumber: ids.anaDni,
        currency: "USD",
        amount: "100000",
      },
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
    ownerPayable: 10_000_000, // 100.000,00
    deposits: 80_050,
    equity: -10_040_050, // 400 - 100.000 - 800,50
    coverageSurplus: -10_040_050,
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
// P2b · L20-02 y L20-03 · el rechazo del servidor, por la interfaz
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P2b · L20-02 y L20-03 · G14 explica el 422 de la API (planilla sin la forma de la plantilla, o `.xlsx` con una formula) y no deja ninguna importacion", async ({
  page,
  world,
  db,
  smartpropUrl,
}) => {
  const { A } = world.tenants;
  const before = await importCount(db, A.id);
  await signIn(page, smartpropUrl, world, A.owner);
  await openImport(page, smartpropUrl);
  const alert = page.getByRole("alert").filter({ hasText: "formato de la plantilla" });
  const expected =
    "El archivo no tiene el formato de la plantilla: revisá las hojas y los encabezados, y que no tenga fórmulas ni macros.";

  // Un CSV al que le faltan columnas obligatorias.
  await uploadByUi(
    page,
    csvFile("faltan.csv", rawCsv("#hoja,personas\r\nnombre,email\r\nAna,ana@example.com\r\n")),
  );
  await expect(alert).toHaveText(expected);
  // Un `.xlsx` con una formula: nunca se evalua, se rechaza el libro entero.
  const rows = sheetCells("people", [
    {
      name: "Con formula",
      kind: "fisica",
      roles: "propietario",
      documentType: "dni",
      documentNumber: randomDni(),
    },
  ]);
  const withFormula = buildXlsx([
    {
      name: "personas",
      rows: rows.map((row, index) =>
        index === 0 ? row : row.map((cell, c) => (c === 0 ? { formula: "1+1", value: "2" } : cell)),
      ),
    },
  ]);
  await chooseFile(page, xlsxFile("formula.xlsx", withFormula));
  await page.getByRole("button", { name: "Revisar planilla" }).click();
  await expect(alert).toHaveText(expected);
  // Sigue en el paso de subir y no se creo nada.
  await expect(page.getByRole("heading", { level: 2, name: "2 · Subí tu planilla" })).toBeVisible();
  expect(await importCount(db, A.id)).toBe(before);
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
  S.coverageBefore = await apiCoverage(api, await loginAs(api, world, A.owner));
  S.coverageAlertsBefore = (await dbAlerts(db, A.id))
    .filter((a) => a.type === "coverage_deficit" && a.status === "open")
    .map((a) => a.id);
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

// ---------------------------------------------------------------------------------------------------------------
// P5 · L20-13 y L20-14 · lo que quedo en la base (todo escrito a mano, al centavo)
// ---------------------------------------------------------------------------------------------------------------

/** Movimientos de un asiento como texto `sentido|cuenta|de quien|centavos`, ordenados. */
async function linesOfTransaction(db: TestDb, tenantId: string, key: string): Promise<string[]> {
  const rows = await db.rows<{ line: string }>(
    `SELECT e."direction" || '|' || a."code" || '|' || coalesce(ca."name", pe."name", pr."address", '-') || '|' || e."amount"::text AS line
       FROM "LedgerTransaction" t
       JOIN "LedgerEntry" e ON e."transactionId" = t."id" AND e."tenantId" = t."tenantId"
       JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
  LEFT JOIN "CashAccount" ca ON ca."id" = a."cashAccountId"
  LEFT JOIN "Person" pe ON pe."id" = a."personId"
  LEFT JOIN "LeaseContract" c ON c."id" = a."contractId"
  LEFT JOIN "Property" pr ON pr."id" = c."propertyId"
      WHERE t."tenantId" = $1 AND t."idempotencyKey" = $2`,
    [tenantId, key],
  );
  return rows.map((r) => r.line).sort();
}

test("E2E-14g · P5 · L20-13, L20-14 y L20-18 · lo importado queda en la base: 6 personas, 2 inmuebles con titulares, 2 contratos activos, 3 cuotas emitidas y un asiento de apertura por moneda que balancea con 3.1", async ({
  world,
  db,
  api,
}) => {
  const { A, B } = world.tenants;
  const job = req(S.mainJob, "la importacion principal");
  const ids = req(S.ids, "los documentos");
  const ownerA = await loginAs(api, world, A.owner);

  // Personas: las seis validas (y la que ya existia), con sus datos normalizados; las filas con error no crearon nada.
  const people = await db.rows<{
    name: string;
    kind: string;
    roles: string[];
    documentType: string;
    documentNumber: string;
    emailNorm: string | null;
    phoneE164: string | null;
    hasCbu: boolean;
  }>(
    `SELECT "name", "kind", "roles", "documentType", "documentNumber", "emailNorm", "phoneE164", ("cbu" IS NOT NULL) AS "hasCbu"
       FROM "Person" WHERE "tenantId" = $1 AND "name" LIKE $2 ORDER BY "name"`,
    [A.id, `%${U}`],
  );
  const byName = new Map(people.map((p) => [p.name, p]));
  expect([...byName.keys()].sort()).toEqual(
    [NAME.ana, NAME.bruno, NAME.carla, NAME.diego, NAME.srl, NAME.formula, NAME.existing].sort(),
  );
  expect(byName.get(NAME.ana)).toMatchObject({
    kind: "natural",
    roles: ["owner"],
    documentType: "dni",
    documentNumber: ids.anaDni,
    emailNorm: `ana.${U}@example.com`,
    hasCbu: true,
  });
  expect(byName.get(NAME.ana)!.phoneE164).toMatch(/^\+54\d+5550111$/);
  expect(byName.get(NAME.bruno)).toMatchObject({
    kind: "natural",
    roles: expect.arrayContaining(["owner", "guarantor"]),
    hasCbu: false,
  });
  expect(byName.get(NAME.carla)).toMatchObject({ roles: ["lessee"], documentNumber: ids.carlaDni });
  expect(byName.get(NAME.srl)).toMatchObject({
    kind: "legal",
    roles: ["supplier"],
    documentType: "cuit",
    documentNumber: ids.srlCuit,
  });
  // L20-18: el nombre que empieza con `=` es TEXTO, tal cual.
  expect(byName.get(NAME.formula)).toMatchObject({ roles: ["lessee"] });
  expect(byName.get(NAME.formula)!.name.startsWith("=SUMA(1+1)")).toBe(true);
  // La persona que ya existia no se toco.
  expect(byName.get(NAME.existing)).toMatchObject({
    documentNumber: ids.existingDni,
    roles: ["owner"],
  });

  // Inmuebles con sus titulares (10000 bp en total) y sin publicacion; los de las filas con error no existen.
  const properties = await db.rows<{
    address: string;
    owners: Array<{ name: string; bp: number }>;
  }>(
    `SELECT p."address", json_agg(json_build_object('name', pe."name", 'bp', po."shareBp") ORDER BY po."shareBp" DESC, pe."name") AS owners
       FROM "PropertyOwner" po
       JOIN "Property" p ON p."id" = po."propertyId" AND p."tenantId" = po."tenantId"
       JOIN "Person" pe ON pe."id" = po."personId"
      WHERE po."tenantId" = $1 AND p."address" LIKE $2 GROUP BY p."address" ORDER BY p."address"`,
    [A.id, `%${U}%`],
  );
  expect(properties).toEqual(
    [
      { address: ADDRESS.a1, owners: [{ name: NAME.ana, bp: 10_000 }] },
      {
        address: ADDRESS.b1,
        owners: [
          { name: NAME.ana, bp: 6_000 },
          { name: NAME.bruno, bp: 4_000 },
        ],
      },
    ].sort((a, b) => a.address.localeCompare(b.address)),
  );
  expect(
    await db.count(
      `SELECT 1 FROM "Property" WHERE "tenantId" = $1 AND ("address" LIKE $2 OR "address" LIKE $3 OR "address" LIKE $4)`,
      [A.id, `Belgrano 789 ${U}%`, `Sarmiento 321 ${U}%`, `Rivadavia 654 ${U}%`],
    ),
  ).toBe(0);
  expect(
    await db.count(
      `SELECT 1 FROM "Listing" l JOIN "Property" p ON p."id" = l."propertyId" WHERE p."tenantId" = $1 AND p."address" LIKE $2`,
      [A.id, `%${U}%`],
    ),
  ).toBe(0);

  // Contratos activos, con su ancla de ajuste (L20-13) y el deposito retenido.
  const contracts = await db.rows<{
    address: string;
    lessee: string;
    status: string;
    startDate: string;
    endDate: string;
    currency: string;
    baseRentAmount: string;
    currentRentAmount: string;
    indexType: string;
    adjustEveryMonths: number | null;
    dueDay: number;
    lateFeeDailyBp: number;
    lateFeeDestination: string | null;
    adminFeeBp: number;
    adminFeeBase: string;
    depositAmount: string;
    depositStatus: string;
    adjustmentAnchor: string | null;
    activatedAt: string | null;
  }>(
    `SELECT p."address", l."name" AS lessee, c."status", c."startDate"::text, c."endDate"::text, c."currency",
            c."baseRentAmount"::text, c."currentRentAmount"::text, c."indexType", c."adjustEveryMonths", c."dueDay", c."lateFeeDailyBp",
            c."lateFeeDestination", c."adminFeeBp", c."adminFeeBase", c."depositAmount"::text, c."depositStatus",
            c."adjustmentAnchor"::text, c."activatedAt"::text
       FROM "LeaseContract" c JOIN "Property" p ON p."id" = c."propertyId" JOIN "Person" l ON l."id" = c."lesseeId"
      WHERE c."tenantId" = $1 AND p."address" LIKE $2 ORDER BY p."address"`,
    [A.id, `%${U}%`],
  );
  const a1 = contracts.find((c) => c.address === ADDRESS.a1);
  const b1 = contracts.find((c) => c.address === ADDRESS.b1);
  expect(contracts, "solo los dos contratos validos").toHaveLength(2);
  expect(a1).toMatchObject({
    lessee: NAME.carla,
    status: "active",
    startDate: PM3,
    endDate: month(21),
    currency: "ARS",
    baseRentAmount: "50000000",
    currentRentAmount: "50000000",
    indexType: "ipc",
    adjustEveryMonths: 3,
    dueDay: 10,
    lateFeeDailyBp: 10,
    lateFeeDestination: "owner",
    adminFeeBp: 600,
    adminFeeBase: "rent",
    depositAmount: "50000000",
    depositStatus: "held",
    // L20-13: sin «ultimo_ajuste» el ancla es el inicio del contrato.
    adjustmentAnchor: PM3,
  });
  expect(a1!.activatedAt).not.toBeNull();
  expect(b1).toMatchObject({
    lessee: NAME.diego,
    status: "active",
    startDate: PM2,
    endDate: month(22),
    currency: "USD",
    baseRentAmount: "80050",
    currentRentAmount: "80050",
    indexType: "none",
    adjustEveryMonths: null,
    dueDay: 5,
    lateFeeDailyBp: 0,
    adminFeeBp: 500,
    depositAmount: "80050",
    depositStatus: "held",
  });

  // Cuotas adeudadas: nacen EMITIDAS (asiento A: Debe 1.4 del contrato, Haber 2.2 de cada propietario) y sin cobros.
  const installments = await db.rows<{
    address: string;
    periodMonth: string;
    dueDate: string;
    status: string;
    totalAmount: string;
    paidAmount: string;
    tx: string | null;
  }>(
    `SELECT p."address", i."periodMonth"::text, i."dueDate"::text, i."status", i."totalAmount"::text, i."paidAmount"::text, i."issueTransactionId" AS tx
       FROM "Installment" i JOIN "LeaseContract" c ON c."id" = i."contractId" JOIN "Property" p ON p."id" = c."propertyId"
      WHERE i."tenantId" = $1 AND p."address" LIKE $2 ORDER BY p."address", i."periodMonth"`,
    [A.id, `%${U}%`],
  );
  expect(installments.map(({ tx: _tx, ...row }) => row)).toEqual([
    {
      address: ADDRESS.a1,
      periodMonth: PM2,
      dueDate: dayOf(PM2, 10),
      status: "issued",
      totalAmount: "50000000",
      paidAmount: "0",
    },
    {
      address: ADDRESS.a1,
      periodMonth: PM1,
      dueDate: dayOf(PM1, 10),
      status: "issued",
      totalAmount: "50000000",
      paidAmount: "0",
    },
    {
      address: ADDRESS.b1,
      periodMonth: PM1,
      dueDate: dayOf(PM1, 5),
      status: "issued",
      totalAmount: "80050",
      paidAmount: "0",
    },
  ]);
  const issueLines = async (tx: string | null): Promise<string[]> => {
    const rows = await db.rows<{ line: string }>(
      `SELECT e."direction" || '|' || a."code" || '|' || coalesce(pe."name", pr."address", '-') || '|' || e."amount"::text AS line
         FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a."id" = e."accountId" AND a."tenantId" = e."tenantId"
    LEFT JOIN "Person" pe ON pe."id" = a."personId"
    LEFT JOIN "LeaseContract" c ON c."id" = a."contractId"
    LEFT JOIN "Property" pr ON pr."id" = c."propertyId"
        WHERE e."transactionId" = $1`,
      [req(tx, "el asiento de la cuota")],
    );
    return rows.map((r) => r.line).sort();
  };
  // Los dos asientos de A1 (un propietario al 100 %) y el de B1: 80.050 * 60 % = 48.030 y 40 % = 32.020.
  for (const index of [0, 1]) {
    expect(await issueLines(installments[index]!.tx)).toEqual(
      [`debit|1.4|${ADDRESS.a1}|50000000`, `credit|2.2|${NAME.ana}|50000000`].sort(),
    );
  }
  expect(await issueLines(installments[2]!.tx)).toEqual(
    [
      `debit|1.4|${ADDRESS.b1}|80050`,
      `credit|2.2|${NAME.ana}|48030`,
      `credit|2.2|${NAME.bruno}|32020`,
    ].sort(),
  );

  // Saldos de apertura: un asiento por moneda (hasta 100 movimientos, O-77), con la clave `import:<trabajo>:opening:<moneda>:<n>`, fechada el dia de la confirmacion.
  const openings = await db.rows<{
    kind: string;
    sourceType: string;
    sourceId: string;
    occurredOn: string;
    idempotencyKey: string;
    createdBy: string | null;
  }>(
    `SELECT "kind", "sourceType", "sourceId", "occurredOn"::text, "idempotencyKey", "createdBy"
       FROM "LedgerTransaction" WHERE "tenantId" = $1 AND "sourceId" = $2 ORDER BY "idempotencyKey"`,
    [A.id, job.id],
  );
  expect(openings).toEqual([
    {
      kind: "opening_balance",
      sourceType: "import_job",
      sourceId: job.id,
      occurredOn: TODAY,
      idempotencyKey: `import:${job.id}:opening:ARS:1`,
      createdBy: A.owner.id,
    },
    {
      kind: "opening_balance",
      sourceType: "import_job",
      sourceId: job.id,
      occurredOn: TODAY,
      idempotencyKey: `import:${job.id}:opening:USD:1`,
      createdBy: A.owner.id,
    },
  ]);
  const ars = await linesOfTransaction(db, A.id, `import:${job.id}:opening:ARS:1`);
  expect(ars).toEqual(
    [
      `debit|1.2|${CASH.bank}|100000000`,
      `debit|1.1|${CASH.cash}|5000000`,
      `debit|1.1|${CASH.own}|20000000`,
      `credit|2.1|${NAME.ana}|25000000`,
      `credit|2.1|${NAME.bruno}|10000050`,
      `credit|2.3|${ADDRESS.a1}|50000000`,
      `credit|3.1|-|39999950`,
    ].sort(),
  );
  const usd = await linesOfTransaction(db, A.id, `import:${job.id}:opening:USD:1`);
  expect(usd).toEqual(
    [
      `debit|1.1|${CASH.usd}|40000`,
      `credit|2.1|${NAME.ana}|10000000`,
      `credit|2.3|${ADDRESS.b1}|80050`,
      `debit|3.1|-|10040050`,
    ].sort(),
  );
  // Cada asiento balancea por si solo (125.000.000 y 10.080.050) y el libro de A entero tambien.
  const sums = (lines: string[]): { debit: number; credit: number } => ({
    debit: lines
      .filter((l) => l.startsWith("debit"))
      .reduce((n, l) => n + Number(l.split("|")[3]), 0),
    credit: lines
      .filter((l) => l.startsWith("credit"))
      .reduce((n, l) => n + Number(l.split("|")[3]), 0),
  });
  expect(sums(ars)).toEqual({ debit: 125_000_000, credit: 125_000_000 });
  expect(sums(usd)).toEqual({ debit: 10_080_050, credit: 10_080_050 });
  const totals = await db.one<{ debit: string; credit: string }>(
    `SELECT coalesce(sum("amount") FILTER (WHERE "direction" = 'debit'), 0)::text AS debit,
            coalesce(sum("amount") FILTER (WHERE "direction" = 'credit'), 0)::text AS credit
       FROM "LedgerEntry" WHERE "tenantId" = $1`,
    [A.id],
  );
  expect(totals.debit).toBe(totals.credit);

  // Cajas creadas con sus saldos (centavos) y el dato bancario; las filas con error no crearon cajas.
  const cash = (await apiCashAccounts(api, ownerA)).filter((c) => c.name.endsWith(U));
  const cashByName = new Map(cash.map((c) => [c.name, c]));
  expect([...cashByName.keys()].sort()).toEqual(
    [CASH.bank, CASH.cash, CASH.own, CASH.usd, CASH.previous].sort(),
  );
  expect(cashByName.get(CASH.bank)).toMatchObject({
    kind: "bank",
    custody: "third_party",
    currency: "ARS",
    balance: 100_000_000,
  });
  expect(cashByName.get(CASH.cash)).toMatchObject({
    kind: "cash",
    custody: "third_party",
    balance: 5_000_000,
  });
  expect(cashByName.get(CASH.own)).toMatchObject({ custody: "own", balance: 20_000_000 });
  expect(cashByName.get(CASH.usd)).toMatchObject({ currency: "USD", balance: 40_000 });
  expect(cashByName.get(CASH.previous)).toMatchObject({ balance: 0 });
  const bank = await db.one<{ bankName: string | null; accountLast4: string | null }>(
    `SELECT "bankName", "accountLast4" FROM "CashAccount" WHERE "tenantId" = $1 AND "name" = $2`,
    [A.id, CASH.bank],
  );
  expect(bank).toEqual({ bankName: "Banco Ficticio", accountLast4: "1234" });

  // Cada fila aplicada dice que creo (L20-13): 6 personas, 2 inmuebles, 2 contratos, 3 cuotas y 4 cajas; saldos y depositos no crean entidad.
  const created = await db.rows<{ sheet: string; type: string | null; n: string }>(
    `SELECT "sheet", "createdEntityType" AS type, count(*)::text AS n FROM "ImportRow"
      WHERE "jobId" = $1 AND "status" = 'applied' GROUP BY "sheet", "createdEntityType" ORDER BY "sheet"`,
    [job.id],
  );
  expect(created).toEqual(
    [
      { sheet: "contracts", type: "lease_contract", n: "2" },
      { sheet: "opening_cash", type: "cash_account", n: "4" },
      { sheet: "opening_deposit", type: null, n: "2" },
      { sheet: "opening_lessee", type: "installment", n: "3" },
      { sheet: "opening_owner", type: null, n: "3" },
      { sheet: "people", type: "person", n: "6" },
      { sheet: "properties", type: "property", n: "2" },
    ].sort((a, b) => a.sheet.localeCompare(b.sheet)),
  );
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P6 · L20-13 · lo importado en las pantallas de la gestion
// ---------------------------------------------------------------------------------------------------------------

/** MM/AAAA, como lo escribe la cuenta corriente. */
const statementPeriod = (period: string): string => `${period.slice(5, 7)}/${period.slice(0, 4)}`;

test("E2E-14g · P6 · L20-13 y L20-14 · lo importado se ve en Personas, Inmuebles, Contratos, Cuenta corriente y Caja, con los asientos de apertura al centavo", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  await signIn(page, smartpropUrl, world, A.owner);

  // Personas: las seis importadas y la que ya existia; ninguna de las filas con error.
  await page.goto(`${smartpropUrl}/panel/gestion/personas?q=${U}`);
  await expect(page.getByRole("heading", { level: 1, name: "Personas" })).toBeVisible();
  for (const name of [NAME.ana, NAME.bruno, NAME.carla, NAME.diego, NAME.srl, NAME.existing]) {
    await expect(rowWith(page, name)).toBeVisible();
  }
  // L20-18: el nombre que empieza con `=` se muestra como texto.
  await expect(rowWith(page, NAME.formula)).toBeVisible();
  for (const name of [`Ana de nuevo ${U}`, `Repetida ${U}`, `Documento malo ${U}`]) {
    await expect(page.getByText(name)).toHaveCount(0);
  }

  // Inmuebles administrados.
  await page.goto(`${smartpropUrl}/panel/gestion/inmuebles?q=${U}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Inmuebles administrados" }),
  ).toBeVisible();
  await expect(page.getByText(ADDRESS.a1).first()).toBeVisible();
  await expect(page.getByText(ADDRESS.b1).first()).toBeVisible();
  await expect(page.getByText(`Belgrano 789 ${U}`)).toHaveCount(0);

  // Contratos: los dos, activos.
  await page.goto(`${smartpropUrl}/panel/gestion/contratos?q=${U}`);
  await expect(page.getByRole("heading", { level: 1, name: "Contratos" })).toBeVisible();
  await expect(rowWith(page, ADDRESS.a1)).toContainText("Vigente");
  await expect(rowWith(page, ADDRESS.b1)).toContainText("Vigente");
  const contractIds = await db.rows<{ id: string; address: string }>(
    `SELECT c."id", p."address" FROM "LeaseContract" c JOIN "Property" p ON p."id" = c."propertyId"
      WHERE c."tenantId" = $1 AND p."address" LIKE $2`,
    [A.id, `%${U}%`],
  );
  const a1 = req(
    contractIds.find((c) => c.address === ADDRESS.a1),
    "el contrato A1",
  );
  const b1 = req(
    contractIds.find((c) => c.address === ADDRESS.b1),
    "el contrato B1",
  );
  await page.goto(`${smartpropUrl}/panel/gestion/contratos/${a1.id}`);
  await expect(page.getByRole("heading", { level: 1, name: ADDRESS.a1 })).toBeVisible();
  await expect(page.getByText(NAME.carla).first()).toBeVisible();
  await expect(page.getByText(fmt(50_000_000)).first()).toBeVisible();

  // Cuenta corriente del inquilino de A1: dos cuotas de 500.000,00 emitidas por la importacion; debe 1.000.000,00.
  await page.goto(`${smartpropUrl}/panel/gestion/cuenta-corriente/inquilino/${a1.id}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Cuenta corriente del inquilino" }),
  ).toBeVisible();
  await expect(rowWith(page, `Cuota ${statementPeriod(PM2)}`).first()).toContainText(
    fmt(50_000_000),
  );
  await expect(rowWith(page, `Cuota ${statementPeriod(PM1)}`).first()).toContainText(
    fmt(50_000_000),
  );
  await expect(page.getByText("Saldo que debe:").locator("..")).toContainText(fmt(100_000_000));
  // B1 (USD): una cuota de US$ 800,50.
  await page.goto(`${smartpropUrl}/panel/gestion/cuenta-corriente/inquilino/${b1.id}`);
  await expect(rowWith(page, `Cuota ${statementPeriod(PM1)}`).first()).toContainText(
    fmt(80_050, "USD"),
  );
  await expect(page.getByText("Saldo que debe:").locator("..")).toContainText(fmt(80_050, "USD"));

  // Cuenta corriente de los propietarios: el saldo inicial de cada uno, por moneda.
  const people = await db.rows<{ id: string; name: string }>(
    `SELECT "id", "name" FROM "Person" WHERE "tenantId" = $1 AND "name" IN ($2, $3)`,
    [A.id, NAME.ana, NAME.bruno],
  );
  const ana = req(
    people.find((p) => p.name === NAME.ana),
    "Ana",
  );
  const bruno = req(
    people.find((p) => p.name === NAME.bruno),
    "Bruno",
  );
  const owed = async (personId: string, currency: "ARS" | "USD", centavos: number) => {
    await page.goto(
      `${smartpropUrl}/panel/gestion/cuenta-corriente/propietario/${personId}?moneda=${currency}`,
    );
    await expect(
      page.getByRole("heading", { level: 1, name: "Cuenta corriente del propietario" }),
    ).toBeVisible();
    await expect(page.getByText("Saldo a favor del propietario:").locator("..")).toContainText(
      fmt(centavos, currency),
    );
    await expect(rowWith(page, "Saldo inicial").first()).toContainText(fmt(centavos, currency));
  };
  await owed(ana.id, "ARS", 25_000_000);
  await owed(ana.id, "USD", 10_000_000);
  await owed(bruno.id, "ARS", 10_000_050);

  // Caja y bancos: las cuatro cajas nuevas con su saldo de apertura (la que ya existia sigue en cero).
  await page.goto(`${smartpropUrl}/panel/gestion/caja`);
  await expect(page.getByRole("heading", { level: 1, name: "Caja y bancos" })).toBeVisible();
  await expect(rowWith(page, CASH.bank)).toContainText(fmt(100_000_000));
  await expect(rowWith(page, CASH.bank)).toContainText("De terceros");
  await expect(rowWith(page, CASH.cash)).toContainText(fmt(5_000_000));
  await expect(rowWith(page, CASH.own)).toContainText(fmt(20_000_000));
  await expect(rowWith(page, CASH.own)).toContainText("Propios");
  await expect(rowWith(page, CASH.usd)).toContainText(fmt(40_000, "USD"));
  await expect(rowWith(page, CASH.previous)).toContainText(fmt(0));
  const bank = (await apiCashAccounts(api, ownerA)).find((c) => c.name === CASH.bank);
  await page.goto(`${smartpropUrl}/panel/gestion/caja/${req(bank, "la caja del banco").id}`);
  await expect(rowWith(page, "Saldo inicial").first()).toContainText(fmt(100_000_000));

  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P7 · L20-04 y L20-12 · el mismo archivo y una confirmacion repetida
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P7 · L20-04 y L20-12 · el mismo archivo ya importado da 409 IMPORT_DUPLICATE_FILE (G14 lo explica) y confirmar o cancelar la importacion terminada no encola nada", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const job = req(S.mainJob, "la importacion principal");
  const file = req(S.mainFile, "el archivo principal");
  const ownerA = await loginAs(api, world, A.owner);
  const jobsBefore = await importCount(db, A.id);

  // L20-04 por la interfaz: se vuelve a subir el MISMO archivo (los mismos bytes) y G14 lo explica; no se crea otra importacion.
  await signIn(page, smartpropUrl, world, A.owner);
  await openImport(page, smartpropUrl);
  await uploadByUi(page, file);
  await expect(
    page.getByRole("alert").filter({ hasText: "Este mismo archivo ya se importó" }),
  ).toHaveText(
    "Este mismo archivo ya se importó o se está importando. Si lo corregiste, guardalo de nuevo y subilo.",
  );
  await expect(page.getByRole("heading", { level: 2, name: "2 · Subí tu planilla" })).toBeVisible();
  expect(await importCount(db, A.id)).toBe(jobsBefore);

  // L20-12: confirmar otra vez una importacion ya completada es 409 `IMPORT_DUPLICATE_FILE` y NO encola otro trabajo (O-76).
  const again = await api.post(`${IMPORTS_PATH}/${job.id}/confirm`, {
    token: ownerA,
    data: { skipInvalidRows: true },
  });
  expectFail(again, 409, "IMPORT_DUPLICATE_FILE");
  // Cancelar una terminada: 409 `INVALID_TRANSITION`.
  const cancel = await api.post(`${IMPORTS_PATH}/${job.id}/cancel`, { token: ownerA, data: {} });
  expectFail(cancel, 409, "INVALID_TRANSITION");
  expect(await importJobsInOutbox(db, A.id)).toHaveLength(1);
  expect((await apiImport(api, ownerA, job.id)).status).toBe("completed");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P8 · L20-17 · cancelar sin confirmar
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P8 · L20-17 y L20-12 · cancelar una importacion vacia los datos de las filas, no carga nada y ya no se puede confirmar", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const dni = randomDni();
  const file = csvFile(
    `cancelar-${U}.csv`,
    buildCsv({
      people: [
        {
          name: `Cancelada ${U}`,
          kind: "fisica",
          roles: "propietario",
          documentType: "dni",
          documentNumber: dni,
        },
        {
          name: `Con error ${U}`,
          kind: "fisica",
          roles: "propietario",
          documentType: "dni",
          documentNumber: randomDni(),
          email: "mal-email",
        },
      ],
    }),
  );

  await signIn(page, smartpropUrl, world, A.owner);
  await openImport(page, smartpropUrl);
  await uploadByUi(page, file);
  await expect(page.getByText("Leímos 2 filas: 1 está bien y 1 tiene error.")).toBeVisible();
  const jobId = importIdFromUrl(page);
  // El dato de una fila VALIDA se guarda (con datos personales) hasta confirmar, cancelar o vencer; el de una con error, nunca.
  const stored = await db.rows<{ status: string; hasData: boolean }>(
    `SELECT "status", ("data" IS NOT NULL) AS "hasData" FROM "ImportRow" WHERE "jobId" = $1 ORDER BY "rowNo"`,
    [jobId],
  );
  expect(stored).toEqual([
    { status: "valid", hasData: true },
    { status: "error", hasData: false },
  ]);

  const cancel = page.getByRole("button", { name: "Cancelar importación" });
  await whenHydrated(cancel);
  await cancel.click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Cancelaste la importación" }),
  ).toBeVisible();
  await expect(
    page.getByText("No se cargó nada y descartamos los datos de la planilla."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Subir otra planilla" })).toBeVisible();

  expect((await apiImport(api, ownerA, jobId)).status).toBe("cancelled");
  // L20-17: los datos personales de las filas se vacian al instante; las filas quedan con su estado.
  expect(
    await db.rows(
      `SELECT "status", ("data" IS NOT NULL) AS "hasData" FROM "ImportRow" WHERE "jobId" = $1 ORDER BY "rowNo"`,
      [jobId],
    ),
  ).toEqual([
    { status: "valid", hasData: false },
    { status: "error", hasData: false },
  ]);
  expect(
    await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1 AND "documentNumber" = $2`, [
      A.id,
      dni,
    ]),
  ).toBe(0);
  // Una cancelada no se confirma ni se cancela de nuevo (409 `INVALID_TRANSITION`) y no encola nada.
  expectFail(
    await api.post(`${IMPORTS_PATH}/${jobId}/confirm`, {
      token: ownerA,
      data: { skipInvalidRows: true },
    }),
    409,
    "INVALID_TRANSITION",
  );
  expectFail(
    await api.post(`${IMPORTS_PATH}/${jobId}/cancel`, { token: ownerA, data: {} }),
    409,
    "INVALID_TRANSITION",
  );
  expect(await importJobsInOutbox(db, A.id)).toHaveLength(1);
  // Recargar la pantalla muestra el estado, no una vista previa.
  await page.goto(`${IMPORT_URL(smartpropUrl)}?importacion=${jobId}`);
  await expect(
    page.getByRole("heading", { level: 2, name: "Cancelaste la importación" }),
  ).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P9 · L20-15 · si algo falla al aplicar, rollback completo
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P9 · L20-15 · si los datos cambian despues de la vista previa el trabajo queda `failed` (STATE_CHANGED), no se carga NADA y G14 lo explica sin datos personales", async ({
  page,
  world,
  db,
  api,
  playwright,
  smartpropUrl,
  worker,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const dniOne = randomDni();
  const dniTwo = randomDni();
  const file = csvFile(
    `rollback-${U}.csv`,
    buildCsv({
      people: [
        {
          name: `Rollback Uno ${U}`,
          kind: "fisica",
          roles: "propietario",
          documentType: "dni",
          documentNumber: dniOne,
        },
        {
          name: `Rollback Dos ${U}`,
          kind: "fisica",
          roles: "propietario",
          documentType: "dni",
          documentNumber: dniTwo,
        },
      ],
      properties: [
        {
          ref: "RB-1",
          address: `Rollback 1 ${U}`,
          propertyType: "casa",
          owner1DocumentType: "dni",
          owner1DocumentNumber: dniOne,
          owner1ShareBp: "100",
        },
      ],
      opening_owner: [
        { ownerDocumentType: "dni", ownerDocumentNumber: dniOne, currency: "ARS", amount: "1000" },
      ],
      opening_cash: [
        {
          name: `Caja rollback ${U}`,
          kind: "efectivo",
          custody: "terceros",
          currency: "ARS",
          amount: "1000",
        },
      ],
    }),
  );
  const uploaded = await apiUploadImport(playwright, ownerA, file);
  expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
  const preview: ImportPreviewDto = ImportPreviewDtoSchema.parse(envelope(uploaded).data);
  expect(preview.job).toMatchObject({ status: "validated", rowsTotal: 5, rowsError: 0 });
  const jobId = preview.job.id;

  // Despues de la vista previa aparece una persona con el documento de la segunda fila (alguien la dio de alta a mano).
  await apiCreatePerson(api, ownerA, {
    kind: "natural",
    name: `Alta a mano ${U}`,
    roles: ["owner"],
    documentType: "dni",
    documentNumber: dniTwo,
  });
  const ledgerBefore = await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1`, [
    A.id,
  ]);
  const peopleBefore = await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [A.id]);
  const cashBefore = await db.count(`SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1`, [A.id]);

  const confirm = await api.post(`${IMPORTS_PATH}/${jobId}/confirm`, { token: ownerA, data: {} });
  expect(confirm.status, JSON.stringify(confirm.body)).toBeLessThan(300);
  const run = await worker.runOnce({ tenantIds: [A.id] });
  expect(run.tenantErrors, JSON.stringify(run)).toBe(0);

  // El trabajo fallo con un codigo fijo; el job del outbox termino (reintentar daria lo mismo).
  const failed = await apiImport(api, ownerA, jobId);
  expect(failed).toMatchObject({ status: "failed", failureCode: "STATE_CHANGED" });
  expect(
    (await importJobsInOutbox(db, A.id)).map((j) => j.status),
    "el job de la importacion principal y el de este",
  ).toEqual(["done", "done"]);
  // Rollback COMPLETO: ni la primera persona (que se habia creado antes de fallar la segunda), ni el inmueble, ni la caja, ni asientos.
  expect(
    await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1 AND "documentNumber" = $2`, [
      A.id,
      dniOne,
    ]),
  ).toBe(0);
  expect(await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1`, [A.id])).toBe(peopleBefore);
  expect(
    await db.count(`SELECT 1 FROM "Property" WHERE "tenantId" = $1 AND "address" = $2`, [
      A.id,
      `Rollback 1 ${U}`,
    ]),
  ).toBe(0);
  expect(await db.count(`SELECT 1 FROM "CashAccount" WHERE "tenantId" = $1`, [A.id])).toBe(
    cashBefore,
  );
  expect(await db.count(`SELECT 1 FROM "LedgerTransaction" WHERE "tenantId" = $1`, [A.id])).toBe(
    ledgerBefore,
  );
  // Las filas no figuran como aplicadas.
  expect(
    await db.count(`SELECT 1 FROM "ImportRow" WHERE "jobId" = $1 AND "status" = 'applied'`, [
      jobId,
    ]),
  ).toBe(0);
  // La auditoria dice que fallo y por que, sin datos personales.
  const audit = await db.rows<{ action: string; after: Record<string, unknown> }>(
    `SELECT "action", "after" FROM "AuditLog" WHERE "tenantId" = $1 AND "entityId" = $2 AND "action" = 'management.import.failed'`,
    [A.id, jobId],
  );
  expect(audit).toHaveLength(1);
  expect(audit[0]!.after).toMatchObject({ status: "failed", failureCode: "STATE_CHANGED" });
  expect(JSON.stringify(audit)).not.toContain(dniOne);

  // G14: el texto fijo del codigo y el boton para volver a empezar.
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${IMPORT_URL(smartpropUrl)}?importacion=${jobId}`);
  await expect(
    page.getByRole("heading", { level: 2, name: "No se pudo completar la importación" }),
  ).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "No se pudo completar" })).toContainText(
    "Los datos del sistema cambiaron después de la vista previa. No se cargó nada: volvé a subir el archivo",
  );
  await expect(page.getByRole("button", { name: "Subir la planilla de nuevo" })).toBeVisible();
  expect(await page.locator("main").innerText()).not.toContain(dniOne);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P10 · L20-17 · vencer a los 7 dias y retencion de las filas
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P10 · L20-12 y L20-17 · a los 8 dias el barrido vence la importacion sin confirmar, vacia los datos de las filas viejas y confirmar da 409 IMPORT_EXPIRED", async ({
  page,
  world,
  db,
  api,
  playwright,
  smartpropUrl,
  worker,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const dni = randomDni();
  const file = csvFile(
    `vencer-${U}.csv`,
    buildCsv({
      people: [
        {
          name: `Vencida ${U}`,
          kind: "fisica",
          roles: "propietario",
          documentType: "dni",
          documentNumber: dni,
        },
      ],
    }),
  );
  const uploaded = await apiUploadImport(playwright, ownerA, file);
  expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
  const job = ImportPreviewDtoSchema.parse(envelope(uploaded).data).job;
  expect(job.status).toBe("validated");
  const main = req(S.mainJob, "la importacion principal");

  // Antes de los 7 dias el barrido no la toca.
  worker.advance(6 * DAY_MS);
  const early = await worker.runManagementSweep({ tenantIds: [A.id] });
  expect(early.tenantErrors).toBe(0);
  expect(early.imports.expired).toBe(0);
  expect((await apiImport(api, ownerA, job.id)).status).toBe("validated");

  // A los 8 dias: vence (L20-17) y vacia los datos; el trabajo completado de hace 8 dias tambien pierde los datos de sus filas.
  worker.advance(2 * DAY_MS);
  const swept = await worker.runManagementSweep({ tenantIds: [A.id] });
  expect(swept.tenantErrors).toBe(0);
  expect(swept.imports.expired).toBe(1);
  expect(swept.imports.dataCleared).toBeGreaterThanOrEqual(22);
  expect(swept.imports.rowsDeleted).toBe(0);
  expect((await apiImport(api, ownerA, job.id)).status).toBe("expired");
  expect(
    await db.count(`SELECT 1 FROM "ImportRow" WHERE "jobId" = $1 AND "data" IS NOT NULL`, [job.id]),
  ).toBe(0);
  expect(
    await db.count(`SELECT 1 FROM "ImportRow" WHERE "jobId" = $1 AND "data" IS NOT NULL`, [
      main.id,
    ]),
    "a los 7 dias de terminada se vacia el dato de las filas de la importacion principal",
  ).toBe(0);
  // Las filas siguen ahi (se borran a los 30 dias) y el trabajo principal sigue completado.
  expect(await db.count(`SELECT 1 FROM "ImportRow" WHERE "jobId" = $1`, [main.id])).toBe(44);
  expect((await apiImport(api, ownerA, main.id)).status).toBe("completed");
  // Idempotente: otra pasada el mismo dia no cambia nada.
  const second = await worker.runManagementSweep({ tenantIds: [A.id] });
  expect(second.imports).toMatchObject({ expired: 0, dataCleared: 0, rowsDeleted: 0 });

  // Confirmar una vencida: 409 `IMPORT_EXPIRED`; la interfaz lo explica y no hay trabajo en el outbox.
  expectFail(
    await api.post(`${IMPORTS_PATH}/${job.id}/confirm`, { token: ownerA, data: {} }),
    409,
    "IMPORT_EXPIRED",
  );
  expect(
    await db.count(`SELECT 1 FROM "Person" WHERE "tenantId" = $1 AND "documentNumber" = $2`, [
      A.id,
      dni,
    ]),
  ).toBe(0);
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${IMPORT_URL(smartpropUrl)}?importacion=${job.id}`);
  await expect(
    page.getByRole("heading", { level: 2, name: "La importación venció" }),
  ).toBeVisible();
  await expect(
    page.getByText("Pasaron más de 7 días sin confirmarla y se descartó. No se cargó nada."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Subir la planilla de nuevo" })).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

/**
 * Un rechazo del archivo (413 o 422): el estado y el codigo del diseño. NO exige el contrato `ApiFailSchema` en las respuestas 422
 * `IMPORT_FILE_INVALID`: eso lo mira P11b con los cuerpos que se guardan aca.
 */
function expectInvalid(result: ApiResult, status: number, code: string): void {
  expect(result.status, JSON.stringify(result.body)).toBe(status);
  const body = envelope(result);
  expect(body.status, JSON.stringify(result.body)).toBe("fail");
  expect(body.code, JSON.stringify(result.body)).toBe(code);
  expect(typeof body.message).toBe("string");
  if (code === "IMPORT_FILE_INVALID") S.invalidBodies.push(result.body);
}

// ---------------------------------------------------------------------------------------------------------------
// P11 · L20-01 a L20-03 · el archivo, por la API (la inmobiliaria C: cada planilla cuenta para su tope de 10 por hora)
// ---------------------------------------------------------------------------------------------------------------

/** Una persona valida, para armar libros y planillas chicas. */
const onePerson = (name: string): Record<string, string> => ({
  name,
  kind: "fisica",
  roles: "propietario",
  documentType: "dni",
  documentNumber: randomDni(),
});

test("E2E-14g · P11 · L20-01, L20-02 y L20-03 · la API rechaza con el codigo del diseño un archivo demasiado grande, sin la forma de la plantilla o con formulas y macros, y no crea ninguna importacion", async ({
  world,
  db,
  api,
  playwright,
}) => {
  const { C } = world.tenants;
  const ownerC = await loginAs(api, world, C.owner);
  const jobsBefore = await importCount(db, C.id);
  let uploads = 0;
  const upload = async (file: UploadFile): Promise<ApiResult> => {
    uploads += 1;
    return apiUploadImport(playwright, ownerC, file);
  };

  // La plantilla tal cual se baja (CSV y Excel) es una planilla que la API lee: siete hojas con una fila de ejemplo cada una.
  for (const format of ["csv", "xlsx"] as const) {
    const template = await playwright.request.newContext({ baseURL: URLS.api });
    try {
      const response = await template.get(`${IMPORTS_PATH}/template?format=${format}`, {
        headers: { authorization: `Bearer ${ownerC}` },
      });
      expect(response.status()).toBe(200);
      expect(response.headers()["content-disposition"]).toContain("attachment");
      const bytes = Buffer.from(await response.body());
      const result = await upload(
        format === "csv" ? csvFile("plantilla.csv", bytes) : xlsxFile("plantilla.xlsx", bytes),
      );
      expect(result.status, `${format}: ${JSON.stringify(result.body)}`).toBe(201);
      const preview = ImportPreviewDtoSchema.parse(envelope(result).data);
      expect(preview.job.fileFormat).toBe(format);
      expect(preview.job.rowsTotal, format).toBe(7);
      for (const sheet of Object.values(preview.job.summary.sheets)) expect(sheet.total).toBe(1);
      // Se descarta (L20-17): los datos de las filas no quedan.
      const cancelled = await api.post(`${IMPORTS_PATH}/${preview.job.id}/cancel`, {
        token: ownerC,
        data: {},
      });
      expect(cancelled.status).toBe(200);
    } finally {
      await template.dispose();
    }
  }

  // L20-01 · mas de 5 MB: 413 `IMPORT_FILE_TOO_LARGE`.
  const tooBig = await upload(csvFile("grande.csv", Buffer.alloc(5 * 1024 * 1024 + 1, 0x61)));
  expectFail(tooBig, 413, "IMPORT_FILE_TOO_LARGE");
  // L20-01 · mas de 5.000 filas (el archivo pesa unos 100 KB): tambien 413.
  const manyRows = Array.from({ length: 5_001 }, (_, i) => onePerson(`P${String(i)}`));
  expectFail(
    await upload(csvFile("filas.csv", buildCsv({ people: manyRows }))),
    413,
    "IMPORT_FILE_TOO_LARGE",
  );

  // L20-02 · un PDF (ni xlsx ni texto), columnas obligatorias que faltan y una hoja desconocida: 422 `IMPORT_FILE_INVALID`.
  const pdf = Buffer.concat([
    Buffer.from("%PDF-1.4\n"),
    Buffer.from([0, 0, 0, 1, 2]),
    Buffer.from("fin"),
  ]);
  expectInvalid(
    await upload({ name: "planilla.pdf", mimeType: "application/pdf", buffer: pdf }),
    422,
    "IMPORT_FILE_INVALID",
  );
  expectInvalid(
    await upload(
      csvFile("faltan.csv", rawCsv("#hoja,personas\r\nnombre,email\r\nAna,ana@example.com\r\n")),
    ),
    422,
    "IMPORT_FILE_INVALID",
  );
  expectInvalid(
    await upload(csvFile("rara.csv", rawCsv("#hoja,hoja_rara\r\na,b\r\n1,2\r\n"))),
    422,
    "IMPORT_FILE_INVALID",
  );

  // L20-03 · un `.xlsx` con una FORMULA en una celda, uno con macros y uno con vinculos a otro libro: 422, y nunca se evalua nada.
  const personaRows = sheetCells("people", [onePerson("Con formula")]);
  const withFormula = buildXlsx([
    {
      name: "personas",
      rows: personaRows.map((row, index) =>
        index === 0 ? row : row.map((cell, c) => (c === 0 ? { formula: "1+1", value: "2" } : cell)),
      ),
    },
  ]);
  expectInvalid(await upload(xlsxFile("formula.xlsx", withFormula)), 422, "IMPORT_FILE_INVALID");
  const withMacros = buildXlsx([{ name: "personas", rows: personaRows }], {
    parts: { "xl/vbaProject.bin": Buffer.from("macro") },
    contentTypesExtra: `<Override PartName="/xl/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/>`,
  });
  expectInvalid(await upload(xlsxFile("macros.xlsx", withMacros)), 422, "IMPORT_FILE_INVALID");
  const withLinks = buildXlsx([{ name: "personas", rows: personaRows }], {
    parts: {
      "xl/externalLinks/externalLink1.xml": `<?xml version="1.0"?><externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>`,
    },
    workbookExtra: `<externalReferences><externalReference r:id="rId9"/></externalReferences>`,
  });
  expectInvalid(await upload(xlsxFile("vinculos.xlsx", withLinks)), 422, "IMPORT_FILE_INVALID");
  expect(uploads).toBe(10);

  // Solo quedan las dos plantillas (canceladas): ninguna planilla rechazada dejo una importacion ni filas.
  expect(await importCount(db, C.id)).toBe(jobsBefore + 2);
  expect(await importsByStatus(db, C.id)).toMatchObject({ cancelled: 2 });
  expect(
    await db.count(
      `SELECT 1 FROM "ImportRow" r JOIN "ImportJob" j ON j."id" = r."jobId" WHERE j."tenantId" = $1 AND r."data" IS NOT NULL`,
      [C.id],
    ),
  ).toBe(0);

  // El tope de 10 por hora y tenant: la 11.ª planilla (ni se mira) es 429 `RATE_LIMITED`.
  const eleventh = await upload(csvFile("once.csv", buildCsv({ people: [onePerson("Once")] })));
  expectFail(eleventh, 429, "RATE_LIMITED");
  expect(await importCount(db, C.id)).toBe(jobsBefore + 2);
});

// ---------------------------------------------------------------------------------------------------------------
// P11b · defecto el contrato de error de `IMPORT_FILE_INVALID`
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P11b · toda respuesta 422 IMPORT_FILE_INVALID cumple el contrato de error `ApiFailSchema` (cada error con su `field`)", () => {
  expect(S.invalidBodies.length, "P11 junto las respuestas 422").toBeGreaterThanOrEqual(5);
  for (const body of S.invalidBodies) {
    expect(ApiFailSchema.safeParse(body).success, JSON.stringify(body)).toBe(true);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// P12 · L20-16 y L20-19 · permisos y otra inmobiliaria
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P12 · L20-16 y L20-19 · el agente recibe 403 y G14 se lo explica; otra inmobiliaria recibe 404 y la que no tiene la gestion 403 FEATURE_NOT_AVAILABLE", async ({
  page,
  world,
  db,
  api,
  playwright,
  smartpropUrl,
}) => {
  const { A, B, C } = world.tenants;
  const main = req(S.mainJob, "la importacion principal");
  const agentA = await loginAs(api, world, req(A.agent, "el agente de A"));
  const ownerC = await loginAs(api, world, C.owner);
  const ownerB = await loginAs(api, world, B.owner);
  const importsBefore = await importCount(db, A.id);
  const outboxBefore = await importJobsInOutbox(db, A.id);

  // L20-19 · el agente no importa: ninguna ruta de importaciones lo admite (403 `FORBIDDEN`).
  expectFail(
    await api.get(`${IMPORTS_PATH}/template?format=csv`, { token: agentA }),
    403,
    "FORBIDDEN",
  );
  expectFail(
    await apiUploadImport(
      playwright,
      agentA,
      csvFile("agente.csv", buildCsv({ people: [onePerson("Agente")] })),
    ),
    403,
    "FORBIDDEN",
  );
  expectFail(await api.get(`${IMPORTS_PATH}/${main.id}`, { token: agentA }), 403, "FORBIDDEN");
  expectFail(await api.get(`${IMPORTS_PATH}/${main.id}/rows`, { token: agentA }), 403, "FORBIDDEN");
  expectFail(
    await api.post(`${IMPORTS_PATH}/${main.id}/confirm`, { token: agentA, data: {} }),
    403,
    "FORBIDDEN",
  );
  expectFail(
    await api.post(`${IMPORTS_PATH}/${main.id}/cancel`, { token: agentA, data: {} }),
    403,
    "FORBIDDEN",
  );
  expect(await importCount(db, A.id)).toBe(importsBefore);

  // Y la pantalla se lo explica en vez de mostrar el asistente.
  await signIn(page, smartpropUrl, world, req(A.agent, "el agente de A"));
  await page.goto(IMPORT_URL(smartpropUrl));
  await expect(
    page.getByRole("heading", { level: 1, name: "No tenés permiso para ver esta pantalla" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Importar desde una planilla" })).toHaveCount(0);

  // L20-16 · la importacion de A, vista desde C: 404 en todas las rutas (nunca 403) y sin tocar nada.
  expectFail(await api.get(`${IMPORTS_PATH}/${main.id}`, { token: ownerC }), 404);
  expectFail(await api.get(`${IMPORTS_PATH}/${main.id}/rows`, { token: ownerC }), 404);
  expectFail(
    await api.post(`${IMPORTS_PATH}/${main.id}/confirm`, { token: ownerC, data: {} }),
    404,
  );
  expectFail(await api.post(`${IMPORTS_PATH}/${main.id}/cancel`, { token: ownerC, data: {} }), 404);
  expectFail(
    await api.get(`${IMPORTS_PATH}/00000000-0000-4000-8000-000000000000`, { token: ownerC }),
    404,
  );
  expect((await apiImport(api, await loginAs(api, world, A.owner), main.id)).status).toBe(
    "completed",
  );
  expect(await importJobsInOutbox(db, A.id)).toEqual(outboxBefore);
  // Por la interfaz: el dueño de C abre la importacion de A y ve el aviso de «no encontrada».
  await signIn(page, smartpropUrl, world, C.owner);
  await page.goto(`${IMPORT_URL(smartpropUrl)}?importacion=${main.id}`);
  await expect(
    page.getByText(
      "No encontramos esa importación. Puede que ya no exista o que sea de otra inmobiliaria.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Importación terminada" })).toHaveCount(
    0,
  );

  // B no tiene la gestion: 403 `FEATURE_NOT_AVAILABLE` (la API decide) y la pantalla lo dice.
  expectFail(
    await api.get(`${IMPORTS_PATH}/template?format=csv`, { token: ownerB }),
    403,
    "FEATURE_NOT_AVAILABLE",
  );
  expectFail(
    await api.get(`${IMPORTS_PATH}/${main.id}`, { token: ownerB }),
    403,
    "FEATURE_NOT_AVAILABLE",
  );
  await signIn(page, smartpropUrl, world, B.owner);
  await page.goto(IMPORT_URL(smartpropUrl));
  await expect(
    page.getByRole("heading", { level: 1, name: "La gestión inmobiliaria no está habilitada" }),
  ).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
  expect(await importCount(db, B.id)).toBe(S.bImports);
});

// ---------------------------------------------------------------------------------------------------------------
// P13 · defecto el contrato de `POST /imports/:id/confirm`
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P13 · `POST /imports/:id/confirm` responde 202 (arquitectura, «Alertas, reportes, importacion y ajustes»), no 200", async ({
  world,
  db,
  api,
  playwright,
  worker,
}) => {
  const { A } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const file = csvFile(
    `contrato-${U}.csv`,
    buildCsv({ people: [onePerson(`Contrato de la API ${U}`)] }),
  );
  const uploaded = await apiUploadImport(playwright, ownerA, file);
  expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
  const jobId = ImportPreviewDtoSchema.parse(envelope(uploaded).data).job.id;
  const confirm = await api.post(`${IMPORTS_PATH}/${jobId}/confirm`, { token: ownerA, data: {} });
  // El diseño: `POST /imports/:id/confirm` · `ImportConfirmSchema` → **202** `ImportJobDto` (la aplicacion es asincrona, la hace el worker).
  expect(confirm.status, "la confirmacion encola el trabajo y responde 202 Accepted").toBe(202);
  expect(ImportJobDtoSchema.parse(envelope(confirm).data).status).toBe("confirmed");
  // Se deja la cola como estaba: el worker aplica la importacion de una persona.
  await worker.runOnce({ tenantIds: [A.id] });
  expect((await apiImport(api, ownerA, jobId)).status).toBe("completed");
  expect(await importCount(db, A.id)).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------------------------------------------
// L21 · alertas de propietarios sin liquidar y de cobertura de terceros (O-66, O-74, O-75)
// ---------------------------------------------------------------------------------------------------------------

/** El dia (de Cordoba) en que corren las alertas de esta prueba: 40 dias despues de la importacion. */
const ALERT_DAY = addDays(TODAY, 40);
const ALERT_DAY_LABEL = localDayLabel(ALERT_DAY);
/** Una hora UTC de un dia: 06:00 en Cordoba son las 09:00Z; 07:10 son las 10:10Z. */
const utcAt = (day: string, time: string): Date => new Date(`${day}T${time}:00Z`);

interface DbAlert {
  id: string;
  type: string;
  severity: string;
  status: string;
  personId: string | null;
  contractId: string | null;
  installmentId: string | null;
  dedupeKey: string;
  data: Record<string, unknown>;
}

function dbAlerts(db: TestDb, tenantId: string): Promise<DbAlert[]> {
  return db.rows<DbAlert>(
    `SELECT "id", "type", "severity", "status", "personId", "contractId", "installmentId", "dedupeKey", "data"
       FROM "Alert" WHERE "tenantId" = $1 ORDER BY "createdAt", "id"`,
    [tenantId],
  );
}

/** Conteo de las alertas abiertas por gravedad y por tipo (lo que la bandeja y el resumen deben mostrar). */
function openCounts(alerts: readonly DbAlert[]): {
  total: number;
  bySeverity: Record<string, number>;
  byType: Record<string, number>;
} {
  const open = alerts.filter((a) => a.status === "open");
  const tally = (key: "severity" | "type"): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const alert of open) out[alert[key]] = (out[alert[key]] ?? 0) + 1;
    return out;
  };
  return { total: open.length, bySeverity: tally("severity"), byType: tally("type") };
}

async function apiAlertSummary(api: Api, token: string): Promise<AlertSummaryDto> {
  const result = await api.get(`${ALERTS_BASE}/summary`, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return AlertSummaryDtoSchema.parse(envelope(result).data);
}

async function apiCoverage(
  api: Api,
  token: string,
): Promise<Record<"ARS" | "USD", { surplus: number; deficit: number; covered: boolean }>> {
  const result = await api.get(COVERAGE_PATH, { token });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const dto = CoverageDtoSchema.parse(envelope(result).data);
  const pick = (currency: "ARS" | "USD") => {
    const found = dto.currencies.find((c) => c.currency === currency);
    return found
      ? { surplus: found.surplus, deficit: found.deficit, covered: found.covered }
      : { surplus: 0, deficit: 0, covered: true };
  };
  return { ARS: pick("ARS"), USD: pick("USD") };
}

const ownerAlerts = (alerts: readonly DbAlert[], personId: string): DbAlert[] =>
  alerts.filter((a) => a.type === "owner_unsettled" && a.personId === personId);

async function personIdOf(db: TestDb, tenantId: string, name: string): Promise<string> {
  return (
    await db.one<{ id: string }>(
      `SELECT "id" FROM "Person" WHERE "tenantId" = $1 AND "name" = $2`,
      [tenantId, name],
    )
  ).id;
}

// ---------------------------------------------------------------------------------------------------------------
// P14 · L21-09 y O-75 · la apertura de la planilla abre `coverage_deficit`
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P14 · L21-09 y O-75 · la apertura de saldos deja la cobertura de USD en deficit y abre `coverage_deficit` critica en el acto (ARS queda cubierta)", async ({
  world,
  db,
  api,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const before = req(S.coverageBefore, "la cobertura de antes de importar");
  const after = await apiCoverage(api, ownerA);

  // Lo que importo la planilla: ARS +199.999,50 de sobrante (1.050.000 - 850.000,50) y USD -100.400,50 (400 - 100.000 - 800,50).
  expect(after.ARS.surplus - before.ARS.surplus).toBe(19_999_950);
  expect(after.USD.surplus - before.USD.surplus).toBe(-10_040_050);
  expect(after.USD.covered).toBe(false);
  expect(after.USD.deficit).toBe(-after.USD.surplus);

  // La alerta de la moneda sin cobertura se abrio al aplicar la importacion (sin esperar al cron diario): critica, solo el faltante y la moneda.
  const alerts = await dbAlerts(db, A.id);
  const deficit = alerts.filter(
    (a) => a.type === "coverage_deficit" && a.dedupeKey === "coverage_deficit:USD",
  );
  expect(deficit).toHaveLength(1);
  expect(deficit[0]).toMatchObject({
    status: "open",
    severity: "critical",
    personId: null,
    contractId: null,
  });
  expect(deficit[0]!.data).toEqual({ deficitAmount: after.USD.deficit, currency: "USD" });
  // En pesos no hay faltante por la apertura: ninguna alerta de ARS nueva por esta importacion (las que ya estaban abiertas antes de
  // importar son de otros E2E-14 y las cierra el cron diario, no esta prueba).
  if (after.ARS.covered) {
    const known = new Set(
      req(S.coverageAlertsBefore, "las alertas de cobertura de antes de importar"),
    );
    expect(
      alerts.filter(
        (a) => a.dedupeKey === "coverage_deficit:ARS" && a.status === "open" && !known.has(a.id),
      ),
    ).toHaveLength(0);
  }
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P15 · L21-01, L21-07, L21-10, L21-14 y L21-15 · el cron a 40 dias de la importacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P15 · L21-01, L21-07, L21-10, L21-14 y L21-15 · a los 40 dias, antes de las 07:00 de Cordoba corre solo C (Tokyo); a las 07:10 corre A y abre `owner_unsettled` por propietario y moneda, una sola vez por dia", async ({
  world,
  db,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  const ids = req(S.ids, "los documentos");
  void ids;
  // C pasa a Tokyo (UTC+9) para probar dos zonas: A sigue en Cordoba (UTC-3).
  S.cTimezone = (
    await db.one<{ timezone: string }>(`SELECT "timezone" FROM "Tenant" WHERE "id" = $1`, [C.id])
  ).timezone;
  await db.execAsSuperadmin(`UPDATE "Tenant" SET "timezone" = $2 WHERE "id" = $1`, [
    C.id,
    TZ_TOKYO,
  ]);
  const anaId = await personIdOf(db, A.id, NAME.ana);
  const brunoId = await personIdOf(db, A.id, NAME.bruno);

  // 06:00 en Cordoba = 09:00Z = 18:00 en Tokyo: a A todavia no le toca (L21-01); a C si (L21-14).
  worker.clock.advanceTo(utcAt(ALERT_DAY, "09:00"));
  expect(localDayIn(TZ_CORDOBA, worker.clock.now())).toBe(ALERT_DAY);
  expect(localHourIn(TZ_CORDOBA, worker.clock.now())).toBe(6);
  expect(localHourIn(TZ_TOKYO, worker.clock.now())).toBe(18);
  const early = await worker.runManagementAlerts({ tenantIds: [A.id, C.id] });
  expect(early).toMatchObject({ tenants: 2, skippedNotDue: 1, processed: 1, tenantErrors: 0 });
  const lastRun = async (tenantId: string): Promise<string | null> =>
    (
      await db.one<{ day: string | null }>(
        `SELECT "alertsLastRunOn"::text AS day FROM "ManagementSettings" WHERE "tenantId" = $1`,
        [tenantId],
      )
    ).day;
  expect(await lastRun(C.id), "el dia de C es el de Tokyo").toBe(ALERT_DAY);
  expect(await lastRun(A.id), "A no corrio").toBeNull();
  expect(ownerAlerts(await dbAlerts(db, A.id), anaId)).toHaveLength(0);

  // 07:10 en Cordoba: corre A. Los tres saldos de propietarios llevan 40 dias sin liquidar (umbral de 30): una alerta `warning` por propietario y moneda.
  worker.clock.advanceTo(utcAt(ALERT_DAY, "10:10"));
  expect(localHourIn(TZ_CORDOBA, worker.clock.now())).toBe(7);
  const first = await worker.runManagementAlerts({ tenantIds: [A.id, C.id] });
  expect(first).toMatchObject({
    tenants: 2,
    processed: 1,
    skippedNotDue: 1,
    digestsEnqueued: 1,
    tenantErrors: 0,
    invalidAlerts: 0,
  });
  const alerts = await dbAlerts(db, A.id);
  const unsettled = (personId: string, currency: string): DbAlert[] =>
    ownerAlerts(alerts, personId).filter((a) => a.data.currency === currency);
  const expectedUnsettled: Array<[string, string, string, number]> = [
    [NAME.ana, anaId, "ARS", 25_000_000],
    [NAME.bruno, brunoId, "ARS", 10_000_050],
    [NAME.ana, anaId, "USD", 10_000_000],
  ];
  for (const [name, personId, currency, amount] of expectedUnsettled) {
    const found = unsettled(personId, currency);
    expect(found, `${name} ${currency}: una alerta`).toHaveLength(1);
    expect(found[0], `${name} ${currency}`).toMatchObject({
      status: "open",
      severity: "warning",
      contractId: null,
      installmentId: null,
      dedupeKey: `owner_unsettled:${personId}:${currency}`,
    });
    // L21-15: `data` lleva SOLO dias, monto y moneda; el propietario viaja como id, nunca como nombre.
    expect(found[0]!.data, `${name} ${currency}`).toEqual({ daysUnsettled: 40, amount, currency });
  }
  // El resto de la planilla tambien genera lo suyo: cada cuota adeudada vencida hace mas de 30 dias es `overdue` critica.
  const overdue = alerts.filter((a) => a.type === "overdue" && a.installmentId !== null);
  const importedDue: Array<[string, number, string]> = [
    [dayOf(PM2, 10), 50_000_000, "ARS"],
    [dayOf(PM1, 10), 50_000_000, "ARS"],
    [dayOf(PM1, 5), 80_050, "USD"],
  ];
  for (const [due, amount, currency] of importedDue) {
    const days = daysBetween(due, ALERT_DAY);
    const match = overdue.filter(
      (a) =>
        a.data.currency === currency && a.data.amount === amount && a.data.daysOverdue === days,
    );
    expect(match.length, `cuota ${due}`).toBeGreaterThanOrEqual(1);
    expect(match[0]).toMatchObject({ status: "open", severity: "critical" });
  }
  // L21-15, en TODA la bandeja de A: ningun `data` lleva texto libre (solo numeros, fechas y codigos).
  for (const alert of alerts) {
    for (const [key, value] of Object.entries(alert.data)) {
      const ok =
        typeof value === "number" ||
        (typeof value === "string" && /^(\d{4}-\d{2}(-\d{2})?|[A-Za-z_]{2,40})$/.test(value));
      expect(ok, `${alert.type}.${key} = ${JSON.stringify(value)}`).toBe(true);
    }
  }

  // L21-10: otra pasada el mismo dia local no hace nada ni duplica.
  const total = alerts.length;
  const second = await worker.runManagementAlerts({ tenantIds: [A.id, C.id] });
  expect(second).toMatchObject({ processed: 0, skippedNotDue: 2, digestsEnqueued: 0 });
  expect((await dbAlerts(db, A.id)).length).toBe(total);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P16 · L21-12 · el resumen por email
// ---------------------------------------------------------------------------------------------------------------

/** Los emails del resumen diario de un dia local que llegaron a una direccion. */
async function digestsOf(
  address: string,
  dayLabel: string,
): Promise<Array<{ text: string; html: string }>> {
  return (await fullMailsTo(address))
    .filter((mail) => mail.Subject === "Resumen diario de alertas de gestión")
    .filter((mail) => mail.Text.includes(` al ${dayLabel}.`))
    .map((mail) => ({ text: mail.Text, html: mail.HTML }));
}

test("E2E-14g · P16 · L21-12 · el resumen diario llega al dueño y al administrador de A con los conteos por gravedad y por tipo (los de la base), sin nombres ni montos", async ({
  world,
  db,
  worker,
}) => {
  const { A, B } = world.tenants;
  const ids = req(S.ids, "los documentos");

  // El outbox: un solo trabajo de email del dia, con la plantilla y nada mas (ni destinatarios ni nombres: solo ids).
  const jobs = await db.rows<{
    payload: Record<string, unknown>;
    idempotencyKey: string;
    status: string;
  }>(
    `SELECT "payload", "idempotencyKey", "status" FROM "OutboxJob"
      WHERE "tenantId" = $1 AND "type" = 'email' AND "payload"->>'template' = 'alerts_digest' AND "idempotencyKey" LIKE $2`,
    [A.id, `%${ALERT_DAY}`],
  );
  expect(jobs, "una clave por tenant y dia local").toHaveLength(1);
  expect(jobs[0]!.status).toBe("pending");
  expect(JSON.stringify(jobs[0]!.payload)).not.toMatch(/@|Ana|Bruno|Carla|Diego|\$/);
  expect(JSON.stringify(jobs[0]!.payload)).not.toContain(U);

  const run = await worker.runOnce({ tenantIds: [A.id] });
  expect(run.tenantErrors, JSON.stringify(run)).toBe(0);
  const counts = openCounts(await dbAlerts(db, A.id));
  const forbidden = [
    U,
    "Ana",
    "Bruno",
    "Carla",
    "Diego",
    "Importada",
    ids.anaDni,
    ids.carlaDni,
    "$",
  ];

  for (const recipient of [A.owner, req(A.admin, "el administrador de A")]) {
    let mail: { text: string; html: string } | undefined;
    await expect
      .poll(
        async () =>
          (mail = (await digestsOf(recipient.email, ALERT_DAY_LABEL)).at(-1)) !== undefined,
        {
          message: `el resumen llega a ${recipient.role}`,
        },
      )
      .toBe(true);
    const { text, html } = req(mail, "el resumen");
    expect(text).toContain(
      `Tenés ${String(counts.total)} alertas abiertas de gestión al ${ALERT_DAY_LABEL}.`,
    );
    // Conteos por gravedad y por tipo: los de la base para el mismo universo.
    const severityLines: Array<[string, string]> = [
      ["critical", "Alertas críticas"],
      ["warning", "Alertas de advertencia"],
      ["info", "Alertas informativas"],
    ];
    for (const [severity, label] of severityLines) {
      const n = counts.bySeverity[severity] ?? 0;
      if (n > 0) expect(text).toContain(`${label}: ${String(n)}`);
      else expect(text).not.toContain(`${label}:`);
    }
    const typeLines: Array<[string, string]> = [
      ["overdue", "Cuotas vencidas"],
      ["owner_unsettled", "Propietarios sin liquidar"],
      ["coverage_deficit", "Fondos de terceros insuficientes"],
      ["installment_draft", "Cuotas en borrador"],
    ];
    for (const [type, label] of typeLines) {
      const n = counts.byType[type] ?? 0;
      if (n > 0) expect(text).toContain(`${label}: ${String(n)}`);
    }
    expect(counts.byType.owner_unsettled).toBeGreaterThanOrEqual(3);
    expect(counts.byType.coverage_deficit).toBeGreaterThanOrEqual(1);
    expect(text).toContain("este resumen no incluye nombres ni montos");
    expect(text).toContain("/panel/gestion/alertas");
    for (const value of forbidden) {
      expect(text, `el resumen no lleva «${value}»`).not.toContain(value);
      expect(html, `el resumen (HTML) no lleva «${value}»`).not.toContain(value);
    }
  }
  // El agente de A no recibe el resumen (solo owner y admin); B tampoco.
  expect(await digestsOf(req(A.agent, "el agente de A").email, ALERT_DAY_LABEL)).toHaveLength(0);
  expect(await digestsOf(B.owner.email, ALERT_DAY_LABEL)).toHaveLength(0);
  expect(
    (
      await db.rows<{ status: string }>(
        `SELECT "status" FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'template' = 'alerts_digest' AND "idempotencyKey" LIKE $2`,
        [A.id, `%${ALERT_DAY}`],
      )
    )[0]!.status,
  ).toBe("done");
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P17 · G12 · la bandeja con los contadores por tipo
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P17 · L21-07 y L21-09 por G12 · el resumen y los contadores por tipo de la bandeja coinciden con la API y la base; las alertas de propietarios y de cobertura dicen lo que pasa", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const alerts = await dbAlerts(db, A.id);
  const counts = openCounts(alerts);
  const summary = await apiAlertSummary(api, ownerA);
  // La API y la base cuentan lo mismo (el universo de A, con lo que dejaron otras pruebas).
  expect(summary.total).toBe(counts.total);
  for (const [type, n] of Object.entries(summary.byType))
    expect(n, type).toBe(counts.byType[type] ?? 0);
  for (const [severity, n] of Object.entries(summary.bySeverity)) {
    expect(n, severity).toBe(counts.bySeverity[severity] ?? 0);
  }
  const coverage = await apiCoverage(api, ownerA);

  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/alertas`);
  await expect(page.getByRole("heading", { level: 1, name: "Alertas" })).toBeVisible();
  const box = page.getByRole("region", { name: "Resumen de alertas abiertas" });
  await expect(
    box.getByText(`${String(counts.total)} alertas abiertas`, { exact: true }),
  ).toBeVisible();
  const severityChips: Array<[string, string]> = [
    ["critical", "crítica"],
    ["warning", "atención"],
    ["info", "informativa"],
  ];
  for (const [severity, label] of severityChips) {
    const n = counts.bySeverity[severity] ?? 0;
    const chip = box.getByRole("link", { name: `${String(n)} ${label}`, exact: true });
    await expect(chip, `contador de gravedad ${severity}`).toHaveCount(n > 0 ? 1 : 0);
  }
  const typeLabels: Record<string, string> = {
    overdue: "Cuotas vencidas",
    adjustment_pending_index: "Ajustes a la espera de un índice",
    adjustment_proposed: "Ajustes por confirmar",
    contract_ending: "Contratos por vencer",
    owner_unsettled: "Propietarios sin liquidar",
    installment_draft: "Cuotas en borrador",
    coverage_deficit: "Fondos de terceros insuficientes",
  };
  for (const [type, label] of Object.entries(typeLabels)) {
    const n = counts.byType[type] ?? 0;
    const chip = box.getByRole("link", { name: `${label}: ${String(n)}`, exact: true });
    await expect(chip, `contador de tipo ${type}`).toHaveCount(n > 0 ? 1 : 0);
  }

  // «Propietarios sin liquidar»: un toque filtra la bandeja; estan los tres saldos importados, con el nombre resuelto al leer.
  const unsettledCount = counts.byType.owner_unsettled ?? 0;
  await box
    .getByRole("link", {
      name: `Propietarios sin liquidar: ${String(unsettledCount)}`,
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(/tipo=owner_unsettled/);
  const cards = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { level: 3, name: "Propietarios sin liquidar" }) });
  await expect(cards).toHaveCount(unsettledCount);
  for (const [name, amount, currency] of [
    [NAME.ana, 25_000_000, "ARS"],
    [NAME.bruno, 10_000_050, "ARS"],
    [NAME.ana, 10_000_000, "USD"],
  ] as const) {
    const card = cards.filter({
      hasText: `${name}: saldo a favor de ${fmt(amount, currency)} sin liquidar hace 40 días`,
    });
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Atención");
    await expect(card.getByRole("link", { name: "Ver la persona" })).toBeVisible();
    await expect(card.getByRole("link", { name: "Ver las liquidaciones" })).toBeVisible();
  }

  // «Fondos de terceros insuficientes»: la moneda sin cobertura, con el faltante de la API, y el enlace a la cobertura.
  await page.goto(`${smartpropUrl}/panel/gestion/alertas?tipo=coverage_deficit`);
  const deficitCards = page.getByRole("listitem").filter({
    has: page.getByRole("heading", { level: 3, name: "Fondos de terceros insuficientes" }),
  });
  const usdCard = deficitCards.filter({
    hasText: `Faltan ${fmt(coverage.USD.deficit, "USD")} para cubrir lo que se le debe a terceros`,
  });
  await expect(usdCard).toHaveCount(1);
  await expect(usdCard).toContainText("Crítica");
  await expect(usdCard.getByRole("link", { name: "Ver la cobertura" })).toBeVisible();

  // NF-08 · la bandeja a 375 px, sin desborde y sin violaciones graves de axe (con los contadores y las alertas nuevas).
  await settle(page);
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${smartpropUrl}/panel/gestion/alertas?tipo=owner_unsettled`);
  await expect(page.getByRole("heading", { level: 1, name: "Alertas" })).toBeVisible();
  expect(await hasHorizontalOverflow(page)).toBe(false);
  await settle(page);
  expect(await seriousViolations(page)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P18 · L21-16 · las alertas de un tenant no se ven en otro
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P18 · L21-16 · las alertas de A no aparecen para C (404 al descartar, ni en la API ni en G12) y B, sin la gestion, recibe 403", async ({
  page,
  world,
  db,
  api,
  smartpropUrl,
  worker,
}) => {
  const { A, B, C } = world.tenants;
  const ownerC = await loginAs(api, world, C.owner);
  const ownerB = await loginAs(api, world, B.owner);
  const alertsA = await dbAlerts(db, A.id);
  const anaOpen = alertsA.find((a) => a.type === "owner_unsettled" && a.status === "open");
  const mine = req(anaOpen, "una alerta de A");

  // La API de C: ninguna alerta de A, y descartarla es 404 (nunca 403).
  const listC = await api.get(`${ALERTS_BASE}?status=open&type=owner_unsettled`, { token: ownerC });
  expect(listC.status, JSON.stringify(listC.body)).toBe(200);
  const itemsC = (envelope(listC).data as { items: Array<{ id: string }> }).items;
  expect(itemsC.some((item) => item.id === mine.id)).toBe(false);
  expectFail(await api.post(`${ALERTS_BASE}/${mine.id}/dismiss`, { token: ownerC, data: {} }), 404);
  expect((await dbAlerts(db, A.id)).find((a) => a.id === mine.id)?.status).toBe("open");
  const alertsC = await dbAlerts(db, C.id);
  expect(alertsC.some((a) => a.personId !== null && a.personId === mine.personId)).toBe(false);
  // C tiene alertas propias de otros E2E-14 (saldos a favor de sus propietarios): ninguna es una de A, ni por id ni por persona de A.
  const idsA = new Set(alertsA.map((a) => a.id));
  const peopleA = new Set(alertsA.flatMap((a) => (a.personId === null ? [] : [a.personId])));
  expect(alertsC.some((a) => idsA.has(a.id))).toBe(false);
  expect(alertsC.some((a) => a.personId !== null && peopleA.has(a.personId))).toBe(false);
  // El resumen de C cuenta lo suyo, no lo de A.
  const summaryC = await apiAlertSummary(api, ownerC);
  const countsC = openCounts(alertsC);
  expect(summaryC.total).toBe(countsC.total);
  expect(summaryC.byType.owner_unsettled).toBe(countsC.byType.owner_unsettled ?? 0);

  // La pantalla de C no tiene los nombres de A.
  await signIn(page, smartpropUrl, world, C.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/alertas?tipo=owner_unsettled`);
  await expect(page.getByRole("heading", { level: 1, name: "Alertas" })).toBeVisible();
  await expect(page.getByText(NAME.ana)).toHaveCount(0);
  // Ni el nombre de ninguna persona de A (C tiene sus propios saldos a favor: el texto «saldo a favor de» puede estar, con SUS nombres).
  const namesA = await db.rows<{ name: string }>(
    `SELECT "name" FROM "Person" WHERE "tenantId" = $1 AND "id" = ANY($2::uuid[])`,
    [A.id, [...peopleA]],
  );
  for (const { name } of namesA) await expect(page.getByText(name)).toHaveCount(0);

  // B no tiene la gestion: 403 `FEATURE_NOT_AVAILABLE`, sin filas ni alertas.
  expectFail(
    await api.get(`${ALERTS_BASE}/summary`, { token: ownerB }),
    403,
    "FEATURE_NOT_AVAILABLE",
  );
  expectFail(
    await api.post(`${ALERTS_BASE}/${mine.id}/dismiss`, { token: ownerB, data: {} }),
    403,
    "FEATURE_NOT_AVAILABLE",
  );
  expect(await db.count(`SELECT 1 FROM "Alert" WHERE "tenantId" = $1`, [B.id])).toBe(0);
  // Se deja la cola de C como estaba (su resumen diario del dia de la prueba).
  await worker.runOnce({ tenantIds: [C.id] });
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P19 · L21-13 · sin resumen por email, las alertas siguen
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P19 · L21-13 y L21-10 · con `alertDigestEnabled = false` el dia siguiente corre el cron, actualiza las alertas (41 dias) en su lugar y no manda ningun email", async ({
  world,
  db,
  api,
  worker,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const nextDay = addDays(ALERT_DAY, 1);
  const label = localDayLabel(nextDay);
  const anaId = await personIdOf(db, A.id, NAME.ana);
  const before = ownerAlerts(await dbAlerts(db, A.id), anaId).find(
    (a) => a.data.currency === "ARS",
  );
  const off = await api.put(SETTINGS_PATH, { token: ownerA, data: { alertDigestEnabled: false } });
  expect(off.status, JSON.stringify(off.body)).toBe(200);

  worker.clock.advanceTo(utcAt(nextDay, "10:10"));
  expect(localDayIn(TZ_CORDOBA, worker.clock.now())).toBe(nextDay);
  const run = await worker.runManagementAlerts({ tenantIds: [A.id] });
  expect(run).toMatchObject({
    processed: 1,
    digestsEnqueued: 0,
    tenantErrors: 0,
    invalidAlerts: 0,
  });
  expect(run.updated).toBeGreaterThanOrEqual(3);

  // La alerta es la MISMA (sin duplicados) y cuenta un dia mas.
  const after = ownerAlerts(await dbAlerts(db, A.id), anaId).filter(
    (a) => a.data.currency === "ARS",
  );
  expect(after).toHaveLength(1);
  expect(after[0]!.id).toBe(req(before, "la alerta de Ana").id);
  expect(after[0]!.data).toEqual({ daysUnsettled: 41, amount: 25_000_000, currency: "ARS" });
  expect(after[0]!.status).toBe("open");
  // Sin email: ni trabajo en el outbox ni mensaje en Mailpit para ese dia; las alertas siguen en el panel (API).
  expect(
    await db.count(
      `SELECT 1 FROM "OutboxJob" WHERE "tenantId" = $1 AND "payload"->>'template' = 'alerts_digest' AND "idempotencyKey" LIKE $2`,
      [A.id, `%${nextDay}`],
    ),
  ).toBe(0);
  await worker.runOnce({ tenantIds: [A.id] });
  expect(await digestsOf(A.owner.email, label)).toHaveLength(0);
  expect((await apiAlertSummary(api, ownerA)).total).toBe(
    openCounts(await dbAlerts(db, A.id)).total,
  );
  // Se vuelve a encender.
  const on = await api.put(SETTINGS_PATH, { token: ownerA, data: { alertDigestEnabled: true } });
  expect(on.status).toBe(200);
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});

// ---------------------------------------------------------------------------------------------------------------
// P20 · L21-09 · la cobertura vuelve y la alerta se resuelve; retencion de 30 dias de la importacion
// ---------------------------------------------------------------------------------------------------------------

test("E2E-14g · P20 · L21-09 y L20 (retencion) · con los fondos de terceros repuestos por otra importacion el cron resuelve `coverage_deficit`; a los 30 dias se borran las filas y el resultado de G14 sigue", async ({
  page,
  world,
  db,
  api,
  playwright,
  smartpropUrl,
  worker,
}) => {
  const { A, B } = world.tenants;
  const ownerA = await loginAs(api, world, A.owner);
  const main = req(S.mainJob, "la importacion principal");
  const deficit = (await apiCoverage(api, ownerA)).USD.deficit;
  expect(deficit).toBeGreaterThan(0);

  // Otra planilla (solo una caja de terceros en USD) repone el faltante y deja 1,00 de sobrante.
  const refill = deficit + 100;
  const file = csvFile(
    `refuerzo-${U}.csv`,
    buildCsv({
      opening_cash: [
        {
          name: `Caja USD refuerzo ${U}`,
          kind: "efectivo",
          custody: "terceros",
          currency: "USD",
          amount: inputAmount(refill),
        },
      ],
    }),
  );
  const uploaded = await apiUploadImport(playwright, ownerA, file);
  expect(uploaded.status, JSON.stringify(uploaded.body)).toBe(201);
  const preview = ImportPreviewDtoSchema.parse(envelope(uploaded).data);
  expect(preview.job).toMatchObject({ rowsTotal: 1, rowsError: 0 });
  expect(preview.opening).toHaveLength(1);
  expect(preview.opening[0]).toMatchObject({
    currency: "USD",
    thirdPartyCash: refill,
    equity: refill,
    warnings: [],
  });
  const confirm = await api.post(`${IMPORTS_PATH}/${preview.job.id}/confirm`, {
    token: ownerA,
    data: {},
  });
  expect(confirm.status, JSON.stringify(confirm.body)).toBeLessThan(300);
  await worker.runOnce({ tenantIds: [A.id] });
  expect((await apiImport(api, ownerA, preview.job.id)).status).toBe("completed");
  const covered = await apiCoverage(api, ownerA);
  expect(covered.USD).toMatchObject({ covered: true, surplus: 100 });

  // Dos dias despues de la importacion el cron ve la cobertura entera y resuelve la alerta (la de propietarios sigue: nadie liquido).
  const day = addDays(ALERT_DAY, 2);
  worker.clock.advanceTo(utcAt(day, "10:10"));
  const run = await worker.runManagementAlerts({ tenantIds: [A.id] });
  expect(run).toMatchObject({ processed: 1, tenantErrors: 0, invalidAlerts: 0 });
  expect(run.resolved).toBeGreaterThanOrEqual(1);
  const alerts = await dbAlerts(db, A.id);
  expect(alerts.find((a) => a.dedupeKey === "coverage_deficit:USD")).toMatchObject({
    status: "resolved",
  });
  const anaId = await personIdOf(db, A.id, NAME.ana);
  expect(ownerAlerts(alerts, anaId).map((a) => a.status)).toEqual(["open", "open"]);
  const summary = await apiAlertSummary(api, ownerA);
  expect(summary.byType.coverage_deficit).toBe(openCounts(alerts).byType.coverage_deficit ?? 0);

  // G12: el contador de cobertura de USD ya no esta entre las abiertas; en «Resueltas» figura.
  await signIn(page, smartpropUrl, world, A.owner);
  await page.goto(`${smartpropUrl}/panel/gestion/alertas?estado=resolved&tipo=coverage_deficit`);
  await expect(
    page.getByRole("listitem").filter({
      hasText: `Faltan ${fmt(deficit, "USD")} para cubrir lo que se le debe a terceros`,
    }),
  ).toHaveCount(1);
  await page.goto(`${smartpropUrl}/panel/gestion/alertas?tipo=coverage_deficit`);
  await expect(
    page.getByRole("listitem").filter({ hasText: `Faltan ${fmt(deficit, "USD")}` }),
  ).toHaveCount(0);

  // L20: a los 30 dias de terminada se borran las filas de la importacion principal; el trabajo y su resultado quedan.
  expect(await db.count(`SELECT 1 FROM "ImportRow" WHERE "jobId" = $1`, [main.id])).toBe(44);
  const sweep = await worker.runManagementSweep({ tenantIds: [A.id] });
  expect(sweep.tenantErrors).toBe(0);
  expect(sweep.imports.rowsDeleted).toBeGreaterThanOrEqual(44);
  expect(await db.count(`SELECT 1 FROM "ImportRow" WHERE "jobId" = $1`, [main.id])).toBe(0);
  expect((await apiImport(api, ownerA, main.id)).status).toBe("completed");
  await page.goto(`${IMPORT_URL(smartpropUrl)}?importacion=${main.id}`);
  await expect(
    page.getByRole("heading", { level: 2, name: "Importación terminada" }),
  ).toBeVisible();
  await expect(page.getByText("Se cargaron 22 filas en el libro.")).toBeVisible();
  expect(await fullFingerprint(db, B.id)).toBe(S.bBefore);
});
