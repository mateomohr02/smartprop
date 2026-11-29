import { z } from "zod";
import { EmailSchema } from "../../common/email.schema.js";
import { RawPhoneSchema } from "../../common/phone.schema.js";
import { CONTROL_CHARS } from "../../common/text.schema.js";
import { ADDRESS_MAX, ADDRESS_MIN } from "../../inventory/limits.js";
import {
  FeeBaseSchema,
  LateFeeDestinationSchema,
  LeaseIndexTypeSchema,
  LeaseRegimeSchema,
} from "../../enums/management/lease.enums.js";
import {
  CashAccountKindSchema,
  CashCustodySchema,
} from "../../enums/management/ledger-cash-account.enum.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import {
  ImportRowErrorCodeSchema,
  type ImportRowErrorCode,
  type ImportSheet,
} from "../../enums/management/import.enums.js";
import {
  PersonDocumentTypeSchema,
  PersonKindSchema,
  type PersonDocumentType,
} from "../../enums/management/person.enums.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import {
  ADMIN_FEE_BP_MAX,
  LATE_FEE_DAILY_BP_MAX,
  LEASE_DUE_DAY_MAX,
  LEASE_DUE_DAY_MIN,
  validateLeaseTerms,
} from "../leases/lease-rules.js";
import { AmountSchema, NonNegativeAmountSchema } from "../money/amount.js";
import { checkOwnerShares } from "../people/owners.js";
import { CBU_ALIAS_PATTERN, normalizePersonDocument } from "../people/identifiers.js";
import {
  CbuSchema,
  PERSON_DOCUMENT_NUMBER_MAX,
  PersonAddressSchema,
  PersonRecordNameSchema,
  PersonRolesSchema,
} from "../people/people.schema.js";
import { ShareBpSchema } from "../money/split.js";
import {
  importCellText,
  isImportBlank,
  parseImportAmount,
  parseImportDate,
  parseImportInteger,
  parseImportPercentBp,
  parseImportPeriod,
} from "./import-cells.js";
import { resolveImportListValue, type ImportListName } from "./import-enums.js";
import { importRowErrorMessage, type ImportRowError } from "./import-errors.js";
import { IMPORT_TEMPLATE } from "./import-template.js";
import {
  IMPORT_MAX_OWNERS_PER_PROPERTY_ROW,
  IMPORT_PROPERTY_TYPE_MAX,
  IMPORT_REF_MAX,
} from "./import-limits.js";

/**
 * Las **filas** de la importación (L20-05 a L20-08): una por hoja. Cada hoja tiene dos schemas:
 *
 * - `Import<Hoja>RowSchema`: lee las **celdas** tal como las entrega el lector de la planilla (texto o número, por
 *   clave de columna) y devuelve el dato **normalizado**. Una celda inválida da un error con su código
 *   (`ImportRowErrorCode`) en la propia clave de la columna; nunca lleva el valor.
 * - `Import<Hoja>DataSchema`: el dato normalizado (lo que se guarda en `ImportRow.data`, con datos personales). Es
 *   estricto y lo vuelve a leer el worker al aplicar: importes en la unidad mínima, porcentajes en basis points,
 *   fechas `AAAA-MM-DD`, enums de dominio. Lleva además las reglas entre campos de la fila.
 *
 * Lo que depende de otras filas o de la base (duplicados, referencias, tipo de inmueble, solapamientos) lo valida la
 * API con los códigos `DUPLICATE_IN_FILE`, `ALREADY_EXISTS`, `REFERENCE_NOT_FOUND`... (no se puede saber acá).
 * Las celdas se validan todas juntas y recién después las reglas entre campos: si una celda está mal, esas reglas
 * se informan cuando se corrige.
 */

// ---------------------------------------------------------------------------------------------------------------
// Celdas
// ---------------------------------------------------------------------------------------------------------------

function reject(ctx: z.RefinementCtx, code: ImportRowErrorCode): typeof z.NEVER {
  ctx.addIssue({ code: "custom", message: importRowErrorMessage(code), params: { code } });
  return z.NEVER;
}

