import {
  ALERT_SEVERITIES,
  ALERT_STATUSES,
  ALERT_TYPES,
  type AlertSeverity,
  type AlertStatus,
  type AlertType,
} from "@smartprop/shared";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** Filtros de G12 tal como viajan en la URL. Sin `estado`, la bandeja muestra las abiertas. */
export interface AlertFilters {
  status: AlertStatus;
  severity: AlertSeverity | "";
  type: AlertType | "";
}

type RawSearch = Record<string, string | string[] | undefined>;

const MAX_PAGE = 1000;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

function oneOf<T extends string>(options: readonly T[], value: string): T | "" {
  return (options as readonly string[]).includes(value) ? (value as T) : "";
}

/** La URL es entrada no confiable: un valor invalido se ignora. */
export function parseAlertSearch(raw: RawSearch): { filters: AlertFilters; page: number } {
  const page = Number(first(raw.pagina));
  return {
    filters: {
      status: oneOf(ALERT_STATUSES, first(raw.estado)) || "open",
      severity: oneOf(ALERT_SEVERITIES, first(raw.gravedad)),
      type: oneOf(ALERT_TYPES, first(raw.tipo)),
    },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

export function hasAlertFilters(filters: AlertFilters): boolean {
  return filters.status !== "open" || filters.severity !== "" || filters.type !== "";
}

export function apiAlertQuery(filters: AlertFilters, page: number): string {
  const params = new URLSearchParams({ status: filters.status });
  if (filters.severity) params.set("severity", filters.severity);
  if (filters.type) params.set("type", filters.type);
  if (page > 1) params.set("page", String(page));
  return `?${params.toString()}`;
}

export function alertListHref(filters: AlertFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.status !== "open") params.set("estado", filters.status);
  if (filters.severity) params.set("gravedad", filters.severity);
  if (filters.type) params.set("tipo", filters.type);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${MANAGEMENT_ROUTES.alerts}${text ? `?${text}` : ""}`;
}
