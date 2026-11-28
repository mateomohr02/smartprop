import { SETTLEMENT_STATUSES, type SettlementStatus } from "@smartprop/shared";
import { z } from "zod";
import { SETTLEMENTS_PATH } from "./paths";

/** Filtros de la lista de liquidaciones, tal como viajan en la URL. */
export interface SettlementFilters {
  status: SettlementStatus | "";
  ownerPersonId: string;
}

type RawSearch = Record<string, string | string[] | undefined>;

const MAX_PAGE = 1000;
const Id = z.uuid();

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: un valor inválido se ignora. */
export function parseSettlementSearch(raw: RawSearch): {
  filters: SettlementFilters;
  page: number;
} {
  const status = first(raw.estado);
  const owner = first(raw.propietario);
  const page = Number(first(raw.pagina));
  return {
    filters: {
      status: (SETTLEMENT_STATUSES as readonly string[]).includes(status)
        ? (status as SettlementStatus)
        : "",
      ownerPersonId: Id.safeParse(owner).success ? owner : "",
    },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/** Query de la API para `GET /management/settlements`. */
export function apiSettlementQuery(filters: SettlementFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.ownerPersonId) params.set("ownerPersonId", filters.ownerPersonId);
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** URL del panel de la lista. */
export function settlementListHref(filters: SettlementFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.ownerPersonId) params.set("propietario", filters.ownerPersonId);
  if (filters.status) params.set("estado", filters.status);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${SETTLEMENTS_PATH}${text ? `?${text}` : ""}`;
}