/** Celda obligatoria: vacía = `REQUIRED`; con valor que `parse` no entiende = `code`. */
function required<T>(parse: (raw: unknown) => T | null, code: ImportRowErrorCode) {
  return z.unknown().transform((raw, ctx): T => {
    if (isImportBlank(raw)) return reject(ctx, "REQUIRED");
    const value = parse(raw);
    return value === null ? reject(ctx, code) : value;
  });
}

/** Celda opcional: vacía = `null`; con valor que `parse` no entiende = `code`. */
function optional<T>(parse: (raw: unknown) => T | null, code: ImportRowErrorCode) {
  return z.unknown().transform((raw, ctx): T | null => {
    if (isImportBlank(raw)) return null;
    const value = parse(raw);
    return value === null ? reject(ctx, code) : value;
  });
}

/** Texto de 1 a `max` caracteres, sin caracteres de control. Un `=`, `+`, `-` o `@` inicial es texto (L20-18). */
const text =
  (max: number) =>
  (raw: unknown): string | null => {
    const value = importCellText(raw);
    return value !== null && value.length <= max && !CONTROL_CHARS.test(value) ? value : null;
  };

/** Lee la celda como texto y la pasa por un schema de dominio (que normaliza). */
const viaSchema =
  <T>(schema: z.ZodType<T>) =>
  (raw: unknown): T | null => {
    const value = importCellText(raw);
    if (value === null) return null;
    const result = schema.safeParse(value);
    return result.success ? result.data : null;
  };

const list =
  <N extends ImportListName>(name: N) =>
  (raw: unknown) =>
    resolveImportListValue(name, raw);

const REF_PATTERN = /^[A-Za-z0-9._-]+$/;
const ref = (raw: unknown): string | null => {
  const value = text(IMPORT_REF_MAX)(raw);
  return value !== null && REF_PATTERN.test(value) ? value : null;
};

/** Varias palabras de una lista, separadas por `/`, `;`, `|` o `,`; ninguna repetida. */
const roles = (raw: unknown) => {
  const value = importCellText(raw);
  if (value === null) return null;
  const codes = value.split(/[/;|,]/).map((part) => resolveImportListValue("personRole", part));
  if (codes.some((c) => c === null)) return null;
  const unique = new Set(codes);
  return unique.size === codes.length ? (codes as NonNullable<(typeof codes)[number]>[]) : null;
};

const email = viaSchema(EmailSchema);
const phone = viaSchema(RawPhoneSchema);
const cbu = viaSchema(CbuSchema);
const cbuAlias = (raw: unknown): string | null => {
  const value = importCellText(raw);
  return value !== null && CBU_ALIAS_PATTERN.test(value) ? value : null;
};
const accountLast4 = (raw: unknown): string | null => {
  const value = importCellText(raw);
  return value !== null && /^\d{4}$/.test(value) ? value : null;
};
const documentNumber = text(PERSON_DOCUMENT_NUMBER_MAX);

// ---------------------------------------------------------------------------------------------------------------
// Reglas entre campos (compartidas por la fila y por el dato guardado)
// ---------------------------------------------------------------------------------------------------------------

/** Una persona identificada por tipo y número de documento: debe ser válido para su tipo. */
function checkDocument(
  v: { documentType: PersonDocumentType; documentNumber: string },
  ctx: z.RefinementCtx,
  path: (string | number)[],
): void {
  if (!normalizePersonDocument(v.documentType, v.documentNumber).ok) {
    ctx.addIssue({
      code: "custom",
      path,
      message: importRowErrorMessage("INVALID_DOCUMENT"),
      params: { code: "INVALID_DOCUMENT" },
    });
  }
}

function normalizedDocument(type: PersonDocumentType, number: string): string {
  const check = normalizePersonDocument(type, number);
  return check.ok ? check.value : number;
}

const documentFields = {
  documentType: PersonDocumentTypeSchema,
  documentNumber: z.string().min(1).max(PERSON_DOCUMENT_NUMBER_MAX),
};

// ---------------------------------------------------------------------------------------------------------------
// Hoja «personas»
// ---------------------------------------------------------------------------------------------------------------

