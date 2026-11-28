import { ADJUSTMENT_STATUSES, type AdjustmentStatus } from "@smartprop/shared";
import { z } from "zod";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

/** Filtros de G7 tal como viajan en la URL. */
export interface AdjustmentFilters {
  status: AdjustmentStatus | "";
  /** Contrato (id): lo usa la pestaña «Ajustes» de la ficha. `""` si no hay. */
  contractId: string;
}

type RawSearch = Record<string, string | string[] | undefined>;

const MAX_PAGE = 1000;
const Uuid = z.uuid();

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: un valor invalido se ignora, no rompe la pantalla. */
export function parseAdjustmentSearch(raw: RawSearch): {
  filters: AdjustmentFilters;
  page: number;
} {
  const status = first(raw.estado);
  const contract = first(raw.contrato);
  const page = Number(first(raw.pagina));
  return {
    filters: {
      status: (ADJUSTMENT_STATUSES as readonly string[]).includes(status)
        ? (status as AdjustmentStatus)
        : "",
      contractId: Uuid.safeParse(contract).success ? contract : "",
    },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

export function apiAdjustmentQuery(filters: AdjustmentFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.contractId) params.set("contractId", filters.contractId);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function adjustmentListHref(filters: AdjustmentFilters, page = 1): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("estado", filters.status);
  if (filters.contractId) params.set("contrato", filters.contractId);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${MANAGEMENT_ROUTES.adjustments}${text ? `?${text}` : ""}`;
}
