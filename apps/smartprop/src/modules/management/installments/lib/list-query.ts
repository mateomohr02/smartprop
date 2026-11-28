import { INSTALLMENT_STATUSES, type InstallmentStatus } from "@smartprop/shared";
import { leaseInstallmentsPath } from "@/modules/management/shared/routes";

/** Filtros de la lista de cuotas de un contrato, tal como viajan en la URL. */
export interface InstallmentFilters {
  status: InstallmentStatus | "";
}

type RawSearch = Record<string, string | string[] | undefined>;

const MAX_PAGE = 1000;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: un valor invalido se ignora. */
export function parseInstallmentSearch(raw: RawSearch): {
  filters: InstallmentFilters;
  page: number;
} {
  const status = first(raw.estado);
  const page = Number(first(raw.pagina));
  return {
    filters: {
      status: (INSTALLMENT_STATUSES as readonly string[]).includes(status)
        ? (status as InstallmentStatus)
        : "",
    },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/** Query de la API para las cuotas de un contrato. */
export function apiInstallmentQuery(
  leaseId: string,
  filters: InstallmentFilters,
  page: number,
): string {
  const params = new URLSearchParams({ contractId: leaseId });
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  return `?${params.toString()}`;
}

/** URL del panel de la lista de cuotas de un contrato. */
export function installmentListHref(
  leaseId: string,
  filters: InstallmentFilters,
  page = 1,
): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("estado", filters.status);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${leaseInstallmentsPath(leaseId)}${text ? `?${text}` : ""}`;
}
