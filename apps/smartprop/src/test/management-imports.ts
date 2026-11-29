import {
  IMPORT_SHEETS,
  type ImportJobDto,
  type ImportPreviewDto,
  type ImportRowDto,
  type ImportSheet,
  type ImportSheetCounts,
  type OpeningBalanceDto,
} from "@smartprop/shared";

/** Fabricas de DTOs de la importacion (G14) para las pruebas. Datos ficticios. */
export const importId = "00000000-0000-4000-8000-000000000a14";

const ZERO: ImportSheetCounts = { total: 0, valid: 0, error: 0, skipped: 0, applied: 0 };

export function counts(over: Partial<ImportSheetCounts> = {}): ImportSheetCounts {
  return { ...ZERO, ...over };
}

export function importJob(
  sheets: Partial<Record<ImportSheet, Partial<ImportSheetCounts>>> = {},
  over: Partial<ImportJobDto> = {},
): ImportJobDto {
  const summary = {
    sheets: Object.fromEntries(
      IMPORT_SHEETS.map((sheet) => [sheet, counts(sheets[sheet])]),
    ) as ImportJobDto["summary"]["sheets"],
  };
  const all = Object.values(summary.sheets);
  return {
    id: importId,
    status: "validated",
    fileFormat: "xlsx",
    sizeBytes: 48_000,
    rowsTotal: all.reduce((s, c) => s + c.total, 0),
    rowsError: all.reduce((s, c) => s + c.error, 0),
    skipInvalidRows: false,
    summary,
    failureCode: null,
    expiresAt: "2026-12-06T15:00:00.000Z",
    createdAt: "2026-11-29T15:00:00.000Z",
    updatedAt: "2026-11-29T15:00:00.000Z",
    ...over,
  };
}

/** Una vista previa con errores en personas (2 de 12) y contratos (1 de 4); inmuebles bien. */
export function jobWithErrors(over: Partial<ImportJobDto> = {}): ImportJobDto {
  return importJob(
    {
      people: { total: 12, valid: 10, error: 2 },
      properties: { total: 6, valid: 6 },
      contracts: { total: 4, valid: 3, error: 1 },
    },
    over,
  );
}

export function cleanJob(over: Partial<ImportJobDto> = {}): ImportJobDto {
  return importJob({ people: { total: 5, valid: 5 }, properties: { total: 3, valid: 3 } }, over);
}

export function openingArs(over: Partial<OpeningBalanceDto> = {}): OpeningBalanceDto {
  return {
    currency: "ARS",
    thirdPartyCash: 150_000_00,
    ownCash: 20_000_00,
    lesseeReceivable: 80_000_00,
    ownerPayable: 120_000_00,
    deposits: 40_000_00,
    equity: 10_000_00,
    coverageSurplus: -10_000_00,
    warnings: ["OPENING_COVERAGE_DEFICIT"],
    ...over,
  };
}

export function preview(job: ImportJobDto, opening: OpeningBalanceDto[] = []): ImportPreviewDto {
  return { job, errorSample: [], opening };
}

export function errorRow(
  n: number,
  over: Partial<ImportRowDto> = {},
  errors: ImportRowDto["errors"] = [
    {
      field: "documentNumber",
      code: "INVALID_DOCUMENT",
      message: "El documento no es válido para su tipo",
    },
  ],
): ImportRowDto {
  return {
    id: `00000000-0000-4000-8000-0000000b${String(n).padStart(4, "0")}`,
    sheet: "people",
    rowNo: n,
    status: "error",
    errors,
    createdEntityType: null,
    createdEntityId: null,
    ...over,
  };
}

export function rowsPage(items: ImportRowDto[], over: Record<string, number> = {}) {
  return {
    items,
    page: 1,
    pageSize: 20,
    total: items.length,
    totalPages: 1,
    ...over,
  };
}