export const ImportPersonDataSchema = z
  .strictObject({
    name: PersonRecordNameSchema,
    kind: PersonKindSchema,
    roles: PersonRolesSchema,
    ...documentFields,
    email: EmailSchema.nullable(),
    phone: RawPhoneSchema.nullable(),
    address: PersonAddressSchema.nullable(),
    cbu: CbuSchema.nullable(),
    cbuAlias: z.string().regex(CBU_ALIAS_PATTERN).nullable(),
  })
  .superRefine((v, ctx) => checkDocument(v, ctx, ["documentNumber"]))
  .transform((v) => ({
    ...v,
    documentNumber: normalizedDocument(v.documentType, v.documentNumber),
  }));
export type ImportPersonData = z.infer<typeof ImportPersonDataSchema>;

export const ImportPersonRowSchema = z
  .object({
    name: required(viaSchema(PersonRecordNameSchema), "INVALID_TEXT"),
    kind: required(list("personKind"), "INVALID_VALUE"),
    roles: required(roles, "INVALID_ROLE"),
    documentType: required(list("documentType"), "INVALID_VALUE"),
    documentNumber: required(documentNumber, "INVALID_DOCUMENT"),
    email: optional(email, "INVALID_EMAIL"),
    phone: optional(phone, "INVALID_PHONE"),
    address: optional(viaSchema(PersonAddressSchema), "INVALID_TEXT"),
    cbu: optional(cbu, "INVALID_CBU"),
    cbuAlias: optional(cbuAlias, "INVALID_CBU_ALIAS"),
  })
  .pipe(ImportPersonDataSchema);

// ---------------------------------------------------------------------------------------------------------------
// Hoja «inmuebles»
// ---------------------------------------------------------------------------------------------------------------

const ImportOwnerDataSchema = z.strictObject({ ...documentFields, shareBp: ShareBpSchema });

export const ImportPropertyDataSchema = z
  .strictObject({
    ref: z.string().min(1).max(IMPORT_REF_MAX).regex(REF_PATTERN),
    address: z.string().trim().min(ADDRESS_MIN).max(ADDRESS_MAX),
    propertyType: z.string().trim().min(1).max(IMPORT_PROPERTY_TYPE_MAX),
    owners: z.array(ImportOwnerDataSchema).min(1).max(IMPORT_MAX_OWNERS_PER_PROPERTY_ROW),
  })
  .superRefine((v, ctx) => {
    v.owners.forEach((owner, i) => checkDocument(owner, ctx, ["owners", i, "documentNumber"]));
    const normalized = v.owners.map((o) => ({
      personId: `${o.documentType}:${normalizedDocument(o.documentType, o.documentNumber)}`,
      shareBp: o.shareBp,
    }));
    const issue = checkOwnerShares(normalized);
    if (issue === "duplicate_person") {
      ctx.addIssue({
        code: "custom",
        path: ["owners", 0, "documentNumber"],
        message: importRowErrorMessage("DUPLICATE_OWNER"),
        params: { code: "DUPLICATE_OWNER" },
      });
    } else if (issue !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["owners", 0, "shareBp"],
        message: importRowErrorMessage("OWNER_SHARES_INVALID"),
        params: { code: "OWNER_SHARES_INVALID" },
      });
    }
  })
  .transform((v) => ({
    ...v,
    owners: v.owners.map((o) => ({
      ...o,
      documentNumber: normalizedDocument(o.documentType, o.documentNumber),
    })),
  }));
export type ImportPropertyData = z.infer<typeof ImportPropertyDataSchema>;

/** Las tres celdas de un propietario del inmueble: la primera es obligatoria, las otras tres son opcionales. */
function ownerCells(n: number, isRequired: boolean) {
  const t = `owner${n}DocumentType`;
  const d = `owner${n}DocumentNumber`;
  const s = `owner${n}ShareBp`;
  return {
    [t]: isRequired
      ? required(list("documentType"), "INVALID_VALUE")
      : optional(list("documentType"), "INVALID_VALUE"),
    [d]: isRequired
      ? required(documentNumber, "INVALID_DOCUMENT")
      : optional(documentNumber, "INVALID_DOCUMENT"),
    [s]: isRequired
      ? required(parseImportPercentBp, "INVALID_PERCENT")
      : optional(parseImportPercentBp, "INVALID_PERCENT"),
  };
}

