import {
  ImportJobDtoSchema,
  ImportRowDtoSchema,
  computeOpeningBalances,
  emptyImportSummary,
  importRowErrorMessage,
  type ImportContractData,
  type ImportJobDto,
  type ImportOpeningCashData,
  type ImportOpeningDepositData,
  type ImportOpeningLesseeData,
  type ImportOpeningOwnerData,
  type ImportRowDto,
  type ImportSummary,
  type ManagementCurrency,
  type OpeningBalanceDto,
  type OpeningInput,
} from "@smartprop/shared";
import type {
  ImportJobRow,
  ImportRowRecord,
} from "../../db/repositories/management/imports.repository.js";
import type { ValidatedRow } from "./management-imports.validate.js";

/**
 * Vista previa de una importacion (L20-09): conteos por hoja, filas con error y los asientos de apertura que se generarian. Funciones
 * puras sobre filas ya validadas (el dato de las filas validas es lo unico con importes y monedas; las de error no guardan el suyo).
 */

/** Conteos por hoja de las filas recien validadas (`skipped` y `applied` en cero: todavia no se confirmo). */
export function summarizeRows(rows: readonly ValidatedRow[]): ImportSummary {
  const summary = emptyImportSummary();
  for (const row of rows) {
    const counts = summary.sheets[row.sheet];
    counts.total += 1;
    if (row.status === "valid") counts.valid += 1;
    else counts.error += 1;
  }
  return summary;
}

/**
 * Los asientos de apertura que se generarian con las filas VALIDAS (si se confirma omitiendo las que tienen error, es lo que se aplica).
 * La moneda de una cuota adeudada y de un deposito es la de su contrato.
 */
export function computeImportOpening(rows: readonly ValidatedRow[]): OpeningBalanceDto[] {
  const currencyOfContract = new Map<string, ManagementCurrency>();
  const valid = rows.filter((r) => r.status === "valid" && r.data !== null);
  for (const row of valid) {
    if (row.sheet !== "contracts") continue;
    const data = row.data as unknown as ImportContractData;
    currencyOfContract.set(data.ref, data.currency);
  }
  const input: {
    installments: { currency: ManagementCurrency; amount: number }[];
    ownerBalances: { currency: ManagementCurrency; amount: number }[];
    deposits: { currency: ManagementCurrency; amount: number }[];
    cashAccounts: OpeningInput["cashAccounts"][number][];
  } = { installments: [], ownerBalances: [], deposits: [], cashAccounts: [] };
  for (const row of valid) {
    if (row.sheet === "opening_lessee") {
      const data = row.data as unknown as ImportOpeningLesseeData;
      const currency = currencyOfContract.get(data.contractRef);
      if (currency) input.installments.push({ currency, amount: data.amount });
    } else if (row.sheet === "opening_owner") {
      const data = row.data as unknown as ImportOpeningOwnerData;
      input.ownerBalances.push({ currency: data.currency, amount: data.amount });
    } else if (row.sheet === "opening_deposit") {
      const data = row.data as unknown as ImportOpeningDepositData;
      const currency = currencyOfContract.get(data.contractRef);
      if (currency) input.deposits.push({ currency, amount: data.amount });
    } else if (row.sheet === "opening_cash") {
      const data = row.data as unknown as ImportOpeningCashData;
      input.cashAccounts.push({
        currency: data.currency,
        custody: data.custody,
        amount: data.amount,
      });
    }
  }
  return computeOpeningBalances(input);
}

/** `ImportJob` -> `ImportJobDto` (lista blanca: sin `tenantId`, `fileSha256`, ni quien la subio). */
export function toImportJobDto(job: ImportJobRow): ImportJobDto {
  return ImportJobDtoSchema.parse({
    id: job.id,
    status: job.status,
    fileFormat: job.fileFormat,
    sizeBytes: job.sizeBytes,
    rowsTotal: job.rowsTotal,
    rowsError: job.rowsError,
    skipInvalidRows: job.skipInvalidRows,
    summary: job.summary,
    failureCode: job.failureCode,
    expiresAt: job.expiresAt.toISOString(),
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  });
}

/** Una fila -> `ImportRowDto`: hoja, numero, estado y errores con el texto fijo de su codigo. Nunca el dato ni un valor. */
export function toImportRowDto(row: ImportRowRecord): ImportRowDto {
  return ImportRowDtoSchema.parse({
    id: row.id,
    sheet: row.sheet,
    rowNo: row.rowNo,
    status: row.status,
    errors: row.errors.map((error) => ({
      field: error.field,
      code: error.code,
      message: importRowErrorMessage(error.code),
    })),
    createdEntityType: row.createdEntityType,
    createdEntityId: row.createdEntityId,
  });
}
