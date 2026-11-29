import {
  IMPORT_SHEETS,
  type ImportJobDto,
  type ImportSheet,
  type ImportSheetCounts,
} from "@smartprop/shared";

export interface SheetRow {
  sheet: ImportSheet;
  counts: ImportSheetCounts;
}

/** Las hojas que traen alguna fila, en el orden de la plantilla. Las vacias no se muestran. */
export function sheetsWithRows(job: ImportJobDto): SheetRow[] {
  return IMPORT_SHEETS.map((sheet) => ({ sheet, counts: job.summary.sheets[sheet] })).filter(
    (row) => row.counts.total > 0,
  );
}

/** Hojas con filas con error, para los filtros de la tabla de errores. */
export function sheetsWithErrors(job: ImportJobDto): SheetRow[] {
  return sheetsWithRows(job).filter((row) => row.counts.error > 0);
}

export interface ImportTotals {
  total: number;
  valid: number;
  error: number;
  skipped: number;
  applied: number;
}

export function totals(job: ImportJobDto): ImportTotals {
  const sum: ImportTotals = { total: 0, valid: 0, error: 0, skipped: 0, applied: 0 };
  for (const sheet of IMPORT_SHEETS) {
    const counts = job.summary.sheets[sheet];
    sum.total += counts.total;
    sum.valid += counts.valid;
    sum.error += counts.error;
    sum.skipped += counts.skipped;
    sum.applied += counts.applied;
  }
  return sum;
}

/** La importacion sigue en manos del worker: hay que preguntar de nuevo. */
export function isInProgress(job: ImportJobDto): boolean {
  return job.status === "confirmed" || job.status === "running";
}

export type { ImportSheet };
