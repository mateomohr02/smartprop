import {
  IMPORT_SHEETS,
  importCellText,
  normalizeImportKey,
  normalizePersonDocument,
  resolveImportListValue,
  validateImportRow,
  type ImportContractData,
  type ImportOpeningCashData,
  type ImportOpeningDepositData,
  type ImportOpeningLesseeData,
  type ImportOpeningOwnerData,
  type ImportPersonData,
  type ImportPropertyData,
  type ImportRowError,
  type ImportRowErrorCode,
  type ImportSheet,
} from "@smartprop/shared";
import { normalizePhoneE164 } from "../leads/leads.phone.js";
import type { ImportRawRow, ImportRawSheet } from "./management-imports.parse-sheet.js";

/**
 * Validacion de las filas de una importacion (L20-05 a L20-08). Dos pasos, ambos puros:
 *
 *  1. `validateRowsLocal`: cada fila contra su schema de `packages/shared` (celdas, formatos, reglas entre campos de la misma fila).
 *  2. `crossValidateRows`: lo que depende de otras filas o de la base — duplicados dentro del archivo (`DUPLICATE_IN_FILE`), personas que ya
 *     existen (`ALREADY_EXISTS`), referencias entre hojas (`REFERENCE_NOT_FOUND`, `REFERENCE_IN_ERROR`), tipo de inmueble del catalogo,
 *     contratos que ya terminaron o se solapan, periodos fuera de la vigencia y depositos que no coinciden. Lo que sale de la base
 *     (`ExistingLookups`) lo busca el servicio con el repositorio, bajo RLS del tenant; aca no hay acceso a datos.
 *
 * Los errores guardan solo `{field, code}`: nunca el valor (SEC-30). Una fila con algun error queda `error` y NO guarda su dato (`data`
 * nulo): el dato de una fila invalida no tiene por que quedar en la base.
 */

export interface LocalRow {
  readonly sheet: ImportSheet;
  readonly rowNo: number;
  /** Las celdas tal como llegaron: solo viven en memoria, para armar claves de referencia de filas con error. */
  readonly raw: ImportRawRow;
  /** El dato normalizado, o `null` si la fila no paso su schema. */
  data: Record<string, unknown> | null;
  errors: ImportRowError[];
}

export interface ValidatedRow {
  readonly sheet: ImportSheet;
  readonly rowNo: number;
  readonly status: "valid" | "error";
  readonly data: Record<string, unknown> | null;
  readonly errors: ImportRowError[];
}

/** Lo que la base ya tiene y que la validacion necesita (todo del tenant, bajo RLS). */
export interface ExistingLookups {
  /** Dia local de hoy del tenant (`AAAA-MM-DD`). */
  readonly today: string;
  /** Personas del tenant por clave `tipo:documento`; `usable` es `false` si estan archivadas o anonimizadas. */
  readonly people: ReadonlyMap<string, { readonly usable: boolean }>;
  /** Identificadores aceptados de tipo de inmueble (slug, nombre y uuid, normalizados con `normalizeImportKey`). */
  readonly propertyTypes: ReadonlySet<string>;
  /** Nombres de las cajas activas del tenant, en minusculas y recortados. */
  readonly cashNames: ReadonlySet<string>;
}

/** Cuantos errores caben en una fila (los de la base: 50). */
const MAX_ERRORS_PER_ROW = 50;

export const personKey = (type: string, number: string): string => `${type}:${number}`;
export const cashNameKey = (name: string): string => name.trim().toLowerCase();
export const propertyTypeKey = (value: string): string => normalizeImportKey(value);

// ---------------------------------------------------------------------------------------------------------------------
// Paso 1: cada fila contra su schema
// ---------------------------------------------------------------------------------------------------------------------

export function validateRowsLocal(sheets: readonly ImportRawSheet[]): LocalRow[] {
  const rows: LocalRow[] = [];
  for (const { sheet, rows: raws } of sheets) {
    raws.forEach((raw, index) => {
      const result = validateImportRow(sheet, raw);
      const row: LocalRow = {
        sheet,
        rowNo: index + 1,
        raw,
        data: result.ok ? (result.data as Record<string, unknown>) : null,
        errors: result.ok ? [] : [...result.errors],
      };
      // --- GM6-04 --- el telefono tiene que poder normalizarse a E.164 (libphonenumber, region AR) tal como lo hara el worker al aplicar:
      // si no, la vista previa diria «valida» y la importacion fallaria despues. `RawPhoneSchema` solo mira caracteres y largo.
      if (sheet === "people" && row.data !== null) {
        const phone = (row.data as unknown as ImportPersonData).phone;
        if (phone !== null && normalizePhoneE164(phone) === null) {
          row.data = null;
          row.errors.push({ field: "phone", code: "INVALID_PHONE" });
        }
      }
      // --- fin GM6-04 ---
      rows.push(row);
    });
  }
  return rows;
}

