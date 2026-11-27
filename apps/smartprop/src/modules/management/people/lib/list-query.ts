import {
  PERSON_ROLES,
  PersonListQuerySchema,
  type PersonListQuery,
  type PersonRole,
} from "@smartprop/shared";
import { MANAGEMENT_ROUTES } from "../../shared/routes";

/** Filtros de G2 tal como viajan en la URL (se pueden compartir y volver con «atras»). */
export interface PeopleFilters {
  q: string;
  role: PersonRole | "";
  archived: boolean;
}

export interface ParsedPeopleSearch {
  filters: PeopleFilters;
  page: number;
  query: PersonListQuery;
}

type RawSearch = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

const EMPTY: PeopleFilters = { q: "", role: "", archived: false };

/**
 * `searchParams` -> filtros + consulta validada con el schema compartido. La URL es entrada no confiable: un valor
 * invalido se ignora (no rompe la pantalla) y los filtros vacios que manda un formulario GET se descartan.
 */
export function parsePeopleSearch(raw: RawSearch): ParsedPeopleSearch {
  const filters: PeopleFilters = { ...EMPTY };
  const input: Record<string, string> = {};

  const q = first(raw.q);
  if (q !== "" && q.length <= 80) {
    filters.q = q;
    input.q = q;
  }
  const role = first(raw.rol);
  if ((PERSON_ROLES as readonly string[]).includes(role)) {
    filters.role = role as PersonRole;
    input.role = role;
  }
  if (first(raw.archivadas) === "1") {
    filters.archived = true;
    input.archived = "true";
  }
  const page = first(raw.pagina);
  if (/^\d{1,6}$/.test(page) && Number(page) >= 1) input.page = page;

  const parsed = PersonListQuerySchema.safeParse(input);
  const query = parsed.success ? parsed.data : PersonListQuerySchema.parse({});
  return { filters: parsed.success ? filters : { ...EMPTY }, page: query.page, query };
}

/** Cadena de consulta de `GET /management/people` a partir de la consulta validada (solo lo que no es el default). */
export function apiPeopleQuery(query: PersonListQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.role) params.set("role", query.role);
  if (query.archived) params.set("archived", "true");
  if (query.page > 1) params.set("page", String(query.page));
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/** Enlace de G2 con los filtros y la pagina pedidos. */
export function peopleHref(filters: Partial<PeopleFilters>, page = 1): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.role) params.set("rol", filters.role);
  if (filters.archived) params.set("archivadas", "1");
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${MANAGEMENT_ROUTES.people}${text === "" ? "" : `?${text}`}`;
}

export function hasPeopleFilters(filters: PeopleFilters): boolean {
  return filters.q !== "" || filters.role !== "" || filters.archived;
}
