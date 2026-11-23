import {
  invitationsTable,
  leadTable,
  listingTable,
  paymentTable,
  postTable,
  unmetDemandTable,
  usersTable,
  type TableColumns,
  type TableRawParams,
  type TableState,
} from "@smartprop/shared";

/**
 * D40: orden y filtros por columna en la URL del panel. El formato es el de `packages/shared` (`sort=campo:dir`,
 * `f.<columna>=<op>:<valores>`), el mismo que recibe la API. Cada tabla se identifica con un `TableId` (las
 * funciones de `defineTableQuery` no viajan del servidor al cliente, por eso los componentes de cliente reciben
 * el id y buscan la tabla acá).
 */

/** Lo que usa el panel de cada `defineTableQuery(...)`, sin los genéricos. */
export interface PanelTable {
  columns: TableColumns;
  defaultSort: { field: string; dir: "asc" | "desc" };
  parseSearch(raw: TableRawParams): TableState & { invalid: string[] };
  serialize(state: Partial<TableState>): string;
}

export const TABLES = {
  listing: listingTable,
  lead: leadTable,
  post: postTable,
  payment: paymentTable,
  unmet: unmetDemandTable,
  users: usersTable,
  invitations: invitationsTable,
} as unknown as Record<TableId, PanelTable>;

export type TableId = "listing" | "lead" | "post" | "payment" | "unmet" | "users" | "invitations";

type SearchLike =
  URLSearchParams | Readonly<Record<string, string | readonly string[] | undefined>>;

function entries(search: SearchLike): [string, string][] {
  if (search instanceof URLSearchParams) return [...search.entries()];
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(search)) {
    const first = typeof value === "string" ? value : value?.[0];
    if (first !== undefined) out.push([key, first]);
  }
  return out;
}

const isTableKey = (key: string, prefix: string) =>
  key === `${prefix}sort` || key === `${prefix}order` || key.startsWith(`${prefix}f.`);

/**
 * Lee el estado de la tabla de la URL. Con `prefix` (p. ej. `u.`) varias tablas pueden convivir en una pantalla:
 * `u.sort=name:desc&u.f.role=in:admin`. Lo inválido se descarta (la URL es entrada no confiable).
 */
export function readTable(id: TableId, search: SearchLike, prefix = ""): TableState {
  const record: Record<string, string> = {};
  for (const [key, value] of entries(search)) {
    if (isTableKey(key, prefix) && !(key.slice(prefix.length) in record)) {
      record[key.slice(prefix.length)] = value;
    }
  }
  const { sorts, filters } = TABLES[id].parseSearch(record);
  return { sorts, filters };
}

/** Query string canónica de la tabla con el prefijo puesto (sin `?`); vacía si está en su estado por defecto. */
export function tableQuery(id: TableId, state: Partial<TableState>, prefix = ""): string {
  const raw = TABLES[id].serialize(state);
  if (raw === "" || prefix === "") return raw;
  return raw
    .split("&")
    .map((pair) => `${prefix}${pair}`)
    .join("&");
}

/**
 * Enlace a la misma pantalla con otro estado de la tabla: conserva el resto de los parámetros, reemplaza los de
 * esta tabla y vuelve a la página 1 (`pageParam`).
 */
export function tableHref(
  pathname: string,
  current: SearchLike,
  id: TableId,
  state: Partial<TableState>,
  options: { prefix?: string; pageParam?: string | null } = {},
): string {
  const { prefix = "", pageParam = "pagina" } = options;
  const kept = entries(current)
    .filter(([key]) => !isTableKey(key, prefix) && key !== pageParam)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  const own = tableQuery(id, state, prefix);
  const query = [...kept, ...(own === "" ? [] : [own])].join("&");
  return query === "" ? pathname : `${pathname}?${query}`;
}

/** Pares `[nombre, valor]` de la tabla para repetirlos como campos ocultos de un formulario GET. */
export function tableFields(
  id: TableId,
  state: Partial<TableState>,
  prefix = "",
): [string, string][] {
  const query = tableQuery(id, state, prefix);
  if (query === "") return [];
  return [...new URLSearchParams(query).entries()];
}