/** Documentos de personas que el archivo menciona en filas validas: las claves que el servicio busca en la base. */
export function collectPersonKeys(rows: readonly LocalRow[]): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.data === null) continue;
    switch (row.sheet) {
      case "people": {
        const d = row.data as unknown as ImportPersonData;
        keys.add(personKey(d.documentType, d.documentNumber));
        break;
      }
      case "properties": {
        const d = row.data as unknown as ImportPropertyData;
        for (const o of d.owners) keys.add(personKey(o.documentType, o.documentNumber));
        break;
      }
      case "contracts": {
        const d = row.data as unknown as ImportContractData;
        keys.add(personKey(d.lesseeDocumentType, d.lesseeDocumentNumber));
        break;
      }
      case "opening_owner": {
        const d = row.data as unknown as ImportOpeningOwnerData;
        keys.add(personKey(d.ownerDocumentType, d.ownerDocumentNumber));
        break;
      }
      default:
        break;
    }
  }
  return keys;
}

export function collectCashNames(rows: readonly LocalRow[]): string[] {
  return rows
    .filter((r) => r.sheet === "opening_cash" && r.data !== null)
    .map((r) => cashNameKey((r.data as unknown as ImportOpeningCashData).name));
}

// ---------------------------------------------------------------------------------------------------------------------
// Paso 2: entre filas y contra la base
// ---------------------------------------------------------------------------------------------------------------------

const REF_PATTERN = /^[A-Za-z0-9._-]+$/;

/** La referencia (`codigo`) de una fila cruda, aunque la fila tenga otros errores; `null` si ni ella es valida. */
function rawRef(value: unknown): string | null {
  const text = importCellText(value);
  return text !== null && text.length <= 40 && REF_PATTERN.test(text) ? text : null;
}

/** La clave de persona de dos celdas crudas (tipo y numero de documento), si ambas se entienden. */
function rawPersonKey(type: unknown, number: unknown): string | null {
  const documentType = resolveImportListValue("documentType", type);
  const text = importCellText(number);
  if (documentType === null || text === null) return null;
  const checked = normalizePersonDocument(documentType, text);
  return checked.ok ? personKey(documentType, checked.value) : null;
}

type Resolution = "ok" | "in_error" | "missing";

const monthOf = (day: string): string => `${day.slice(0, 7)}-01`;

const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }): boolean =>
  a.start <= b.end && b.start <= a.end;

