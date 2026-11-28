import { z } from "zod";

/** Formato de un reporte (`format=json|csv`). El libro diario solo existe en CSV (`/reports/ledger.csv`). */
export const REPORT_FORMATS = ["json", "csv"] as const;
export const ReportFormatSchema = z.enum(REPORT_FORMATS, "El formato del reporte no es válido");
export type ReportFormat = z.infer<typeof ReportFormatSchema>;
