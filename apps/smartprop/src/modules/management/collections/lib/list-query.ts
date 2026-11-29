import { LEASE_PAYMENT_STATUSES, type LeasePaymentStatus } from "@smartprop/shared";
import { COLLECTIONS_PATH, leasePaymentsPath } from "./paths";

/** Filtros de la lista de cobros, tal como viajan en la URL. */
export interface PaymentFilters {
  status: LeasePaymentStatus | "";
}

type RawSearch = Record<string, string | string[] | undefined>;

const MAX_PAGE = 1000;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: un valor invalido se ignora. */
export function parsePaymentSearch(raw: RawSearch): { filters: PaymentFilters; page: number } {
  const status = first(raw.estado);
  const page = Number(first(raw.pagina));
  return {
    filters: {
      status: (LEASE_PAYMENT_STATUSES as readonly string[]).includes(status)
        ? (status as LeasePaymentStatus)
        : "",
    },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/** Query de la API para `GET /management/payments`. */
export function apiPaymentQuery(
  filters: PaymentFilters,
  page: number,
  contractId?: string,
): string {
  const params = new URLSearchParams();
  if (contractId) params.set("contractId", contractId);
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** URL del panel de la lista de cobros (global o de un contrato). */
export function paymentListHref(filters: PaymentFilters, page = 1, leaseId?: string): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("estado", filters.status);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  const base = leaseId ? leasePaymentsPath(leaseId) : COLLECTIONS_PATH;
  return `${base}${text ? `?${text}` : ""}`;
}