const propertyCells = {
  ref: required(ref, "INVALID_TEXT"),
  address: required(text(ADDRESS_MAX), "INVALID_TEXT"),
  propertyType: required(text(IMPORT_PROPERTY_TYPE_MAX), "INVALID_TEXT"),
  ...ownerCells(1, true),
  ...ownerCells(2, false),
  ...ownerCells(3, false),
  ...ownerCells(4, false),
};

export const ImportPropertyRowSchema = z
  .object(propertyCells)
  .transform((row, ctx) => {
    const cells = row as unknown as Record<string, string | number | null>;
    const owners: { documentType: string; documentNumber: string; shareBp: number }[] = [];
    for (let n = 1; n <= IMPORT_MAX_OWNERS_PER_PROPERTY_ROW; n++) {
      const type = cells[`owner${n}DocumentType`] ?? null;
      const number = cells[`owner${n}DocumentNumber`] ?? null;
      const share = cells[`owner${n}ShareBp`] ?? null;
      if (type === null && number === null && share === null) continue;
      // Un propietario a medias: se marca cada celda que falta.
      for (const [key, value] of [
        [`owner${n}DocumentType`, type],
        [`owner${n}DocumentNumber`, number],
        [`owner${n}ShareBp`, share],
      ] as const) {
        if (value === null) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: importRowErrorMessage("REQUIRED"),
            params: { code: "REQUIRED" },
          });
        }
      }
      if (type !== null && number !== null && share !== null) {
        owners.push({
          documentType: type as string,
          documentNumber: number as string,
          shareBp: share as number,
        });
      }
    }
    return { ref: row.ref, address: row.address, propertyType: row.propertyType, owners };
  })
  .pipe(ImportPropertyDataSchema);

// ---------------------------------------------------------------------------------------------------------------
// Hoja «contratos»
// ---------------------------------------------------------------------------------------------------------------

/** El mes (día 1) de un día. */
const monthOf = (day: string): string => `${day.slice(0, 7)}-01`;

export const ImportContractDataSchema = z
  .strictObject({
    ref: z.string().min(1).max(IMPORT_REF_MAX).regex(REF_PATTERN),
    propertyRef: z.string().min(1).max(IMPORT_REF_MAX).regex(REF_PATTERN),
    lesseeDocumentType: PersonDocumentTypeSchema,
    lesseeDocumentNumber: z.string().min(1).max(PERSON_DOCUMENT_NUMBER_MAX),
    regime: LeaseRegimeSchema,
    startDate: LocalDaySchema,
    endDate: LocalDaySchema,
    currency: ManagementCurrencySchema,
    baseRentAmount: AmountSchema,
    indexType: LeaseIndexTypeSchema,
    adjustEveryMonths: z.number().int().min(1).max(12).nullable(),
    lastAdjustmentOn: LocalDaySchema.nullable(),
    dueDay: z.number().int().min(LEASE_DUE_DAY_MIN).max(LEASE_DUE_DAY_MAX),
    lateFeeDailyBp: z.number().int().min(0).max(LATE_FEE_DAILY_BP_MAX),
    lateFeeDestination: LateFeeDestinationSchema.nullable(),
    adminFeeBp: z.number().int().min(0).max(ADMIN_FEE_BP_MAX),
    adminFeeBase: FeeBaseSchema,
    depositAmount: NonNegativeAmountSchema,
    firstInstallmentPeriod: PeriodMonthSchema.nullable(),
  })
  .superRefine((v, ctx) => {
    const add = (path: string, code: ImportRowErrorCode) =>
      ctx.addIssue({
        code: "custom",
        path: [path],
        message: importRowErrorMessage(code),
        params: { code },
      });
    checkDocument(
      { documentType: v.lesseeDocumentType, documentNumber: v.lesseeDocumentNumber },
      ctx,
      ["lesseeDocumentNumber"],
    );
    for (const issue of validateLeaseTerms(v)) {
      if (issue.path === "endDate") add("endDate", "DATE_RANGE_INVALID");
      else if (issue.code === "LEASE_REGIME_MISMATCH") add(issue.path, "LEASE_REGIME_MISMATCH");
      else add(issue.path, "ADJUST_PERIODICITY_INVALID");
    }
    if (v.lateFeeDailyBp > 0 && v.lateFeeDestination === null)
      add("lateFeeDestination", "REQUIRED");
    if (v.lastAdjustmentOn !== null) {
      if (v.indexType === "none") add("lastAdjustmentOn", "ADJUST_PERIODICITY_INVALID");
      else if (v.lastAdjustmentOn < v.startDate || v.lastAdjustmentOn > v.endDate) {
        add("lastAdjustmentOn", "DATE_RANGE_INVALID");
      }
    }
    if (
      v.firstInstallmentPeriod !== null &&
      (v.firstInstallmentPeriod < monthOf(v.startDate) || v.firstInstallmentPeriod > v.endDate)
    ) {
      add("firstInstallmentPeriod", "DATE_RANGE_INVALID");
    }
  })
  .transform((v) => ({
    ...v,
    lesseeDocumentNumber: normalizedDocument(v.lesseeDocumentType, v.lesseeDocumentNumber),
    // Sin punitorio no hay destino a quién asignarlo.
    lateFeeDestination: v.lateFeeDailyBp > 0 ? v.lateFeeDestination : null,
  }));
