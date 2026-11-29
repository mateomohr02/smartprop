import {
  ACTIVE_CONTRACTS_CSV_COLUMNS,
  CSV_BOM,
  CSV_NEWLINE,
  DELINQUENCY_CSV_COLUMNS,
  LEDGER_ACCOUNT_META,
  LEDGER_CSV_COLUMNS,
  LedgerExportAuditSchema,
  csvDataRow,
  csvHeader,
  ledgerCsvFileName,
  toCsv,
  type ActiveContractsReportDto,
  type ActiveContractsReportQuery,
  type DelinquencyReportDto,
  type DelinquencyReportQuery,
  type LedgerCsvQuery,
  type LedgerCsvRow,
} from "@smartprop/shared";
import type {
  LedgerExportRow,
  ReportsRepository,
} from "../../db/repositories/management/reports.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { notFound, validationError } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import {
  buildActiveContractsReport,
  buildDelinquencyRows,
  delinquencyTotals,
  orderDelinquency,
  pageOf,
} from "./management-reports.compute.js";

/**
 * Reportes de la gestion (D47, GM5-06; arquitectura «Gestion» §Reportes, FUN-31, SEC-32). Solo LECTURA del libro y de las cuotas:
 * ninguno escribe un asiento. El unico dato que se escribe es el `AuditLog` de la exportacion del libro.
 *
 *  - `delinquency` / `delinquencyCsv`: contratos con cuotas vencidas e impagas a una fecha (por defecto, hoy en el tenant).
 *  - `activeContracts` / `activeContractsCsv`: contratos `active` con titulares y alquiler vigente.
 *  - `exportLedger`: libro diario en CSV, en *streaming*: se lee por tandas (paginacion por clave) y cada tanda se escribe a la
 *    salida antes de pedir la siguiente; la memoria no depende del tamaño del rango.
 *
 * TODO CSV se arma solo con `toCsv`, `csvHeader` y `csvDataRow` de `packages/shared` (SEC-32: neutralizan formulas); este modulo
 * nunca concatena una celda a mano. La sesion que pide el libro es de `owner` o `admin` (D48 O-53: el libro nunca es del agente;
 * lo impone el registro de rutas).
 */

/** Movimientos que se leen y se escriben por vez en el libro diario. */
export const LEDGER_EXPORT_BATCH_SIZE = 1000;

/** Donde se escribe el CSV del libro: la respuesta HTTP en produccion, un arreglo en las pruebas. */
export interface LedgerCsvSink {
  /** Abre la respuesta (cabeceras de descarga). Se llama UNA vez, antes de la primera `write` y despues de leer la primera tanda. */
  begin(fileName: string): void;
  /** Escribe un trozo; resuelve cuando el receptor puede recibir mas (contrapresion). */
  write(chunk: string): Promise<void>;
  /** `true` si el cliente corto la conexion: no tiene sentido seguir leyendo. */
  isClosed(): boolean;
  /** Termina la respuesta. */
  end(): void;
}

export interface CsvDownload {
  fileName: string;
  /** Con la marca de orden de bytes UTF-8 delante (Excel abre mal los acentos sin ella). */
  body: string;
}

export interface LedgerExportActor {
  userId: string;
}

export interface LedgerExportResult {
  rows: number;
}

export interface ManagementReportsService {
  delinquency(ctx: TenancyContext, query: DelinquencyReportQuery): Promise<DelinquencyReportDto>;
  delinquencyCsv(
    ctx: TenancyContext,
    actor: LedgerExportActor,
    query: DelinquencyReportQuery,
  ): Promise<CsvDownload>;
  activeContracts(
    ctx: TenancyContext,
    query: ActiveContractsReportQuery,
  ): Promise<ActiveContractsReportDto>;
  activeContractsCsv(
    ctx: TenancyContext,
    actor: LedgerExportActor,
    query: ActiveContractsReportQuery,
  ): Promise<CsvDownload>;
  exportLedger(
    ctx: TenancyContext,
    actor: LedgerExportActor,
    query: LedgerCsvQuery,
    sink: LedgerCsvSink,
  ): Promise<LedgerExportResult>;
}

export interface ManagementReportsServiceDeps {
  repository: ReportsRepository;
  clock: Clock;
  /** Tamaño de la tanda del libro (por defecto `LEDGER_EXPORT_BATCH_SIZE`); las pruebas lo achican para recorrer varias. */
  ledgerBatchSize?: number;
  /** Escritura del `AuditLog` en la transaccion del request (por defecto `writeManagementAudit`); las pruebas unitarias la reemplazan. */
  audit?: typeof writeManagementAudit;
}

/** El nombre de la cuenta del plan y, si tiene, su sub-cuenta (persona, contrato o caja): «Propietario – a pagar · García». */
function accountLabel(row: LedgerExportRow): string {
  const name = LEDGER_ACCOUNT_META[row.accountCode].name;
  return row.subAccount === null || row.subAccount === "" ? name : `${name} · ${row.subAccount}`;
}

function toLedgerCsvRow(row: LedgerExportRow): LedgerCsvRow {
  return {
    occurredOn: row.occurredOn,
    transactionId: row.transactionId,
    lineNo: row.lineNo,
    kind: row.kind,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    accountCode: row.accountCode,
    accountLabel: accountLabel(row),
    currency: row.currency,
    direction: row.direction,
    amount: Number(row.amount),
    reversesTransactionId: row.reversesTransactionId,
    reasonCode: row.reasonCode,
  };
}

