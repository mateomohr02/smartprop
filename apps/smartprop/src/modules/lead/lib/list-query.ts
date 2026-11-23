import {
  LEAD_ASSIGNEE_FILTERS,
  leadTable,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LeadListQuerySchema,
  type LeadListQuery,
  type LeadSource,
  type LeadStatus,
} from "@smartprop/shared";

/** Filtros de P4 tal como viajan en la URL (se pueden compartir y volver con "atras"). */
export interface LeadFilters {
  q: string;
  status: LeadStatus | "";
  source: LeadSource | "";
  /** `me`, `unassigned` o el id de un usuario. */
  assignee: string;
  /** Dias `AAAA-MM-DD` en la zona horaria de la inmobiliaria. */
  from: string;
  to: string;
  listingId: string;
  unseen: boolean;
  /** D40: orden y filtros por columna en el formato canonico de la URL. */
  table?: string;
}

export interface ParsedLeadSearch {
  filters: LeadFilters;
  page: number;
  query: LeadListQuery;
  /** `desde` posterior a `hasta`: se descartan ambos y la pantalla lo avisa. */
  invalidRange: boolean;
}

type RawSearch = Record<string, string | string[] | undefined>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

const EMPTY: LeadFilters = {
  q: "",
  status: "",
  source: "",
  assignee: "",
  from: "",
  to: "",
  listingId: "",
  unseen: false,
};

/**
 * `searchParams` -> filtros + consulta validada con el schema compartido. La URL es entrada no confiable: un
 * valor invalido se ignora (no rompe la pantalla) y los filtros vacios que manda un formulario GET se descartan.
 */
export function parseLeadSearch(raw: RawSearch): ParsedLeadSearch {
  const filters: LeadFilters = { ...EMPTY };
  const input: Record<string, string> = {};

  const q = first(raw.q);
  if (q !== "" && q.length <= 80) {
    filters.q = q;
    input.q = q;
  }
  const status = first(raw.estado);
  if ((LEAD_STATUSES as readonly string[]).includes(status)) {
    filters.status = status as LeadStatus;
    input.status = status;
  }
  const source = first(raw.origen);
  if ((LEAD_SOURCES as readonly string[]).includes(source)) {
    filters.source = source as LeadSource;
    input.source = source;
  }
  const assignee = first(raw.asignado);
  if ((LEAD_ASSIGNEE_FILTERS as readonly string[]).includes(assignee) || UUID.test(assignee)) {
    filters.assignee = assignee;
    input.assignee = assignee;
  }
  const listingId = first(raw.publicacion);
  if (UUID.test(listingId)) {
    filters.listingId = listingId;
    input.listingId = listingId;
  }
  if (first(raw.nuevos) === "1") {
    filters.unseen = true;
    input.unseen = "true";
  }
  const from = first(raw.desde);
  const to = first(raw.hasta);
  let invalidRange = false;
  const validDay = (day: string) =>
    DAY.test(day) && LeadListQuerySchema.safeParse({ from: day }).success;
  if (validDay(from)) filters.from = from;
  if (validDay(to)) filters.to = to;
  if (filters.from !== "" && filters.to !== "" && filters.from > filters.to) {
    invalidRange = true;
    filters.from = "";
    filters.to = "";
  }
  if (filters.from) input.from = filters.from;
  if (filters.to) input.to = filters.to;
  const page = first(raw.pagina);
  if (/^\d{1,6}$/.test(page) && Number(page) >= 1) input.page = page;

  // D40: el estado de la tabla se suma al de los filtros de arriba; si el conjunto no es valido se descarta entero.
  const tableQs = leadTable.serialize(leadTable.parseSearch(raw));
  const withTable = LeadListQuerySchema.safeParse({
    ...input,
    ...Object.fromEntries(new URLSearchParams(tableQs)),
  });
  if (withTable.success) filters.table = tableQs;
  const parsed = withTable.success ? withTable : LeadListQuerySchema.safeParse(input);
  const query = parsed.success ? parsed.data : LeadListQuerySchema.parse({});
  return {
    filters: parsed.success ? filters : { ...EMPTY },
    page: query.page,
    query,
    invalidRange,
  };
}

/** Cadena de consulta de `GET /leads` a partir de la consulta validada (solo lo que no es el default). */
export function apiLeadQuery(query: LeadListQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status) params.set("status", query.status);
  if (query.source) params.set("source", query.source);
  if (query.assignee) params.set("assignee", query.assignee);
  if (query.listingId) params.set("listingId", query.listingId);
  if (query.unseen) params.set("unseen", "true");
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.page > 1) params.set("page", String(query.page));
  for (const [key, value] of new URLSearchParams(leadTable.serialize(query)))
    params.set(key, value);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/** Enlace de P4 con los filtros y la pagina pedidos. */
export function leadsHref(filters: Partial<LeadFilters>, page = 1): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("estado", filters.status);
  if (filters.source) params.set("origen", filters.source);
  if (filters.assignee) params.set("asignado", filters.assignee);
  if (filters.listingId) params.set("publicacion", filters.listingId);
  if (filters.unseen) params.set("nuevos", "1");
  if (filters.from) params.set("desde", filters.from);
  if (filters.to) params.set("hasta", filters.to);
  for (const [key, value] of new URLSearchParams(filters.table ?? "")) params.set(key, value);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

export function hasLeadFilters(filters: LeadFilters): boolean {
  return Object.values(filters).some(
    (value) => value !== "" && value !== false && value !== undefined,
  );
}
