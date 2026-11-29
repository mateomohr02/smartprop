import {
  IMPORT_SHEETS,
  IMPORT_TEMPLATE,
  addDaysToLocalDay,
  addMonthsToLocalDay,
  isValidCuit,
  type ImportSheet,
} from "@smartprop/shared";

/**
 * Datos de la demo de gestion (`pnpm demo:gestion`). TODO es ficticio (nombres, documentos, emails `@example.com`, montos).
 * Las fechas se calculan a partir de «hoy» (dia local de la inmobiliaria): la demo es coherente cuando se la levante.
 *
 * Una gran parte se carga IMPORTANDO una planilla (CSV de siete hojas) por el modulo de importacion real; el resto
 * (cobros, gasto, liquidaciones) se genera despues con la API. La planilla se arma con la plantilla de `packages/shared`
 * (las mismas columnas que valida la API), asi que si la plantilla cambia, esta demo falla en la validacion y no en silencio.
 */

export type SheetRows = Partial<Record<ImportSheet, Record<string, string>[]>>;

const csvField = (value: string): string =>
  /["\r\n,]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** Un CSV con una seccion por hoja (`#hoja,<nombre>`), todas las columnas de la plantilla en su orden (formato O-69). */
export function buildCsv(rows: SheetRows): string {
  const lines: string[] = [];
  for (const sheet of IMPORT_SHEETS) {
    const data = rows[sheet];
    if (!data) continue;
    const spec = IMPORT_TEMPLATE[sheet];
    if (lines.length > 0) lines.push("");
    lines.push(["#hoja", spec.title].map(csvField).join(","));
    lines.push(spec.columns.map((c) => csvField(c.header)).join(","));
    for (const row of data) {
      lines.push(spec.columns.map((c) => csvField(row[c.key] ?? "")).join(","));
    }
  }
  return lines.join("\r\n") + "\r\n";
}

/** CUIT valido (prefijo + 8 digitos + digito verificador modulo 11) para una persona juridica ficticia. */
export function fakeCuit(prefix: "30" | "33", body8: string): string {
  const base = `${prefix}${body8}`;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = [...base].reduce((total, digit, i) => total + Number(digit) * weights[i]!, 0);
  const rest = 11 - (sum % 11);
  const check = rest === 11 ? 0 : rest === 10 ? 9 : rest;
  const cuit = `${base}${String(check)}`;
  if (!isValidCuit(cuit)) throw new Error("CUIT ficticio invalido: ajustar el cuerpo");
  return cuit;
}

const monthStart = (day: string): string => `${day.slice(0, 7)}-01`;

/** Mes `AAAA-MM` a `offset` meses del de `day`. */
export const monthOf = (day: string, offset: number): string =>
  addMonthsToLocalDay(monthStart(day), offset).slice(0, 7);

/** Fecha de `dueDay` de un mes `AAAA-MM`. */
const dueOn = (month: string, dueDay: number): string =>
  `${month}-${String(dueDay).padStart(2, "0")}`;

export interface DemoPeople {
  /** Documento de cada persona usada despues por los pasos de movimiento (clave logica -> numero de documento). */
  docs: Record<string, string>;
}

const DOC = {
  ricardo: "14250381",
  beatriz: "16874520",
  hugo: "12034776",
  elena: "13911204",
  plata: fakeCuit("30", "70451236"),
  carolina: "33100245",
  federico: "35420118",
  daniela: "30876543",
  tomas: "37215590",
  soledad: "29640371",
  martin: "38004127",
  rivarola: "20311456",
  cerrajeria: fakeCuit("30", "71288340"),
} as const;

export const DEMO_DOCS: typeof DOC = DOC;

/** Cuotas adeudadas que entran por la planilla (para que haya mora y alertas). */
export interface DemoSheetInfo {
  /** El mes `AAAA-MM` actual y los dos anteriores (los de las deudas). */
  month: string;
  prevMonth: string;
  prev2Month: string;
}

/**
 * La planilla principal de la demo (siete hojas). Contratos:
 *  - CTR-001 y CTR-003 ARS, IPC trimestral con el proximo ajuste el mes que viene: el job deja el ajuste «propuesto».
 *  - CTR-002 ARS, ICL anual (ley 27.551), un solo propietario.
 *  - CTR-003 ARS, local con dos copropietarios 50/50 y honorarios sobre lo cobrado.
 *  - CTR-004 USD, sin ajuste (alquiler fijo), propietario sociedad (CUIT).
 *  - CTR-005 ARS con DOS cuotas adeudadas (dos y un mes atras): mora «critica» y «de aviso».
 */
export function mainSheets(today: string): { rows: SheetRows; info: DemoSheetInfo } {
  const month = today.slice(0, 7);
  const info: DemoSheetInfo = {
    month,
    prevMonth: monthOf(today, -1),
    prev2Month: monthOf(today, -2),
  };
  const m = (offset: number): string => addMonthsToLocalDay(monthStart(today), offset);
  const person = (
    name: string,
    kind: "fisica" | "juridica",
    roles: string,
    docType: "dni" | "cuit",
    doc: string,
    extra: Record<string, string> = {},
  ): Record<string, string> => ({
    name,
    kind,
    roles,
    documentType: docType,
    documentNumber: doc,
    ...extra,
  });
  const people: Record<string, string>[] = [
    person("Ricardo Salvatierra", "fisica", "propietario", "dni", DOC.ricardo, {
      email: "ricardo.salvatierra@example.com",
      phone: "351 555 0141",
      address: "Av. Hipólito Yrigoyen 450, Córdoba",
      cbuAlias: "ricardo.salva.alq",
    }),
    person("Beatriz Oviedo", "fisica", "propietario", "dni", DOC.beatriz, {
      email: "beatriz.oviedo@example.com",
      phone: "351 555 0172",
      address: "Bv. Chacabuco 880, Córdoba",
    }),
    person("Hugo Paz", "fisica", "propietario", "dni", DOC.hugo, {
      email: "hugo.paz@example.com",
      phone: "351 555 0118",
    }),
    person("Elena Rinaldi", "fisica", "propietario", "dni", DOC.elena, {
      email: "elena.rinaldi@example.com",
      phone: "351 555 0119",
    }),
    person("Inversiones del Plata S.A.", "juridica", "propietario", "cuit", DOC.plata, {
      email: "administracion@inversionesdelplata.example.com",
      phone: "351 555 0100",
      address: "Av. Colón 300, Córdoba",
    }),
    person("Carolina Mansilla", "fisica", "inquilino", "dni", DOC.carolina, {
      email: "carolina.mansilla@example.com",
      phone: "351 555 0233",
    }),
    person("Federico Lagos", "fisica", "inquilino", "dni", DOC.federico, {
      email: "federico.lagos@example.com",
      phone: "351 555 0244",
    }),
    person("Daniela Quiroga", "fisica", "inquilino/garante", "dni", DOC.daniela, {
      email: "daniela.quiroga@example.com",
      phone: "351 555 0255",
    }),
    person("Tomás Arévalo", "fisica", "inquilino", "dni", DOC.tomas, {
      email: "tomas.arevalo@example.com",
      phone: "351 555 0266",
    }),
    person("Soledad Giménez", "fisica", "inquilino", "dni", DOC.soledad, {
      email: "soledad.gimenez@example.com",
      phone: "351 555 0277",
    }),
    person("Martín Bustos", "fisica", "garante", "dni", DOC.martin, { phone: "351 555 0288" }),
    person("Plomería Rivarola", "fisica", "proveedor", "dni", DOC.rivarola, {
      email: "rivarola@example.com",
      phone: "351 555 0399",
    }),
    person("Cerrajería Centro S.R.L.", "juridica", "proveedor", "cuit", DOC.cerrajeria, {
      phone: "351 555 0388",
    }),
  ];

  const owner = (
    n: number,
    doc: string,
    type: "dni" | "cuit",
    pct: string,
  ): Record<string, string> => ({
    [`owner${String(n)}DocumentType`]: type,
    [`owner${String(n)}DocumentNumber`]: doc,
    [`owner${String(n)}ShareBp`]: pct,
  });
  const properties: Record<string, string>[] = [
    {
      ref: "INM-001",
      address: "Av. Colón 1250, 4B",
      propertyType: "departamento",
      ...owner(1, DOC.ricardo, "dni", "100"),
    },
    {
      ref: "INM-002",
      address: "Bv. San Juan 478, 2A",
      propertyType: "departamento",
      ...owner(1, DOC.beatriz, "dni", "100"),
    },
    {
      ref: "INM-003",
      address: "Rondeau 232, PB",
      propertyType: "local",
      ...owner(1, DOC.hugo, "dni", "50"),
      ...owner(2, DOC.elena, "dni", "50"),
    },
    {
      ref: "INM-004",
      address: "Obispo Trejo 55, 7C",
      propertyType: "departamento",
      ...owner(1, DOC.plata, "cuit", "100"),
    },
    {
      ref: "INM-005",
      address: "Duarte Quirós 3411",
      propertyType: "casa",
      ...owner(1, DOC.ricardo, "dni", "60"),
      ...owner(2, DOC.beatriz, "dni", "40"),
    },
    {
      ref: "INM-006",
      address: "Ituzaingó 90, 1D",
      propertyType: "departamento",
      ...owner(1, DOC.beatriz, "dni", "100"),
    },
  ];

  const lessee = (doc: string): Record<string, string> => ({
    lesseeDocumentType: "dni",
    lesseeDocumentNumber: doc,
  });
  const contracts: Record<string, string>[] = [
    {
      ref: "CTR-001",
      propertyRef: "INM-001",
      ...lessee(DOC.carolina),
      regime: "dnu_70_2023",
      startDate: m(-5),
      endDate: addDaysToLocalDay(m(31), -1),
      currency: "ARS",
      baseRentAmount: "480000",
      indexType: "ipc",
      adjustEveryMonths: "3",
      lastAdjustmentOn: m(-2),
      dueDay: "10",
      lateFeeDailyBp: "0,1",
      lateFeeDestination: "propietario",
      adminFeeBp: "6",
      adminFeeBase: "alquiler",
      depositAmount: "480000",
    },
    {
      ref: "CTR-002",
      propertyRef: "INM-002",
      ...lessee(DOC.federico),
      regime: "ley_27551",
      startDate: m(-8),
      endDate: addDaysToLocalDay(m(28), -1),
      currency: "ARS",
      baseRentAmount: "350000",
      indexType: "icl",
      adjustEveryMonths: "12",
      lastAdjustmentOn: m(-2),
      dueDay: "5",
      lateFeeDailyBp: "0,1",
      lateFeeDestination: "inmobiliaria",
      adminFeeBp: "5",
      adminFeeBase: "alquiler",
    },
    {
      ref: "CTR-003",
      propertyRef: "INM-003",
      ...lessee(DOC.daniela),
      regime: "dnu_70_2023",
      startDate: m(-2),
      endDate: addDaysToLocalDay(m(34), -1),
      currency: "ARS",
      baseRentAmount: "900000",
      indexType: "ipc",
      adjustEveryMonths: "3",
      dueDay: "10",
      lateFeeDailyBp: "0,2",
      lateFeeDestination: "propietario",
      adminFeeBp: "8",
      adminFeeBase: "cobrado_propietario",
      depositAmount: "900000",
    },
    {
      ref: "CTR-004",
      propertyRef: "INM-004",
      ...lessee(DOC.tomas),
      regime: "dnu_70_2023",
      startDate: m(-4),
      endDate: addDaysToLocalDay(m(32), -1),
      currency: "USD",
      baseRentAmount: "800",
      indexType: "ninguno",
      dueDay: "8",
      adminFeeBp: "7",
      adminFeeBase: "alquiler",
      depositAmount: "800",
    },
    {
      ref: "CTR-005",
      propertyRef: "INM-005",
      ...lessee(DOC.soledad),
      regime: "ley_27551",
      startDate: m(-12),
      endDate: addDaysToLocalDay(m(12), -1),
      currency: "ARS",
      baseRentAmount: "620000",
      indexType: "icl",
      adjustEveryMonths: "12",
      lastAdjustmentOn: m(-3),
      dueDay: "10",
      lateFeeDailyBp: "0,1",
      lateFeeDestination: "propietario",
      adminFeeBp: "6",
      adminFeeBase: "alquiler",
    },
  ];

  const opening_lessee: Record<string, string>[] = [
    {
      contractRef: "CTR-005",
      periodMonth: info.prev2Month,
      dueDate: dueOn(info.prev2Month, 10),
      amount: "620000",
    },
    {
      contractRef: "CTR-005",
      periodMonth: info.prevMonth,
      dueDate: dueOn(info.prevMonth, 10),
      amount: "620000",
    },
  ];
  const ownerBalance = (doc: string, type: "dni" | "cuit", currency: string, amount: string) => ({
    ownerDocumentType: type,
    ownerDocumentNumber: doc,
    currency,
    amount,
  });
  const opening_owner: Record<string, string>[] = [
    ownerBalance(DOC.ricardo, "dni", "ARS", "380000"),
    ownerBalance(DOC.beatriz, "dni", "ARS", "215000"),
    ownerBalance(DOC.plata, "cuit", "USD", "600"),
  ];
  const opening_deposit: Record<string, string>[] = [
    { contractRef: "CTR-001", amount: "480000" },
    { contractRef: "CTR-003", amount: "900000" },
    { contractRef: "CTR-004", amount: "800" },
  ];
  const cash = (
    name: string,
    kind: string,
    custody: string,
    currency: string,
    amount: string,
    bank = "",
    last4 = "",
  ): Record<string, string> => ({
    name,
    kind,
    custody,
    currency,
    amount,
    bankName: bank,
    accountLast4: last4,
  });
  const opening_cash: Record<string, string>[] = [
    cash("Caja efectivo (cobranzas)", "efectivo", "terceros", "ARS", "120000"),
    cash(
      "Banco Nación ARS (terceros)",
      "banco",
      "terceros",
      "ARS",
      "2600000",
      "Banco Nación",
      "4521",
    ),
    cash(
      "Banco Galicia USD (terceros)",
      "banco",
      "terceros",
      "USD",
      "1900",
      "Banco Galicia",
      "8830",
    ),
    cash(
      "Banco Santander ARS (propia)",
      "banco",
      "propia",
      "ARS",
      "1150000",
      "Banco Santander",
      "0917",
    ),
    cash("Caja chica (propia)", "efectivo", "propia", "ARS", "85000"),
  ];

  return {
    info,
    rows: {
      people,
      properties,
      contracts,
      opening_lessee,
      opening_owner,
      opening_deposit,
      opening_cash,
    },
  };
}

/**
 * La planilla para subir EN VIVO durante la demo, con errores a proposito (documentos y codigos ficticios que NO chocan con
 * los de la planilla principal). Filas validas: 2 personas, 2 inmuebles y 1 contrato. Filas con error (cada una con un motivo
 * distinto, para ver el mensaje): propietarios que no suman 100 %, contrato que apunta a un inmueble que no existe, una
 * persona que YA existe en la demo (documento repetido), un documento mal escrito y una fecha de fin anterior al inicio.
 */
export function liveSheets(today: string): SheetRows {
  const m = (offset: number): string => addMonthsToLocalDay(monthStart(today), offset);
  const lesseeDoc = "40111222";
  const ownerDoc = "18222333";
  return {
    people: [
      {
        name: "Gabriela Ponce",
        kind: "fisica",
        roles: "propietario",
        documentType: "dni",
        documentNumber: ownerDoc,
        email: "gabriela.ponce@example.com",
        phone: "351 555 0501",
      },
      {
        name: "Nicolás Herrera",
        kind: "fisica",
        roles: "inquilino",
        documentType: "dni",
        documentNumber: lesseeDoc,
        email: "nicolas.herrera@example.com",
      },
      // Error: esta persona ya existe en la demo (importada con la planilla principal).
      {
        name: "Ricardo Salvatierra (repetido)",
        kind: "fisica",
        roles: "propietario",
        documentType: "dni",
        documentNumber: DOC.ricardo,
      },
      // Error: documento con letras.
      {
        name: "Paula Ríos",
        kind: "fisica",
        roles: "inquilino",
        documentType: "dni",
        documentNumber: "DNI-sin-numero",
      },
    ],
    properties: [
      {
        ref: "INM-101",
        address: "Santa Rosa 612, 5A",
        propertyType: "departamento",
        owner1DocumentType: "dni",
        owner1DocumentNumber: ownerDoc,
        owner1ShareBp: "100",
      },
      // Error: los porcentajes suman 90.
      {
        ref: "INM-102",
        address: "27 de Abril 345, 3C",
        propertyType: "departamento",
        owner1DocumentType: "dni",
        owner1DocumentNumber: ownerDoc,
        owner1ShareBp: "60",
        owner2DocumentType: "dni",
        owner2DocumentNumber: DOC.beatriz,
        owner2ShareBp: "30",
      },
    ],
    contracts: [
      {
        ref: "CTR-101",
        propertyRef: "INM-101",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: lesseeDoc,
        regime: "dnu_70_2023",
        startDate: m(0),
        endDate: addDaysToLocalDay(m(36), -1),
        currency: "ARS",
        baseRentAmount: "410000",
        indexType: "ipc",
        adjustEveryMonths: "3",
        dueDay: "10",
        lateFeeDailyBp: "0,1",
        lateFeeDestination: "propietario",
        adminFeeBp: "6",
        adminFeeBase: "alquiler",
      },
      // Error: apunta a un inmueble que no esta en el archivo ni en la demo.
      {
        ref: "CTR-102",
        propertyRef: "INM-999",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: lesseeDoc,
        regime: "ley_27551",
        startDate: m(0),
        endDate: addDaysToLocalDay(m(24), -1),
        currency: "ARS",
        baseRentAmount: "300000",
        indexType: "icl",
        adjustEveryMonths: "12",
        dueDay: "10",
      },
      // Error: el fin es anterior al inicio.
      {
        ref: "CTR-103",
        propertyRef: "INM-101",
        lesseeDocumentType: "dni",
        lesseeDocumentNumber: lesseeDoc,
        regime: "ley_27551",
        startDate: m(0),
        endDate: m(-6),
        currency: "ARS",
        baseRentAmount: "300000",
        indexType: "icl",
        adjustEveryMonths: "12",
        dueDay: "10",
      },
    ],
  };
}
