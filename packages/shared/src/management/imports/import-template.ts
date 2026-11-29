import { IMPORT_SHEETS, type ImportSheet } from "../../enums/management/import.enums.js";
import { csvRow } from "../reports/csv.js";
import { normalizeImportKey } from "./import-cells.js";
import {
  IMPORT_CSV_SHEET_MARKER,
  IMPORT_MAX_OWNERS_PER_PROPERTY_ROW,
  IMPORT_PROPERTY_TYPE_MAX,
  IMPORT_REF_MAX,
  MAX_IMPORT_ROWS,
} from "./import-limits.js";
import { importListLabels, type ImportListName } from "./import-enums.js";

/**
 * Plantilla de importación (L20, I15): las **hojas** y las **columnas** de cada una, con su tipo y si son
 * obligatorias. Es lo que descarga `GET /imports/template`, lo que lee la API para validar el archivo
 * (`matchImportHeaders`) y lo que muestra G14. Un solo lugar: el schema de cada fila (`import-row.schema.ts`) usa
 * las mismas claves y una prueba verifica que las filas de ejemplo de acá pasan sus propios schemas.
 *
 * `key` es la clave del dato normalizado (`ImportRow.data`); `header` es el encabezado en español de la planilla.
 * Los importes se escriben en la unidad principal (pesos o dólares, con hasta dos decimales) y los porcentajes sin
 * el signo `%`; la API los pasa a centavos y a basis points.
 */

export const IMPORT_COLUMN_TYPES = [
  "text",
  "integer",
  "amount",
  "percent",
  "date",
  "month",
  "list",
] as const;
export type ImportColumnType = (typeof IMPORT_COLUMN_TYPES)[number];

export interface ImportColumnSpec {
  /** Clave del dato normalizado. */
  readonly key: string;
  /** Encabezado de la columna en la planilla. */
  readonly header: string;
  readonly type: ImportColumnType;
  readonly required: boolean;
  /** Para `list`: qué lista de palabras admite la columna. */
  readonly list?: ImportListName;
  /** Para `list`: la columna admite varias palabras separadas por `/`. */
  readonly multiple?: boolean;
  /** Para `text`: largo máximo. */
  readonly maxLength?: number;
  readonly description: string;
  /** Un valor de ejemplo, válido para su columna (arma la fila de ejemplo de la plantilla). */
  readonly example: string;
}

export interface ImportSheetSpec {
  readonly sheet: ImportSheet;
  /** Nombre de la hoja del `.xlsx` y de la sección del CSV (`#hoja,<title>`). */
  readonly title: string;
  readonly label: string;
  readonly description: string;
  readonly columns: readonly ImportColumnSpec[];
}

const doc = (
  key: string,
  header: string,
  required: boolean,
  who: string,
  example = true,
): [ImportColumnSpec, ImportColumnSpec] => [
  {
    key: `${key}DocumentType`,
    header: `${header}_tipo_documento`,
    type: "list",
    list: "documentType",
    required,
    description: `Tipo de documento de ${who}: ${importListLabels("documentType").join(", ")}.`,
    example: example ? "dni" : "",
  },
  {
    key: `${key}DocumentNumber`,
    header: `${header}_documento`,
    type: "text",
    maxLength: 40,
    required,
    description: `Número de documento de ${who}. Tiene que ser el de una persona de la hoja «personas» o ya cargada.`,
    example: example ? "20123456" : "",
  },
];

function ownerColumns(n: number): ImportColumnSpec[] {
  const required = n === 1;
  const who = n === 1 ? "el propietario" : `el propietario ${n}`;
  const [type, number] = doc(`owner${n}`, `propietario${n}`, required, who, required);
  return [
    type!,
    number!,
    {
      key: `owner${n}ShareBp`,
      header: `propietario${n}_porcentaje`,
      type: "percent",
      required,
      description: `Porcentaje de ${who}, sin el signo %. Entre todos tienen que sumar 100.`,
      example: n === 1 ? "100" : "",
    },
  ];
}

const ARS_EXAMPLE = "500000";

