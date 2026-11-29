import { z } from "zod";
import { paginationShape } from "../../common/pagination.schema.js";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { ReportFormatSchema } from "../../enums/management/report.enums.js";
import { LocalDaySchema, localDaysBetween } from "../common/local-day.js";

/**
 * Entradas de los reportes (I14, FUN-31; arquitectura «Gestión»). Solo lectura: ninguna escribe en el libro.
 * `format=csv` devuelve el mismo reporte como `text/csv` (sin paginar); el libro diario existe solo en CSV.
 */

/** Tope de días del rango del libro diario: más largo es 422. */
export const LEDGER_CSV_MAX_RANGE_DAYS = 366;
/** Exportaciones del libro diario por hora y por tenant (SEC-32): la sexta responde 429 `RATE_LIMITED`. */
export const LEDGER_CSV_EXPORTS_PER_HOUR = 5;
/** Acción de `AuditLog` de cada exportación del libro: `entityId` = tenant, `after` = `LedgerExportAuditSchema`. */
export const LEDGER_EXPORT_AUDIT_ACTION = "management.ledger.exported";
/** Máximo de días de atraso que acepta el filtro de la morosidad (diez años). */
export const DELINQUENCY_MAX_MIN_DAYS = 3650;

/**
 * `GET /reports/delinquency?asOf&minDays&currency&page&format=json|csv`: contratos con cuotas vencidas e impagas
 * a una fecha (por defecto, hoy en el tenant). `minDays` filtra por días de atraso de la cuota más vieja
 * (por defecto 1: todo lo vencido). `page`, `pageSize` y `order` valen solo para `json`.
 */
export const DelinquencyReportQuerySchema = z.object({
  asOf: LocalDaySchema.optional(),
  minDays: z.coerce
    .number("Los días de atraso deben ser un número")
    .int("Los días de atraso deben ser un entero")
    .min(0, "Los días de atraso no pueden ser negativos")
    .max(
      DELINQUENCY_MAX_MIN_DAYS,
      `Los días de atraso no pueden superar ${DELINQUENCY_MAX_MIN_DAYS}`,
    )
    .default(1),
  currency: ManagementCurrencySchema.optional(),
  format: ReportFormatSchema.default("json"),
  ...paginationShape,
});
export type DelinquencyReportQuery = z.infer<typeof DelinquencyReportQuerySchema>;

/** `GET /reports/active-contracts?currency&format=json|csv`: contratos vigentes hoy. Sin paginar. */
export const ActiveContractsReportQuerySchema = z.object({
  currency: ManagementCurrencySchema.optional(),
  format: ReportFormatSchema.default("json"),
});
export type ActiveContractsReportQuery = z.infer<typeof ActiveContractsReportQuerySchema>;

/**
 * `GET /reports/ledger.csv?from&to`: libro diario para el contador. Rango **obligatorio** de hasta
 * `LEDGER_CSV_MAX_RANGE_DAYS` días (422 si es más largo o va al revés). Tope de `LEDGER_CSV_EXPORTS_PER_HOUR` por
 * hora y tenant; cada exportación deja `AuditLog` `management.ledger.exported` con el rango y la cantidad de filas.
 */
export const LedgerCsvQuerySchema = z
  .object({
    from: LocalDaySchema,
    to: LocalDaySchema,
  })
  .superRefine((v, ctx) => {
    // Si alguna fecha no existe, ya falló su propio campo.
    if (!LocalDaySchema.safeParse(v.from).success || !LocalDaySchema.safeParse(v.to).success)
      return;
    const days = localDaysBetween(v.from, v.to) + 1;
    if (days < 1) {
      ctx.addIssue({
        code: "custom",
        path: ["from"],
        message: "La fecha «desde» no puede ser posterior a «hasta»",
      });
    } else if (days > LEDGER_CSV_MAX_RANGE_DAYS) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: `El rango no puede superar los ${LEDGER_CSV_MAX_RANGE_DAYS} días`,
      });
    }
  });
export type LedgerCsvQuery = z.infer<typeof LedgerCsvQuerySchema>;

/** `AuditLog` de una exportación del libro: **solo el rango y la cantidad de filas**, sin datos personales. */
export const LedgerExportAuditSchema = z.strictObject({
  from: LocalDaySchema,
  to: LocalDaySchema,
  rows: z.number().int().min(0),
});
export type LedgerExportAudit = z.infer<typeof LedgerExportAuditSchema>;

/** Nombre del archivo descargado: `libro-diario-2026-09-01_2026-09-30.csv` (fechas validadas, sin texto libre). */
export function ledgerCsvFileName(from: string, to: string): string {
  return `libro-diario-${LocalDaySchema.parse(from)}_${LocalDaySchema.parse(to)}.csv`;
}
