import { isLocalDay, MANAGEMENT_CURRENCIES, type ManagementCurrency } from "@smartprop/shared";
import { lesseeStatementPath, ownerStatementPath } from "@/modules/management/shared/routes";

/** Filtros de una cuenta corriente tal como viajan en la URL (`desde`, `hasta` y, en la del propietario, `moneda`). */
export interface StatementFilters {
  from: string;
  to: string;
  currency: ManagementCurrency;
}

type RawSearch = Record<string, string | string[] | undefined>;

export const DEFAULT_STATEMENT_CURRENCY: ManagementCurrency = "ARS";

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: un valor invalido se ignora; un rango al reves se avisa y no se aplica. */
export function parseStatementSearch(raw: RawSearch): {
  filters: StatementFilters;
  rangeInvalid: boolean;
} {
  const from = isLocalDay(first(raw.desde)) ? first(raw.desde) : "";
  const to = isLocalDay(first(raw.hasta)) ? first(raw.hasta) : "";
  const currency = first(raw.moneda);
  const rangeInvalid = from !== "" && to !== "" && from > to;
  return {
    filters: {
      from: rangeInvalid ? "" : from,
      to: rangeInvalid ? "" : to,
      currency: (MANAGEMENT_CURRENCIES as readonly string[]).includes(currency)
        ? (currency as ManagementCurrency)
        : DEFAULT_STATEMENT_CURRENCY,
    },
    rangeInvalid,
  };
}

/** Query de la API. `currency` solo viaja en la del propietario (la del inquilino la define su contrato). */
export function apiStatementQuery(filters: StatementFilters, withCurrency: boolean): string {
  const params = new URLSearchParams();
  if (withCurrency) params.set("currency", filters.currency);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  const text = params.toString();
  return text ? `?${text}` : "";
}

function pageQuery(filters: StatementFilters, withCurrency: boolean): string {
  const params = new URLSearchParams();
  if (withCurrency && filters.currency !== DEFAULT_STATEMENT_CURRENCY) {
    params.set("moneda", filters.currency);
  }
  if (filters.from) params.set("desde", filters.from);
  if (filters.to) params.set("hasta", filters.to);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function lesseeStatementHref(contractId: string, filters: StatementFilters): string {
  return `${lesseeStatementPath(contractId)}${pageQuery(filters, false)}`;
}

export function ownerStatementHref(personId: string, filters: StatementFilters): string {
  return `${ownerStatementPath(personId)}${pageQuery(filters, true)}`;
}