export const IMPORT_TEMPLATE: Readonly<Record<ImportSheet, ImportSheetSpec>> = {
  people: {
    sheet: "people",
    title: "personas",
    label: "Personas",
    description:
      "Propietarios, inquilinos, garantes y proveedores. El documento es obligatorio: las demás hojas se refieren a cada persona por su documento.",
    columns: [
      {
        key: "name",
        header: "nombre",
        type: "text",
        maxLength: 160,
        required: true,
        description: "Nombre y apellido, o razón social.",
        example: "Ana García",
      },
      {
        key: "kind",
        header: "tipo_persona",
        type: "list",
        list: "personKind",
        required: true,
        description: `Clase de persona: ${importListLabels("personKind").join(" o ")}.`,
        example: "fisica",
      },
      {
        key: "roles",
        header: "roles",
        type: "list",
        list: "personRole",
        multiple: true,
        required: true,
        description: `Uno o más roles separados por /: ${importListLabels("personRole").join(", ")}.`,
        example: "propietario",
      },
      {
        key: "documentType",
        header: "tipo_documento",
        type: "list",
        list: "documentType",
        required: true,
        description: `Tipo de documento: ${importListLabels("documentType").join(", ")}.`,
        example: "dni",
      },
      {
        key: "documentNumber",
        header: "numero_documento",
        type: "text",
        maxLength: 40,
        required: true,
        description: "Número de documento. Un CUIT o CUIL se valida con su dígito verificador.",
        example: "20123456",
      },
      {
        key: "email",
        header: "email",
        type: "text",
        maxLength: 254,
        required: false,
        description: "Correo electrónico.",
        example: "ana@example.com",
      },
      {
        key: "phone",
        header: "telefono",
        type: "text",
        maxLength: 30,
        required: false,
        description: "Teléfono, de 8 a 15 dígitos.",
        example: "351 555 0100",
      },
      {
        key: "address",
        header: "domicilio",
        type: "text",
        maxLength: 200,
        required: false,
        description: "Domicilio.",
        example: "Belgrano 100",
      },
      {
        key: "cbu",
        header: "cbu",
        type: "text",
        maxLength: 30,
        required: false,
        description: "CBU de 22 dígitos con sus dígitos verificadores.",
        example: "",
      },
      {
        key: "cbuAlias",
        header: "alias_cbu",
        type: "text",
        maxLength: 20,
        required: false,
        description: "Alias del CBU, de 6 a 20 caracteres.",
        example: "ana.garcia.alq",
      },
    ],
  },
  properties: {
    sheet: "properties",
    title: "inmuebles",
    label: "Inmuebles",
    description: `Inmuebles administrados. Se crean sin publicación. Hasta ${IMPORT_MAX_OWNERS_PER_PROPERTY_ROW} propietarios por inmueble, con porcentajes que suman 100.`,
    columns: [
      {
        key: "ref",
        header: "codigo",
        type: "text",
        maxLength: IMPORT_REF_MAX,
        required: true,
        description:
          "Código que elegís para el inmueble (letras, números, punto, guion). Es único en el archivo; los contratos lo usan para referirse al inmueble.",
        example: "INM-001",
      },
      {
        key: "address",
        header: "direccion",
        type: "text",
        maxLength: 200,
        required: true,
        description: "Dirección, con piso y departamento si corresponde.",
        example: "Mitre 123, 3B",
      },
      {
        key: "propertyType",
        header: "tipo_inmueble",
        type: "text",
        maxLength: IMPORT_PROPERTY_TYPE_MAX,
        required: true,
        description: "Tipo de inmueble del catálogo (departamento, casa, local...).",
        example: "departamento",
      },
      ...ownerColumns(1),
      ...ownerColumns(2),
      ...ownerColumns(3),
      ...ownerColumns(4),
    ],
  },
  contracts: {
    sheet: "contracts",
    title: "contratos",
    label: "Contratos",
    description:
      "Contratos de locación vigentes. Se cargan activos. Los contratos que ya terminaron no se importan.",
    columns: [
      {
        key: "ref",
        header: "codigo",
        type: "text",
        maxLength: IMPORT_REF_MAX,
        required: true,
        description:
          "Código que elegís para el contrato. Es único en el archivo; las hojas de saldos lo usan para referirse al contrato.",
        example: "CTR-001",
      },
      {
        key: "propertyRef",
        header: "inmueble",
        type: "text",
        maxLength: IMPORT_REF_MAX,
        required: true,
        description: "Código del inmueble (columna «codigo» de la hoja «inmuebles»).",
        example: "INM-001",
      },
      ...doc("lessee", "inquilino", true, "el inquilino"),
      {
        key: "regime",
        header: "regimen",
        type: "list",
        list: "regime",
        required: true,
        description: `Régimen legal: ${importListLabels("regime").join(", ")}.`,
        example: "dnu_70_2023",
      },
      {
        key: "startDate",
        header: "fecha_inicio",
        type: "date",
        required: true,
        description: "Inicio del contrato (AAAA-MM-DD o DD/MM/AAAA).",
        example: "2026-03-01",
      },
      {
        key: "endDate",
        header: "fecha_fin",
        type: "date",
        required: true,
        description: "Fin del contrato. Posterior al inicio y hasta 120 meses después.",
        example: "2028-02-29",
      },
      {
        key: "currency",
        header: "moneda",
        type: "list",
        list: "currency",
        required: true,
        description: `Moneda del contrato: ${importListLabels("currency").join(" o ")}.`,
        example: "ARS",
      },
      {
        key: "baseRentAmount",
        header: "alquiler",
        type: "amount",
        required: true,
        description:
          "Alquiler mensual vigente hoy, en pesos o dólares con hasta dos decimales (sin separador de miles).",
        example: ARS_EXAMPLE,
      },
      {
        key: "indexType",
        header: "indice",
        type: "list",
        list: "indexType",
        required: true,
        description: `Índice de ajuste: ${importListLabels("indexType").join(", ")}.`,
        example: "ipc",
      },
      {
        key: "adjustEveryMonths",
        header: "ajuste_cada_meses",
        type: "integer",
        required: false,
        description:
          "Cada cuántos meses se ajusta (1 a 12). Obligatorio con índice; vacío con «ninguno».",
        example: "3",
      },
      {
        key: "lastAdjustmentOn",
        header: "ultimo_ajuste",
        type: "date",
        required: false,
        description:
          "Fecha del último ajuste aplicado, si hubo. De ahí se cuenta el próximo; si falta, se cuenta desde el inicio.",
        example: "",
      },
      {
        key: "dueDay",
        header: "dia_vencimiento",
        type: "integer",
        required: true,
        description: "Día del mes en que vence la cuota (1 a 28).",
        example: "10",
      },
      {
        key: "lateFeeDailyBp",
        header: "punitorio_diario_porcentaje",
        type: "percent",
        required: false,
        description: "Punitorio diario, sin el signo % (hasta 1). Vacío o 0 si no hay.",
        example: "0,1",
      },
      {
        key: "lateFeeDestination",
        header: "punitorio_destino",
        type: "list",
        list: "lateFeeDestination",
        required: false,
        description: `A quién van los punitorios: ${importListLabels("lateFeeDestination").join(" o ")}. Obligatorio si hay punitorio.`,
        example: "propietario",
      },
      {
        key: "adminFeeBp",
        header: "honorarios_porcentaje",
        type: "percent",
        required: false,
        description:
          "Honorarios de administración, sin el signo % (hasta 25). Vacío o 0 si no hay.",
        example: "6",
      },
      {
        key: "adminFeeBase",
        header: "honorarios_base",
        type: "list",
        list: "adminFeeBase",
        required: false,
        description: `Sobre qué se calculan: ${importListLabels("adminFeeBase").join(" o ")}. Si falta, alquiler.`,
        example: "alquiler",
      },
      {
        key: "depositAmount",
        header: "deposito",
        type: "amount",
        required: false,
        description:
          "Depósito en garantía pactado. Si ya está en poder de la inmobiliaria, se informa también en la hoja «depositos».",
        example: "500000",
      },
      {
        key: "firstInstallmentPeriod",
        header: "primer_periodo",
        type: "month",
        required: false,
        description:
          "Primer mes a facturar desde el sistema (AAAA-MM). Si falta, el mes actual. Los meses adeudados anteriores van en «saldos_inquilinos».",
        example: "",
      },
    ],
  },
  opening_lessee: {
    sheet: "opening_lessee",
    title: "saldos_inquilinos",
    label: "Saldos de inquilinos",
    description:
      "Cuotas ya vencidas que el inquilino todavía debe, una fila por cuota. Se cargan emitidas, con los punitorios y los cobros futuros del sistema.",
    columns: [
      {
        key: "contractRef",
        header: "contrato",
        type: "text",
        maxLength: IMPORT_REF_MAX,
        required: true,
        description: "Código del contrato (columna «codigo» de la hoja «contratos»).",
        example: "CTR-001",
      },
      {
        key: "periodMonth",
        header: "periodo",
        type: "month",
        required: true,
        description: "Mes de la cuota adeudada (AAAA-MM).",
        example: "2026-10",
      },
      {
        key: "dueDate",
        header: "vencimiento",
        type: "date",
        required: true,
        description: "Día en que venció la cuota.",
        example: "2026-10-10",
      },
      {
        key: "amount",
        header: "monto",
        type: "amount",
        required: true,
        description: "Lo que todavía se debe de esa cuota, en la moneda del contrato.",
        example: ARS_EXAMPLE,
      },
    ],
  },
  opening_owner: {
    sheet: "opening_owner",
    title: "saldos_propietarios",
    label: "Saldos de propietarios",
    description:
      "Lo que la inmobiliaria ya cobró y le debe transferir a cada propietario, una fila por propietario y moneda.",
    columns: [
      ...doc("owner", "propietario", true, "el propietario"),
      {
        key: "currency",
        header: "moneda",
        type: "list",
        list: "currency",
        required: true,
        description: `Moneda: ${importListLabels("currency").join(" o ")}.`,
        example: "ARS",
      },
      {
        key: "amount",
        header: "monto",
        type: "amount",
        required: true,
        description: "Lo que se le debe al propietario, mayor a cero.",
        example: "250000",
      },
    ],
  },
  opening_deposit: {
    sheet: "opening_deposit",
    title: "depositos",
    label: "Depósitos en garantía",
    description:
      "Depósitos que la inmobiliaria tiene en su poder. El monto tiene que coincidir con el depósito del contrato.",
    columns: [
      {
        key: "contractRef",
        header: "contrato",
        type: "text",
        maxLength: IMPORT_REF_MAX,
        required: true,
        description: "Código del contrato.",
        example: "CTR-001",
      },
      {
        key: "amount",
        header: "monto",
        type: "amount",
        required: true,
        description: "Depósito en garantía recibido, mayor a cero.",
        example: "500000",
      },
    ],
  },
  opening_cash: {
    sheet: "opening_cash",
    title: "cajas_y_bancos",
    label: "Cajas y bancos",
    description:
      "Las cajas y cuentas bancarias con su saldo de hoy. Se crean nuevas: el nombre no puede coincidir con una caja ya cargada.",
    columns: [
      {
        key: "name",
        header: "nombre",
        type: "text",
        maxLength: 80,
        required: true,
        description: "Nombre de la caja o cuenta.",
        example: "Banco terceros",
      },
      {
        key: "kind",
        header: "clase",
        type: "list",
        list: "cashKind",
        required: true,
        description: `Clase: ${importListLabels("cashKind").join(" o ")}.`,
        example: "banco",
      },
      {
        key: "custody",
        header: "custodia",
        type: "list",
        list: "cashCustody",
        required: true,
        description: `De quién es la plata: ${importListLabels("cashCustody").join(" (de propietarios e inquilinos) o ")} (de la inmobiliaria).`,
        example: "terceros",
      },
      {
        key: "currency",
        header: "moneda",
        type: "list",
        list: "currency",
        required: true,
        description: `Moneda: ${importListLabels("currency").join(" o ")}.`,
        example: "ARS",
      },
      {
        key: "amount",
        header: "saldo",
        type: "amount",
        required: true,
        description: "Saldo de hoy; puede ser cero.",
        example: "750000",
      },
      {
        key: "bankName",
        header: "banco",
        type: "text",
        maxLength: 80,
        required: false,
        description: "Nombre del banco.",
        example: "Banco Nación",
      },
      {
        key: "accountLast4",
        header: "ultimos_4",
        type: "text",
        maxLength: 4,
        required: false,
        description: "Últimos 4 dígitos de la cuenta. Nunca el número completo.",
        example: "1234",
      },
    ],
  },
};