export type ImportContractData = z.infer<typeof ImportContractDataSchema>;

export const ImportContractRowSchema = z
  .object({
    ref: required(ref, "INVALID_TEXT"),
    propertyRef: required(ref, "INVALID_TEXT"),
    lesseeDocumentType: required(list("documentType"), "INVALID_VALUE"),
    lesseeDocumentNumber: required(documentNumber, "INVALID_DOCUMENT"),
    regime: required(list("regime"), "INVALID_REGIME"),
    startDate: required(parseImportDate, "INVALID_DATE"),
    endDate: required(parseImportDate, "INVALID_DATE"),
    currency: required(list("currency"), "INVALID_CURRENCY"),
    baseRentAmount: required(parseImportAmount, "INVALID_AMOUNT"),
    indexType: required(list("indexType"), "INVALID_INDEX"),
    adjustEveryMonths: optional(parseImportInteger, "INVALID_NUMBER"),
    lastAdjustmentOn: optional(parseImportDate, "INVALID_DATE"),
    dueDay: required(parseImportInteger, "INVALID_NUMBER"),
    lateFeeDailyBp: optional(parseImportPercentBp, "INVALID_PERCENT"),
    lateFeeDestination: optional(list("lateFeeDestination"), "INVALID_VALUE"),
    adminFeeBp: optional(parseImportPercentBp, "INVALID_PERCENT"),
    adminFeeBase: optional(list("adminFeeBase"), "INVALID_VALUE"),
    depositAmount: optional(parseImportAmount, "INVALID_AMOUNT"),
    firstInstallmentPeriod: optional(parseImportPeriod, "INVALID_PERIOD"),
  })
  .transform((v) => ({
    ...v,
    lateFeeDailyBp: v.lateFeeDailyBp ?? 0,
    adminFeeBp: v.adminFeeBp ?? 0,
    adminFeeBase: v.adminFeeBase ?? ("rent" as const),
    depositAmount: v.depositAmount ?? 0,
  }))
  .pipe(ImportContractDataSchema);

// ---------------------------------------------------------------------------------------------------------------
// Saldos iniciales
// ---------------------------------------------------------------------------------------------------------------

/** Cuota adeudada de un inquilino (se emite con el asiento de apertura; la moneda es la del contrato). */
export const ImportOpeningLesseeDataSchema = z.strictObject({
  contractRef: z.string().min(1).max(IMPORT_REF_MAX).regex(REF_PATTERN),
  periodMonth: PeriodMonthSchema,
  dueDate: LocalDaySchema,
  amount: AmountSchema,
});
export type ImportOpeningLesseeData = z.infer<typeof ImportOpeningLesseeDataSchema>;

export const ImportOpeningLesseeRowSchema = z
  .object({
    contractRef: required(ref, "INVALID_TEXT"),
    periodMonth: required(parseImportPeriod, "INVALID_PERIOD"),
    dueDate: required(parseImportDate, "INVALID_DATE"),
    amount: required((raw) => {
      const value = parseImportAmount(raw);
      return value === null || value === 0 ? null : value;
    }, "INVALID_AMOUNT"),
  })
  .pipe(ImportOpeningLesseeDataSchema);

