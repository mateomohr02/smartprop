import { isLocalDay } from "@smartprop/shared";
import { cashAccountPath } from "@/modules/management/shared/routes";

/** Filtros de los movimientos de una caja tal como viajan en la URL (`desde`, `hasta`, `pagina`). */
export interface MovementFilters {
  from: string;
  to: string;
}

type RawSearch = Record<string, string | string[] | undefined>;

const MAX_PAGE = 100_000;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: una fecha invalida se ignora; un rango al reves se avisa y no se aplica. */
export function parseMovementSearch(raw: RawSearch): {
  filters: MovementFilters;
  page: number;
  rangeInvalid: boolean;
} {
  const from = isLocalDay(first(raw.desde)) ? first(raw.desde) : "";
  const to = isLocalDay(first(raw.hasta)) ? first(raw.hasta) : "";
  const page = Number(first(raw.pagina));
  const rangeInvalid = from !== "" && to !== "" && from > to;
  return {
    filters: rangeInvalid ? { from: "", to: "" } : { from, to },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
    rangeInvalid,
  };
}

export function apiMovementQuery(filters: MovementFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function movementListHref(accountId: string, filters: MovementFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.from) params.set("desde", filters.from);
  if (filters.to) params.set("hasta", filters.to);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${cashAccountPath(accountId)}${text ? `?${text}` : ""}`;
}
