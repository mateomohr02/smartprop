import {
  LISTING_OPERATIONS,
  LISTING_STATUSES,
  ListingListQuerySchema,
  type ListingListQuery,
  type ListingOperation,
  type ListingStatus,
} from "@smartprop/shared";

/** Filtros de P2 tal como viajan en la URL (se pueden compartir y volver con "atras"). */
export interface ListFilters {
  q: string;
  status: ListingStatus | "";
  operation: ListingOperation | "";
  propertyTypeId: string;
}

export interface ParsedListSearch {
  filters: ListFilters;
  page: number;
  /** Consulta ya validada con el schema compartido (misma que valida la API). */
  query: ListingListQuery;
}

type RawSearch = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/**
 * `searchParams` -> filtros + consulta validada. La URL es entrada no confiable: un valor invalido se ignora
 * (no rompe la pantalla) y los filtros vacios que manda un formulario GET ("status=") se descartan.
 */
export function parseListSearch(raw: RawSearch): ParsedListSearch {
  const candidate = {
    q: first(raw.q),
    status: first(raw.status),
    operation: first(raw.operation),
    propertyTypeId: first(raw.tipo),
    page: first(raw.pagina),
  };
  const filters: ListFilters = { q: "", status: "", operation: "", propertyTypeId: "" };
  const input: Record<string, string> = {};

  if (candidate.q !== "" && candidate.q.length <= 80) {
    filters.q = candidate.q;
    input.q = candidate.q;
  }
  if ((LISTING_STATUSES as readonly string[]).includes(candidate.status)) {
    filters.status = candidate.status as ListingStatus;
    input.status = candidate.status;
  }
  if ((LISTING_OPERATIONS as readonly string[]).includes(candidate.operation)) {
    filters.operation = candidate.operation as ListingOperation;
    input.operation = candidate.operation;
  }
  if (/^[0-9a-f-]{36}$/i.test(candidate.propertyTypeId)) {
    filters.propertyTypeId = candidate.propertyTypeId;
    input.propertyTypeId = candidate.propertyTypeId;
  }
  if (/^\d{1,6}$/.test(candidate.page) && Number(candidate.page) >= 1) input.page = candidate.page;

  const parsed = ListingListQuerySchema.safeParse(input);
  // Todo lo que no paso el filtro de arriba ya se descarto: el schema solo puede rechazar el UUID mal formado.
  const query = parsed.success ? parsed.data : ListingListQuerySchema.parse({});
  return {
    filters: parsed.success ? filters : { ...filters, propertyTypeId: "" },
    page: query.page,
    query,
  };
}

/** Cadena de consulta de `GET /listings` a partir de la consulta validada (solo lo que no es el default). */
export function apiListQuery(query: ListingListQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status) params.set("status", query.status);
  if (query.operation) params.set("operation", query.operation);
  if (query.propertyTypeId) params.set("propertyTypeId", query.propertyTypeId);
  if (query.page > 1) params.set("page", String(query.page));
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/** Enlace de P2 con los filtros y la pagina pedidos. */
export function listHref(filters: ListFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.operation) params.set("operation", filters.operation);
  if (filters.propertyTypeId) params.set("tipo", filters.propertyTypeId);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

export function hasFilters(filters: ListFilters): boolean {
  return Object.values(filters).some((value) => value !== "");
}
