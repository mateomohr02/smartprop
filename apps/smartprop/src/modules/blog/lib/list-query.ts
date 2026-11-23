import {
  LISTING_LOCALES,
  postTable,
  POST_STATUSES,
  PostListQuerySchema,
  type ListingLocale,
  type PostListQuery,
  type PostStatus,
} from "@smartprop/shared";

/** Filtros de la lista del blog tal como viajan en la URL (se comparten y el boton "atras" funciona). */
export interface PostFilters {
  q: string;
  status: PostStatus | "";
  locale: ListingLocale | "";
  /** D40: orden y filtros por columna en el formato canonico de la URL. */
  table?: string;
}

export interface ParsedPostSearch {
  filters: PostFilters;
  page: number;
  /** Consulta ya validada con el schema compartido (la misma que valida la API). */
  query: PostListQuery;
}

type RawSearch = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/**
 * `searchParams` -> filtros + consulta validada. La URL es entrada no confiable: un valor invalido se ignora
 * (no rompe la pantalla) y los filtros vacios que manda un formulario GET ("estado=") se descartan.
 */
export function parsePostSearch(raw: RawSearch): ParsedPostSearch {
  const candidate = {
    q: first(raw.q),
    status: first(raw.estado),
    locale: first(raw.idioma),
    page: first(raw.pagina),
  };
  const filters: PostFilters = { q: "", status: "", locale: "" };
  const input: Record<string, string> = {};

  if (candidate.q !== "" && candidate.q.length <= 80) {
    filters.q = candidate.q;
    input.q = candidate.q;
  }
  if ((POST_STATUSES as readonly string[]).includes(candidate.status)) {
    filters.status = candidate.status as PostStatus;
    input.status = candidate.status;
  }
  if ((LISTING_LOCALES as readonly string[]).includes(candidate.locale)) {
    filters.locale = candidate.locale as ListingLocale;
    input.locale = candidate.locale;
  }
  if (/^\d{1,4}$/.test(candidate.page) && Number(candidate.page) >= 1) input.page = candidate.page;

  // D40: el estado de la tabla se suma al de los filtros de arriba; si el conjunto no es valido se descarta entero.
  const tableQs = postTable.serialize(postTable.parseSearch(raw));
  const withTable = PostListQuerySchema.safeParse({
    ...input,
    ...Object.fromEntries(new URLSearchParams(tableQs)),
  });
  if (withTable.success) filters.table = tableQs;
  const parsed = withTable.success ? withTable : PostListQuerySchema.safeParse(input);
  // Lo que no paso el filtro de arriba ya se descarto: el schema solo puede rechazar texto con controles.
  const query = parsed.success ? parsed.data : PostListQuerySchema.parse({});
  return {
    filters: parsed.success ? filters : { q: "", status: "", locale: "" },
    page: query.page,
    query,
  };
}

/** Cadena de consulta de `GET /posts` a partir de la consulta validada (solo lo que no es el default). */
export function apiPostQuery(query: PostListQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status) params.set("status", query.status);
  if (query.locale) params.set("locale", query.locale);
  if (query.page > 1) params.set("page", String(query.page));
  for (const [key, value] of new URLSearchParams(postTable.serialize(query)))
    params.set(key, value);
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/** Enlace de la lista con los filtros y la pagina pedidos. */
export function postListHref(filters: PostFilters, page: number): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("estado", filters.status);
  if (filters.locale) params.set("idioma", filters.locale);
  for (const [key, value] of new URLSearchParams(filters.table ?? "")) params.set(key, value);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

export function hasPostFilters(filters: PostFilters): boolean {
  return Object.values(filters).some((value) => value !== "" && value !== undefined);
}