/** Las hojas de la plantilla, en orden de aplicación. */
export const IMPORT_SHEET_SPECS: readonly ImportSheetSpec[] = IMPORT_SHEETS.map(
  (sheet) => IMPORT_TEMPLATE[sheet],
);

/** La hoja que corresponde a un nombre de la planilla (sin acentos ni mayúsculas), o `null` si es desconocida. */
export function resolveImportSheet(title: unknown): ImportSheet | null {
  if (typeof title !== "string") return null;
  const key = normalizeImportKey(title);
  return IMPORT_SHEET_SPECS.find((s) => normalizeImportKey(s.title) === key)?.sheet ?? null;
}

export type ImportHeaderMatch =
  | { readonly ok: true; readonly columnIndex: Readonly<Record<string, number>> }
  | {
      readonly ok: false;
      /** Encabezados de la plantilla que faltan (columnas obligatorias). */
      readonly missing: readonly string[];
      /** Encabezados del archivo que no son de la plantilla. */
      readonly unknown: readonly string[];
      /** Encabezados que aparecen más de una vez. */
      readonly duplicated: readonly string[];
    };

/**
 * Cruza los encabezados de una hoja del archivo con la plantilla (L20-02). Es válida si están **todas las columnas
 * obligatorias**, no hay encabezados repetidos ni desconocidos; las columnas opcionales pueden faltar. Devuelve el
 * índice de cada clave. Los encabezados se comparan sin acentos ni mayúsculas.
 */
