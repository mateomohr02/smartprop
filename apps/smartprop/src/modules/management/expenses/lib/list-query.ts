import { EXPENSE_STATUSES, type ExpenseStatus } from "@smartprop/shared";
import { z } from "zod";
import { EXPENSES_PATH } from "./paths";

/**
 * Filtros de la lista de gastos tal como viajan en la URL: `estado` (chip) y, para llegar desde otras pantallas,
 * `inmueble`, `proveedor` y `contrato` (ids). La URL es entrada no confiable: un valor invalido se ignora.
 */
export interface ExpenseFilters {
  status: ExpenseStatus | "";
  propertyId: string;
  supplierId: string;
  contractId: string;
}

export const NO_EXPENSE_FILTERS: ExpenseFilters = {
  status: "",
  propertyId: "",
  supplierId: "",
  contractId: "",
};

type RawSearch = Record<string, string | string[] | undefined>;

const MAX_PAGE = 1000;
const Id = z.uuid();

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

function idOf(value: string | string[] | undefined): string {
  const text = first(value);
  return Id.safeParse(text).success ? text : "";
}

export function parseExpenseSearch(raw: RawSearch): { filters: ExpenseFilters; page: number } {
  const status = first(raw.estado);
  const page = Number(first(raw.pagina));
  return {
    filters: {
      status: (EXPENSE_STATUSES as readonly string[]).includes(status)
        ? (status as ExpenseStatus)
        : "",
      propertyId: idOf(raw.inmueble),
      supplierId: idOf(raw.proveedor),
      contractId: idOf(raw.contrato),
    },
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  };
}

/** Query de la API para `GET /management/expenses`. */
export function apiExpenseQuery(filters: ExpenseFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.propertyId) params.set("propertyId", filters.propertyId);
  if (filters.contractId) params.set("contractId", filters.contractId);
  if (filters.supplierId) params.set("supplierId", filters.supplierId);
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** URL del panel de la lista de gastos con sus filtros. */
export function expenseListHref(filters: Partial<ExpenseFilters>, page = 1): string {
  const params = new URLSearchParams();
  if (filters.status) params.set("estado", filters.status);
  if (filters.propertyId) params.set("inmueble", filters.propertyId);
  if (filters.supplierId) params.set("proveedor", filters.supplierId);
  if (filters.contractId) params.set("contrato", filters.contractId);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${EXPENSES_PATH}${text ? `?${text}` : ""}`;
}