/** Saldo que la inmobiliaria le debe a un propietario (`2.1`). */
export const ImportOpeningOwnerDataSchema = z
  .strictObject({
    ownerDocumentType: PersonDocumentTypeSchema,
    ownerDocumentNumber: z.string().min(1).max(PERSON_DOCUMENT_NUMBER_MAX),
    currency: ManagementCurrencySchema,
    amount: AmountSchema,
  })
  .superRefine((v, ctx) =>
    checkDocument(
      { documentType: v.ownerDocumentType, documentNumber: v.ownerDocumentNumber },
      ctx,
      ["ownerDocumentNumber"],
    ),
  )
  .transform((v) => ({
    ...v,
    ownerDocumentNumber: normalizedDocument(v.ownerDocumentType, v.ownerDocumentNumber),
  }));
export type ImportOpeningOwnerData = z.infer<typeof ImportOpeningOwnerDataSchema>;

const positiveAmount = (raw: unknown): number | null => {
  const value = parseImportAmount(raw);
  return value === null || value === 0 ? null : value;
};

export const ImportOpeningOwnerRowSchema = z
  .object({
    ownerDocumentType: required(list("documentType"), "INVALID_VALUE"),
    ownerDocumentNumber: required(documentNumber, "INVALID_DOCUMENT"),
    currency: required(list("currency"), "INVALID_CURRENCY"),
    amount: required(positiveAmount, "INVALID_AMOUNT"),
  })
  .pipe(ImportOpeningOwnerDataSchema);

/** Depósito en garantía en poder de la inmobiliaria (`2.3`; la moneda es la del contrato). */
export const ImportOpeningDepositDataSchema = z.strictObject({
  contractRef: z.string().min(1).max(IMPORT_REF_MAX).regex(REF_PATTERN),
  amount: AmountSchema,
});
export type ImportOpeningDepositData = z.infer<typeof ImportOpeningDepositDataSchema>;

export const ImportOpeningDepositRowSchema = z
  .object({
    contractRef: required(ref, "INVALID_TEXT"),
    amount: required(positiveAmount, "INVALID_AMOUNT"),
  })
  .pipe(ImportOpeningDepositDataSchema);

/** Caja o cuenta bancaria con su saldo (se crea nueva). Solo los últimos 4 dígitos de la cuenta. */
export const ImportOpeningCashDataSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  kind: CashAccountKindSchema,
  custody: CashCustodySchema,
  currency: ManagementCurrencySchema,
  amount: NonNegativeAmountSchema,
  bankName: z.string().trim().min(1).max(80).nullable(),
  accountLast4: z
    .string()
    .regex(/^\d{4}$/)
    .nullable(),
});
export type ImportOpeningCashData = z.infer<typeof ImportOpeningCashDataSchema>;

export const ImportOpeningCashRowSchema = z
  .object({
    name: required(text(80), "INVALID_TEXT"),
    kind: required(list("cashKind"), "INVALID_VALUE"),
    custody: required(list("cashCustody"), "INVALID_VALUE"),
    currency: required(list("currency"), "INVALID_CURRENCY"),
    amount: required(parseImportAmount, "INVALID_AMOUNT"),
    bankName: optional(text(80), "INVALID_TEXT"),
    accountLast4: optional(accountLast4, "INVALID_VALUE"),
  })
  .pipe(ImportOpeningCashDataSchema);

// ---------------------------------------------------------------------------------------------------------------
// Por hoja
// ---------------------------------------------------------------------------------------------------------------

/** El schema de las celdas de cada hoja. */
export const IMPORT_ROW_SCHEMAS = {
  people: ImportPersonRowSchema,
  properties: ImportPropertyRowSchema,
  contracts: ImportContractRowSchema,
  opening_lessee: ImportOpeningLesseeRowSchema,
  opening_owner: ImportOpeningOwnerRowSchema,
  opening_deposit: ImportOpeningDepositRowSchema,
  opening_cash: ImportOpeningCashRowSchema,
} as const satisfies Record<ImportSheet, z.ZodType>;

