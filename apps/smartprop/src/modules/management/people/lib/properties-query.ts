import { MANAGEMENT_ROUTES } from "../../shared/routes";

/** Busqueda y pagina de G3 (inmuebles administrados y el selector de inmuebles sin titulares). */
export interface PropertiesSearch {
  q: string;
  page: number;
}

type RawSearch = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one.trim() : "";
}

/** La URL es entrada no confiable: un valor invalido se ignora. */
export function parsePropertiesSearch(raw: RawSearch): PropertiesSearch {
  const q = first(raw.q);
  const page = first(raw.pagina);
  return {
    q: q.length > 0 && q.length <= 80 ? q : "",
    page: /^\d{1,6}$/.test(page) && Number(page) >= 1 ? Number(page) : 1,
  };
}

/** Cadena de consulta para la API (`?q=&page=`), solo lo que no es el default. */
export function apiPropertiesQuery(search: PropertiesSearch): string {
  const params = new URLSearchParams();
  if (search.q) params.set("q", search.q);
  if (search.page > 1) params.set("page", String(search.page));
  const text = params.toString();
  return text === "" ? "" : `?${text}`;
}

/** Enlace de una lista de G3 (`base`) con la busqueda y la pagina pedidas. */
export function propertiesHref(
  search: Partial<PropertiesSearch>,
  page = 1,
  base: string = MANAGEMENT_ROUTES.properties,
): string {
  const params = new URLSearchParams();
  if (search.q) params.set("q", search.q);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${base}${text === "" ? "" : `?${text}`}`;
}