export function createManagementReportsService(
  deps: ManagementReportsServiceDeps,
): ManagementReportsService {
  const { repository, clock } = deps;
  const batchSize = deps.ledgerBatchSize ?? LEDGER_EXPORT_BATCH_SIZE;
  const audit = deps.audit ?? writeManagementAudit;

  /** «Hoy» del tenant: el dia local con su zona horaria y el reloj inyectado. */
  async function todayOf(ctx: TenancyContext): Promise<string> {
    const timezone = await repository.findTimezone(ctx);
    if (!timezone) throw notFound();
    return localDay(clock.now(), timezone);
  }

  /** Todas las filas de la morosidad (sin paginar), del mas atrasado al menos atrasado, con la fecha del reporte. */
  async function delinquencyRows(ctx: TenancyContext, query: DelinquencyReportQuery) {
    const today = await todayOf(ctx);
    const asOf = query.asOf ?? today;
    if (asOf > today) {
      throw validationError([
        { field: "asOf", message: "La fecha del reporte no puede ser futura" },
      ]);
    }
    const installments = await repository.listOverdueInstallments(
      ctx,
      asOf,
      query.currency ?? null,
    );
    const [lines, lastPayments] = await Promise.all([
      repository.listDebtLines(
        ctx,
        installments.map((row) => row.installmentId),
      ),
      repository.listLastPaymentDays(ctx, [...new Set(installments.map((row) => row.contractId))]),
    ]);
    const rows = buildDelinquencyRows({
      installments,
      lines,
      lastPayments,
      asOf,
      minDays: query.minDays,
    });
    return { asOf, rows };
  }

  async function activeContracts(
    ctx: TenancyContext,
    query: ActiveContractsReportQuery,
  ): Promise<ActiveContractsReportDto> {
    const asOf = await todayOf(ctx);
    const contracts = await repository.listActiveContracts(ctx, query.currency ?? null);
    const owners = await repository.listActiveContractOwners(
      ctx,
      contracts.map((row) => row.contractId),
    );
    return buildActiveContractsReport(asOf, query.currency ?? null, contracts, owners);
  }

  return {
    async delinquency(ctx, query) {
      const { asOf, rows } = await delinquencyRows(ctx, query);
      return {
        ...pageOf(orderDelinquency(rows, query.order), query.page, query.pageSize),
        asOf,
        minDays: query.minDays,
        currency: query.currency ?? null,
        totals: delinquencyTotals(rows),
      };
    },

    async delinquencyCsv(ctx, actor, query) {
      const { asOf, rows } = await delinquencyRows(ctx, query);
      // SEC-32: solo los filtros y la cantidad de filas (nunca nombres ni montos), en la transaccion del request.
      await audit({
        action: MANAGEMENT_AUDIT_ACTIONS.delinquencyExported,
        userId: actor.userId,
        entity: "Tenant",
        entityId: requireTenant(ctx),
        after: {
          asOf,
          minDays: query.minDays,
          currency: query.currency ?? null,
          rows: rows.length,
        },
      });
      return {
        fileName: "morosidad.csv",
        body: toCsv(DELINQUENCY_CSV_COLUMNS, orderDelinquency(rows, "desc"), { bom: true }),
      };
    },

    activeContracts,

    async activeContractsCsv(ctx, actor, query) {
      const report = await activeContracts(ctx, query);
      await audit({
        action: MANAGEMENT_AUDIT_ACTIONS.activeContractsExported,
        userId: actor.userId,
        entity: "Tenant",
        entityId: requireTenant(ctx),
        after: { currency: query.currency ?? null, rows: report.rows.length },
      });
      return {
        fileName: "contratos-vigentes.csv",
        body: toCsv(ACTIVE_CONTRACTS_CSV_COLUMNS, report.rows, { bom: true }),
      };
    },

    /**
     * Libro diario del rango (ya validado: hasta 366 dias). Lee la primera tanda ANTES de abrir la respuesta (un error de la base
     * sigue siendo un 500 normal). Antes de escribir la ULTIMA tanda deja el `AuditLog` (solo el rango y la cantidad de filas: ya
     * se conoce el total) y recien despues cierra la respuesta, que es cuando se confirma la transaccion del request. Si el
     * cliente corta la conexion, se deja de leer y la transaccion se revierte (sin `AuditLog`: no se completo la descarga).
     */
    async exportLedger(ctx, actor, query, sink) {
      const range = { from: query.from, to: query.to };
      let page = await repository.listLedgerRows(ctx, range, null, batchSize);
      let total = 0;
      let started = false;
      for (;;) {
        const isLast = page.rows.length < batchSize;
        if (isLast) {
          // Solo el rango y la cantidad de filas: nunca un nombre, un monto ni un asiento (SEC-32).
          const after = LedgerExportAuditSchema.parse({
            from: query.from,
            to: query.to,
            rows: total + page.rows.length,
          });
          await audit({
            action: MANAGEMENT_AUDIT_ACTIONS.ledgerExported,
            userId: actor.userId,
            entity: "Tenant",
            entityId: requireTenant(ctx),
            after,
          });
        }
        if (!started) {
          sink.begin(ledgerCsvFileName(query.from, query.to));
          started = true;
          await sink.write(`${CSV_BOM}${csvHeader(LEDGER_CSV_COLUMNS)}${CSV_NEWLINE}`);
        }
        if (page.rows.length > 0) {
          await sink.write(
            page.rows
              .map((row) => `${csvDataRow(LEDGER_CSV_COLUMNS, toLedgerCsvRow(row))}${CSV_NEWLINE}`)
              .join(""),
          );
        }
        total += page.rows.length;
        if (isLast) break;
        if (sink.isClosed()) return { rows: total };
        page = await repository.listLedgerRows(ctx, range, page.next, batchSize);
      }
      sink.end();
      return { rows: total };
    },
  };
}

function requireTenant(ctx: TenancyContext): string {
  if (!ctx.tenantId) throw notFound();
  return ctx.tenantId;
}
