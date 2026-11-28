import {
  DELINQUENCY_MAX_MIN_DAYS,
  LedgerCsvQuerySchema,
  ManagementCurrencySchema,
  isLocalDay,
  ledgerCsvFileName,
  type ManagementCurrency,
} from "@smartprop/shared";
import { BASE_PATH } from "@/config/routes";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { DOWNLOAD_NOTICES, type DownloadNotice, type ReportKey } from "../messages";

/** Rutas de G13 (sin basePath, salvo la descarga, que es un enlace comun y no pasa por `next/link`). */
export const REPORTS_ROUTE = `${MANAGEMENT_ROUTES.home}/reportes`;
export const REPORTS_DOWNLOAD_ROUTE = `${REPORTS_ROUTE}/descargar`;

const REPORT_KEYS: readonly ReportKey[] = ["morosidad", "contratos", "libro"];
const DEFAULT_MIN_DAYS = 1;
const MAX_PAGE = 100_000;

type RawSearch = Record<string, string | string[] | undefined>;

/** Filtros de los reportes tal como viajan en la URL (`reporte`, `moneda`, `fecha`, `dias`, `pagina`, `desde`, `hasta`). */
export interface ReportSearch {
  report: ReportKey;
  currency: ManagementCurrency | "";
  asOf: string;
  minDays: number;
  page: number;
  from: string;
  to: string;
  notice: DownloadNotice | null;
}

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: lo que no es valido se ignora y vuelve al valor por defecto. */
export function parseReportSearch(raw: RawSearch): ReportSearch {
  const report = REPORT_KEYS.find((key) => key === first(raw.reporte)) ?? "morosidad";
  const currency = ManagementCurrencySchema.safeParse(first(raw.moneda));
  const days = first(raw.dias);
  const minDays = /^\d{1,4}$/.test(days) ? Number(days) : DEFAULT_MIN_DAYS;
  const page = Number(first(raw.pagina));
  const asOf = first(raw.fecha);
  const from = first(raw.desde);
  const to = first(raw.hasta);
  const notice = DOWNLOAD_NOTICES.find((key) => key === first(raw.aviso)) ?? null;
  return {
    report,
    currency: currency.success ? currency.data : "",
    asOf: isLocalDay(asOf) ? asOf : "",
    minDays: minDays <= DELINQUENCY_MAX_MIN_DAYS ? minDays : DEFAULT_MIN_DAYS,
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
    from: isLocalDay(from) ? from : "",
    to: isLocalDay(to) ? to : "",
    notice,
  };
}

/** Parametros de la URL de cada reporte; solo los que no son el valor por defecto. */
function reportParams(search: ReportSearch): URLSearchParams {
  const params = new URLSearchParams();
  params.set("reporte", search.report);
  if (search.report === "libro") {
    if (search.from) params.set("desde", search.from);
    if (search.to) params.set("hasta", search.to);
    return params;
  }
  if (search.currency) params.set("moneda", search.currency);
  if (search.report === "morosidad") {
    if (search.asOf) params.set("fecha", search.asOf);
    if (search.minDays !== DEFAULT_MIN_DAYS) params.set("dias", String(search.minDays));
  }
  return params;
}

/** Enlace a la pantalla con ese estado de filtros (sin basePath: lo agrega `next/link`). */
export function reportHref(
  search: ReportSearch,
  options: { page?: number; notice?: DownloadNotice } = {},
): string {
  const params = reportParams(search);
  if (search.report === "morosidad" && options.page && options.page > 1) {
    params.set("pagina", String(options.page));
  }
  if (options.notice) params.set("aviso", options.notice);
  return `${REPORTS_ROUTE}?${params.toString()}`;
}

/** Enlace de descarga del CSV de un reporte con los filtros actuales (enlace comun: lleva el basePath). */
export function downloadHref(search: ReportSearch): string {
  return `${BASE_PATH}${REPORTS_DOWNLOAD_ROUTE}?${reportParams(search).toString()}`;
}

/** Consulta a la API del reporte en JSON (paginado). */
export function apiReportQuery(search: ReportSearch): string {
  const params = new URLSearchParams();
  if (search.report === "morosidad") {
    if (search.asOf) params.set("asOf", search.asOf);
    if (search.minDays !== DEFAULT_MIN_DAYS) params.set("minDays", String(search.minDays));
    if (search.page > 1) params.set("page", String(search.page));
  }
  if (search.currency) params.set("currency", search.currency);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Endpoint y nombre del archivo del CSV de un reporte, o `null` si el rango del libro no es valido (422 en la API). */
export function csvTarget(search: ReportSearch): { endpoint: string; fileName: string } | null {
  if (search.report === "libro") {
    if (ledgerRangeProblem(search.from, search.to) !== null) return null;
    return {
      endpoint: `/management/reports/ledger.csv?from=${search.from}&to=${search.to}`,
      fileName: ledgerCsvFileName(search.from, search.to),
    };
  }
  const params = new URLSearchParams(apiReportQuery({ ...search, page: 1 }).replace(/^\?/, ""));
  params.set("format", "csv");
  const endpoint =
    search.report === "morosidad"
      ? "/management/reports/delinquency"
      : "/management/reports/active-contracts";
  return {
    endpoint: `${endpoint}?${params.toString()}`,
    fileName: search.report === "morosidad" ? "morosidad.csv" : "contratos-vigentes.csv",
  };
}

/**
 * Problema del rango del libro diario, con el texto del schema compartido (el mismo que valida la API: hasta 366 dias
 * y «desde» no posterior a «hasta»). `null` si el rango es valido.
 */
export function ledgerRangeProblem(from: string, to: string): string | null {
  if (from === "" || to === "") return "missing";
  const result = LedgerCsvQuerySchema.safeParse({ from, to });
  return result.success ? null : (result.error.issues[0]?.message ?? "invalid");
}