/** El schema del dato normalizado (`ImportRow.data`) de cada hoja. */
export const IMPORT_ROW_DATA_SCHEMAS = {
  people: ImportPersonDataSchema,
  properties: ImportPropertyDataSchema,
  contracts: ImportContractDataSchema,
  opening_lessee: ImportOpeningLesseeDataSchema,
  opening_owner: ImportOpeningOwnerDataSchema,
  opening_deposit: ImportOpeningDepositDataSchema,
  opening_cash: ImportOpeningCashDataSchema,
} as const satisfies Record<ImportSheet, z.ZodType>;

export interface ImportRowDataBySheet {
  people: ImportPersonData;
  properties: ImportPropertyData;
  contracts: ImportContractData;
  opening_lessee: ImportOpeningLesseeData;
  opening_owner: ImportOpeningOwnerData;
  opening_deposit: ImportOpeningDepositData;
  opening_cash: ImportOpeningCashData;
}

export type ImportRowData<S extends ImportSheet = ImportSheet> = ImportRowDataBySheet[S];

export type ImportRowValidation<S extends ImportSheet> =
  | { readonly ok: true; readonly data: ImportRowDataBySheet[S] }
  | { readonly ok: false; readonly errors: ImportRowError[] };

const ERROR_FIELD_FALLBACK = "row";
const OWNER_FIELDS: Readonly<Record<string, string>> = {
  documentType: "DocumentType",
  documentNumber: "DocumentNumber",
  shareBp: "ShareBp",
};

/**
 * Valida una fila de una hoja: devuelve el dato normalizado o la lista de errores `[{field, code}]` (sin el valor,
 * sin repetidos). Una celda que falta es `REQUIRED`. Es lo que la API guarda en `ImportRow.status/data/errors`.
 */
export function validateImportRow<S extends ImportSheet>(
  sheet: S,
  raw: unknown,
): ImportRowValidation<S> {
  const given = typeof raw === "object" && raw !== null ? raw : {};
  // Toda columna de la plantilla está presente (sin valor si falta): así una celda que falta es `REQUIRED` o `null`.
  const row: Record<string, unknown> = {};
  for (const column of IMPORT_TEMPLATE[sheet].columns) row[column.key] = undefined;
  Object.assign(row, given);
  const result = IMPORT_ROW_SCHEMAS[sheet].safeParse(row);
  if (result.success) return { ok: true, data: result.data as ImportRowDataBySheet[S] };
  const seen = new Set<string>();
  const errors: ImportRowError[] = [];
  for (const issue of result.error.issues) {
    const first = issue.path[0];
    let field = typeof first === "string" ? first : ERROR_FIELD_FALLBACK;
    // Los propietarios del inmueble viajan como lista en el dato, pero son columnas `owner<n>…` en la planilla.
    if (field === "owners" && typeof issue.path[1] === "number") {
      const last = issue.path[2];
      field = `owner${issue.path[1] + 1}${typeof last === "string" ? (OWNER_FIELDS[last] ?? "") : ""}`;
    }
    const params = (issue as { params?: { code?: unknown } }).params;
    const parsedCode = ImportRowErrorCodeSchema.safeParse(params?.code);
    const code: ImportRowErrorCode = parsedCode.success ? parsedCode.data : "INVALID_VALUE";
    const key = `${field}:${code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    errors.push({ field, code });
  }
  return { ok: false, errors };
}

/** `true` si toda la fila está vacía (todas las celdas sin valor): el lector la omite, no cuenta como fila. */
export function isBlankImportRow(raw: Readonly<Record<string, unknown>>): boolean {
  return Object.values(raw).every(isImportBlank);
}

/** Las hojas de las que depende cada una al aplicar (las que tienen que existir antes). */
export const IMPORT_SHEET_DEPENDENCIES: Readonly<Record<ImportSheet, readonly ImportSheet[]>> = {
  people: [],
  properties: ["people"],
  contracts: ["people", "properties"],
  opening_lessee: ["contracts"],
  opening_owner: ["people"],
  opening_deposit: ["contracts"],
  opening_cash: [],
};