export function matchImportHeaders(
  sheet: ImportSheet,
  headers: readonly string[],
): ImportHeaderMatch {
  const spec = IMPORT_TEMPLATE[sheet];
  const byHeader = new Map(spec.columns.map((c) => [normalizeImportKey(c.header), c]));
  const columnIndex: Record<string, number> = {};
  const unknown: string[] = [];
  const duplicated: string[] = [];
  headers.forEach((raw, index) => {
    const normalized = normalizeImportKey(String(raw));
    const column = byHeader.get(normalized);
    if (column === undefined) {
      unknown.push(String(raw).trim());
    } else if (column.key in columnIndex) {
      duplicated.push(column.header);
    } else {
      columnIndex[column.key] = index;
    }
  });
  const missing = spec.columns
    .filter((c) => c.required && !(c.key in columnIndex))
    .map((c) => c.header);
  if (missing.length > 0 || unknown.length > 0 || duplicated.length > 0) {
    return { ok: false, missing, unknown, duplicated };
  }
  return { ok: true, columnIndex };
}

/** El encabezado de la planilla de un campo del dato normalizado (para mostrar un error por columna), o `null`. */
export function importColumnHeader(sheet: ImportSheet, field: string): string | null {
  return IMPORT_TEMPLATE[sheet].columns.find((c) => c.key === field)?.header ?? null;
}

