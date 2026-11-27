import { LEASE_STATUSES, type LeaseStatus } from "@smartprop/shared";
import { LEASES_PATH } from "./paths";

/** Filtros de G4 tal como viajan en la URL (se pueden compartir y volver con «atras»). */
export interface LeaseFilters {
  q: string;
  status: LeaseStatus | "";
}

type RawSearch = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

const MAX_QUERY = 80;
const MAX_PAGE = 1000;

/** `searchParams` -> filtros y pagina. La URL es entrada no confiable: un valor invalido se ignora, no rompe la pantalla. */
export function parseLeaseSearch(raw: RawSearch): { filters: LeaseFilters; page: number } {
  const q = first(raw.q);
  const status = first(raw.estado);
  const page = Number(first(raw.pagina));
  return {
    filters: {
      q: q.length > 0 && q.length <= MAX_QUERY ? q : "",
      status: (LEASE_STATUSES as readonly string[]).includes(status) ? (status as LeaseStatus) : "",
    },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

export function hasLeaseFilters(filters: LeaseFilters): boolean {
  return filters.q !== "" || filters.status !== "";
}

/** Query de la API (`GET /management/contracts?...`). */
export function apiLeaseQuery(filters: LeaseFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Query de la URL del panel. */
export function leaseListHref(filters: LeaseFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("estado", filters.status);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${LEASES_PATH}${text ? `?${text}` : ""}`;
}