export function crossValidateRows(
  rows: readonly LocalRow[],
  existing: ExistingLookups,
): ValidatedRow[] {
  const add = (row: LocalRow, field: string, code: ImportRowErrorCode): void => {
    if (!row.errors.some((e) => e.field === field && e.code === code)) {
      row.errors.push({ field, code });
    }
  };
  const bySheet = new Map<ImportSheet, LocalRow[]>();
  for (const sheet of IMPORT_SHEETS) bySheet.set(sheet, []);
  for (const row of rows) bySheet.get(row.sheet)!.push(row);
  const sheetRows = (sheet: ImportSheet): LocalRow[] => bySheet.get(sheet)!;
  const ok = (row: LocalRow): boolean => row.errors.length === 0 && row.data !== null;

  // ---- personas -------------------------------------------------------------------------------------------------------
  /** Estado de la PRIMERA fila del archivo que trae cada persona. */
  const filePeople = new Map<string, boolean>();
  for (const row of sheetRows("people")) {
    const key = ok(row)
      ? personKey(
          (row.data as unknown as ImportPersonData).documentType,
          (row.data as unknown as ImportPersonData).documentNumber,
        )
      : rawPersonKey(row.raw.documentType, row.raw.documentNumber);
    if (key === null) continue;
    if (filePeople.has(key)) {
      add(row, "documentNumber", "DUPLICATE_IN_FILE");
      continue;
    }
    if (ok(row) && existing.people.has(key)) add(row, "documentNumber", "ALREADY_EXISTS");
    filePeople.set(key, ok(row));
  }
  const resolvePerson = (key: string): Resolution => {
    if (existing.people.get(key)?.usable === true) return "ok";
    if (filePeople.get(key) === true) return "ok";
    if (filePeople.has(key) || existing.people.has(key)) return "in_error";
    return "missing";
  };
  const checkPerson = (row: LocalRow, field: string, key: string): void => {
    const state = resolvePerson(key);
    if (state === "missing") add(row, field, "REFERENCE_NOT_FOUND");
    else if (state === "in_error") add(row, field, "REFERENCE_IN_ERROR");
  };

  // ---- inmuebles ------------------------------------------------------------------------------------------------------
  const fileProperties = new Map<string, boolean>();
  for (const row of sheetRows("properties")) {
    const data = row.data as unknown as ImportPropertyData | null;
    const ref = data !== null ? data.ref : rawRef(row.raw.ref);
    if (ref !== null) {
      if (fileProperties.has(ref)) add(row, "ref", "DUPLICATE_IN_FILE");
    }
    if (data !== null) {
      data.owners.forEach((owner, i) =>
        checkPerson(
          row,
          `owner${i + 1}DocumentNumber`,
          personKey(owner.documentType, owner.documentNumber),
        ),
      );
      if (!existing.propertyTypes.has(propertyTypeKey(data.propertyType))) {
        add(row, "propertyType", "PROPERTY_TYPE_UNKNOWN");
      }
    }
    if (ref !== null && !fileProperties.has(ref)) fileProperties.set(ref, ok(row));
  }

  // ---- contratos ------------------------------------------------------------------------------------------------------
  interface FileContract {
    ok: boolean;
    data: ImportContractData | null;
  }
  const fileContracts = new Map<string, FileContract>();
  const intervalsByProperty = new Map<string, { start: string; end: string }[]>();
  for (const row of sheetRows("contracts")) {
    const data = row.data as unknown as ImportContractData | null;
    const ref = data !== null ? data.ref : rawRef(row.raw.ref);
    if (ref !== null && fileContracts.has(ref)) add(row, "ref", "DUPLICATE_IN_FILE");
    if (data !== null) {
      const property = fileProperties.get(data.propertyRef);
      if (property === undefined) add(row, "propertyRef", "REFERENCE_NOT_FOUND");
      else if (!property) add(row, "propertyRef", "REFERENCE_IN_ERROR");
      checkPerson(
        row,
        "lesseeDocumentNumber",
        personKey(data.lesseeDocumentType, data.lesseeDocumentNumber),
      );
      if (data.endDate < existing.today) add(row, "endDate", "CONTRACT_ALREADY_ENDED");
      if (ok(row)) {
        const list = intervalsByProperty.get(data.propertyRef) ?? [];
        const mine = { start: data.startDate, end: data.endDate };
        if (list.some((other) => overlaps(mine, other))) add(row, "startDate", "CONTRACT_OVERLAP");
        else {
          list.push(mine);
          intervalsByProperty.set(data.propertyRef, list);
        }
      }
    }
    if (ref !== null && !fileContracts.has(ref)) {
      fileContracts.set(ref, { ok: ok(row), data });
    }
  }
  const resolveContract = (
    row: LocalRow,
    field: string,
    ref: string,
  ): ImportContractData | null => {
    const found = fileContracts.get(ref);
    if (found === undefined) add(row, field, "REFERENCE_NOT_FOUND");
    else if (!found.ok || found.data === null) add(row, field, "REFERENCE_IN_ERROR");
    else return found.data;
    return null;
  };

  // ---- saldos de inquilinos --------------------------------------------------------------------------------------------
  const seenInstallments = new Set<string>();
  for (const row of sheetRows("opening_lessee")) {
    const data = row.data as unknown as ImportOpeningLesseeData | null;
    if (data === null) continue;
    const key = `${data.contractRef}|${data.periodMonth}`;
    if (seenInstallments.has(key)) add(row, "periodMonth", "DUPLICATE_IN_FILE");
    seenInstallments.add(key);
    const contract = resolveContract(row, "contractRef", data.contractRef);
    if (contract !== null) {
      if (data.periodMonth < monthOf(contract.startDate) || data.periodMonth > contract.endDate) {
        add(row, "periodMonth", "PERIOD_OUT_OF_RANGE");
      }
    }
  }

  // ---- saldos de propietarios ------------------------------------------------------------------------------------------
  const seenOwnerBalances = new Set<string>();
  for (const row of sheetRows("opening_owner")) {
    const data = row.data as unknown as ImportOpeningOwnerData | null;
    if (data === null) continue;
    const key = personKey(data.ownerDocumentType, data.ownerDocumentNumber);
    const unique = `${key}|${data.currency}`;
    if (seenOwnerBalances.has(unique)) add(row, "ownerDocumentNumber", "DUPLICATE_IN_FILE");
    seenOwnerBalances.add(unique);
    checkPerson(row, "ownerDocumentNumber", key);
  }

  // ---- depositos -------------------------------------------------------------------------------------------------------
  const seenDeposits = new Set<string>();
  for (const row of sheetRows("opening_deposit")) {
    const data = row.data as unknown as ImportOpeningDepositData | null;
    if (data === null) continue;
    if (seenDeposits.has(data.contractRef)) add(row, "contractRef", "DUPLICATE_IN_FILE");
    seenDeposits.add(data.contractRef);
    const contract = resolveContract(row, "contractRef", data.contractRef);
    if (contract !== null && contract.depositAmount !== data.amount) {
      add(row, "amount", "DEPOSIT_AMOUNT_MISMATCH");
    }
  }

  // ---- cajas y bancos --------------------------------------------------------------------------------------------------
  const seenCash = new Set<string>();
  for (const row of sheetRows("opening_cash")) {
    const data = row.data as unknown as ImportOpeningCashData | null;
    if (data === null) continue;
    const key = cashNameKey(data.name);
    if (seenCash.has(key)) add(row, "name", "DUPLICATE_IN_FILE");
    else if (existing.cashNames.has(key)) add(row, "name", "ALREADY_EXISTS");
    seenCash.add(key);
  }

  return rows.map((row) => {
    const errors = row.errors.slice(0, MAX_ERRORS_PER_ROW);
    const valid = errors.length === 0 && row.data !== null;
    return {
      sheet: row.sheet,
      rowNo: row.rowNo,
      status: valid ? "valid" : "error",
      data: valid ? row.data : null,
      errors,
    };
  });
}