/** La fila de ejemplo de una hoja: la clave de cada columna con su ejemplo (vacío se omite). */
export function importExampleRow(sheet: ImportSheet): Record<string, string> {
  const row: Record<string, string> = {};
  for (const column of IMPORT_TEMPLATE[sheet].columns) {
    if (column.example !== "") row[column.key] = column.example;
  }
  return row;
}

/** Cuántas filas de datos admite el archivo en total (`MAX_IMPORT_ROWS`), para mostrarlo en la plantilla. */
export const IMPORT_TEMPLATE_MAX_ROWS = MAX_IMPORT_ROWS;

/**
 * La plantilla en CSV: **un solo archivo con una sección por hoja**. Cada sección empieza con la línea
 * `#hoja,<nombre>`, sigue con la fila de encabezados y una fila de ejemplo; las secciones se separan con una línea
 * en blanco. El CSV no tiene hojas propias, por eso la marca. Escribe con el mismo escritor seguro de los
 * reportes (`csvRow`).
 */
export function renderImportTemplateCsv(): string {
  const lines: string[] = [];
  for (const spec of IMPORT_SHEET_SPECS) {
    if (lines.length > 0) lines.push("");
    lines.push(csvRow([IMPORT_CSV_SHEET_MARKER, spec.title]));
    lines.push(csvRow(spec.columns.map((c) => c.header)));
    lines.push(csvRow(spec.columns.map((c) => c.example)));
  }
  return lines.join("\r\n") + "\r\n";
}
