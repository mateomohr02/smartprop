import { z } from "zod";
import { CONTROL_CHARS } from "./text.schema.js";

/**
 * D40: orden y filtros por columna de las tablas del panel (`/smartprop/panel`), con UN solo formato para la URL
 * del panel y la query de la API (el panel reenvía los mismos parámetros).
 *
 * FORMATO (todo lo que no figura acá se rechaza):
 *  - `sort=campo:asc|desc[,campo:asc|desc]`: hasta `MAX_TABLE_SORTS` campos distintos. Sin `:dir` rige `order`
 *    (parámetro anterior de las listas; si falta, la dirección por defecto de la tabla). Un `sort=campo` sin
 *    dirección es el formato anterior y sigue valiendo.
 *  - `f.<columna>=<op>:<argumentos>`, con el operador fijado por el TIPO de la columna:
 *      texto            `f.title=contains:casa`           (1 a `MAX_TABLE_CONTAINS_LENGTH` caracteres)
 *      enum / id        `f.status=in:new,contacted`       (valores del enum o UUID; sin repetir; hasta `MAX_TABLE_IN_VALUES`)
 *      número (entero)  `f.price=between:100,500`         (`between:100,` = desde 100; `between:,500` = hasta 500)
 *      fecha (día)      `f.createdAt=between:2026-01-01,2026-02-01`  (AAAA-MM-DD en `Tenant.timezone`, ambos inclusive)
 *      booleano         `f.isFeatured=eq:true`
 *  - Los números son ENTEROS (montos en la unidad mínima, nunca decimales). El mínimo no puede superar al máximo.
 *
 * SEGURIDAD: las columnas ordenables y filtrables son una LISTA BLANCA fijada en código por tabla
 * (`TableColumns`). El nombre de columna que llega del cliente solo se usa para BUSCAR en esa lista; la API debe
 * mapearlo a su columna SQL con un diccionario propio y nunca interpolarlo. Con `contains`, la API debe escapar
 * el valor con `escapeLikePattern` antes de armar el patrón `ILIKE`. `contains` y `in` los resuelve la base
 * (tolerancia a acentos: `unaccent`); las columnas de texto cifradas o personales no deben ofrecerse.
 *
 * EXPAND/CONTRACT (D4): `defineTableQuery(...).extend(baseSchema)` mantiene los parámetros actuales de cada lista
 * (`status`, `q`, `page`, `sort`, `order`...) y los campos de salida anteriores (`sort`, `order`); suma `sorts`
 * y `filters`. Los filtros por columna y los parámetros anteriores se combinan con AND.
 */

export const TABLE_FILTER_PREFIX = "f.";
export const TABLE_SORT_DIRECTIONS = ["asc", "desc"] as const;
export type TableSortDirection = (typeof TABLE_SORT_DIRECTIONS)[number];
/** Campos de orden simultáneos. */
export const MAX_TABLE_SORTS = 3;
/** Valores de un filtro `in`. */
export const MAX_TABLE_IN_VALUES = 20;
/** Largo del texto de un filtro `contains`. */
export const MAX_TABLE_CONTAINS_LENGTH = 100;
/** Largo del valor crudo del parámetro `sort`. */
const SORT_PARAM_MAX_LENGTH = 200;
/** Largo del valor crudo de un filtro `f.*` (20 UUID y sus comas caben). */
const FILTER_PARAM_MAX_LENGTH = 800;
const NUMBER_PATTERN = /^-?\d{1,15}$/;
const COLUMN_NAME = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ColumnBase {
  /** `false` = no se puede ordenar por esta columna (por defecto sí). */
  sortable?: boolean;
  /** `false` = no se puede filtrar por esta columna (por defecto sí). */
  filterable?: boolean;
}
/** Texto libre: filtro `contains`. */
export interface TextColumn extends ColumnBase {
  type: "text";
}
/** Valores fijos del dominio: filtro `in`. */
export interface EnumColumn extends ColumnBase {
  type: "enum";
  values: readonly [string, ...string[]];
}
/** Referencia por UUID (agente, localidad...): filtro `in` con UUID. */
export interface IdColumn extends ColumnBase {
  type: "id";
}
/** Entero (conteos, montos en unidad mínima): filtro `between`. */
export interface NumberColumn extends ColumnBase {
  type: "number";
  min: number;
  max: number;
}
/** Día AAAA-MM-DD: filtro `between`. */
export interface DateColumn extends ColumnBase {
  type: "date";
}
export interface BooleanColumn extends ColumnBase {
  type: "boolean";
}
export type TableColumn =
  TextColumn | EnumColumn | IdColumn | NumberColumn | DateColumn | BooleanColumn;
export type TableColumns = Readonly<Record<string, TableColumn>>;

/** Nombres de las columnas que se pueden ordenar (las que no declaran `sortable: false`). */
export type SortableKey<C extends TableColumns> = {
  [K in Extract<keyof C, string>]: C[K] extends { sortable: false } ? never : K;
}[Extract<keyof C, string>];

export type TableSort<F extends string = string> = { field: F; dir: TableSortDirection };
export type TableFilter =
  | { op: "in"; values: string[] }
  | { op: "contains"; value: string }
  /** Números (columna `number`) o días AAAA-MM-DD (columna `date`); al menos un extremo, ambos inclusive. */
  | { op: "between"; min?: number | string; max?: number | string }
  | { op: "eq"; value: boolean };
export type TableFilters<C extends TableColumns = TableColumns> = {
  [K in Extract<keyof C, string>]?: TableFilter;
};
export interface TableState<C extends TableColumns = TableColumns> {
  sorts: TableSort<SortableKey<C>>[];
  filters: TableFilters<C>;
}

export interface TableQueryOptions<C extends TableColumns> {
  /** Orden cuando no llega `sort`. `dir` es también la dirección por defecto de `order`. */
  defaultSort: TableSort<SortableKey<C>>;
}

/** Escapa `\`, `%` y `_` para usar el texto de `contains` dentro de un patrón `LIKE`/`ILIKE` (con `ESCAPE '\'`). */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const isSortable = (c: TableColumn) => c.sortable !== false;
const isFilterable = (c: TableColumn) => c.filterable !== false;

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };
const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });

function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && z.iso.date().safeParse(value).success;
}

function parseBound(column: NumberColumn | DateColumn, text: string): Parsed<number | string> {
  if (column.type === "date") {
    return isDay(text)
      ? { ok: true, value: text }
      : fail("La fecha debe tener el formato AAAA-MM-DD");
  }
  if (!NUMBER_PATTERN.test(text)) return fail("El valor debe ser un número entero");
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n < column.min || n > column.max) {
    return fail(`El valor debe estar entre ${column.min} y ${column.max}`);
  }
  return { ok: true, value: n };
}

/** Valida el valor crudo de `f.<columna>` contra el tipo de la columna. */
export function parseTableFilter(
  name: string,
  column: TableColumn,
  raw: string,
): Parsed<TableFilter> {
  if (!isFilterable(column)) return fail(`La columna «${name}» no admite filtros`);
  if (raw.length > FILTER_PARAM_MAX_LENGTH)
    return fail(`El filtro de «${name}» es demasiado largo`);
  const colon = raw.indexOf(":");
  const op = colon === -1 ? raw : raw.slice(0, colon);
  const args = colon === -1 ? "" : raw.slice(colon + 1);
  const expected =
    column.type === "text"
      ? "contains"
      : column.type === "enum" || column.type === "id"
        ? "in"
        : column.type === "boolean"
          ? "eq"
          : "between";
  if (op !== expected) return fail(`El filtro de «${name}» debe usar «${expected}:»`);

  switch (column.type) {
    case "text": {
      const value = args.trim();
      if (value === "") return fail(`Escribí el texto a buscar en «${name}»`);
      if (value.length > MAX_TABLE_CONTAINS_LENGTH) {
        return fail(`El texto no puede superar los ${MAX_TABLE_CONTAINS_LENGTH} caracteres`);
      }
      if (CONTROL_CHARS.test(value)) return fail("El texto contiene caracteres no permitidos");
      return { ok: true, value: { op: "contains", value } };
    }
    case "enum":
    case "id": {
      const values = args === "" ? [] : args.split(",");
      const limit =
        column.type === "enum"
          ? Math.min(MAX_TABLE_IN_VALUES, column.values.length)
          : MAX_TABLE_IN_VALUES;
      if (values.length === 0) return fail(`Elegí al menos un valor para «${name}»`);
      if (values.length > limit) return fail(`Podés elegir hasta ${limit} valores en «${name}»`);
      if (new Set(values).size !== values.length) return fail(`Hay valores repetidos en «${name}»`);
      const allowed = column.type === "enum" ? new Set<string>(column.values) : null;
      for (const v of values) {
        if (allowed ? !allowed.has(v) : !UUID_PATTERN.test(v)) {
          return fail(`Hay un valor no válido en «${name}»`);
        }
      }
      return { ok: true, value: { op: "in", values } };
    }
    case "number":
    case "date": {
      const parts = args.split(",");
      if (parts.length !== 2) return fail(`El rango de «${name}» debe ser «mínimo,máximo»`);
      const [lo = "", hi = ""] = parts;
      if (lo === "" && hi === "") return fail(`Indicá al menos un extremo del rango de «${name}»`);
      const out: { op: "between"; min?: number | string; max?: number | string } = {
        op: "between",
      };
      if (lo !== "") {
        const min = parseBound(column, lo);
        if (!min.ok) return min;
        out.min = min.value;
      }
      if (hi !== "") {
        const max = parseBound(column, hi);
        if (!max.ok) return max;
        out.max = max.value;
      }
      if (out.min !== undefined && out.max !== undefined && out.min > out.max) {
        return fail(`En «${name}» el mínimo no puede superar al máximo`);
      }
      return { ok: true, value: out };
    }
    case "boolean": {
      if (args !== "true" && args !== "false")
        return fail(`El filtro de «${name}» debe ser true o false`);
      return { ok: true, value: { op: "eq", value: args === "true" } };
    }
  }
}

/** Orden `campo[:dir]` separado por comas. `fallbackDir` rige para los campos sin dirección. */
function parseSortParam(
  columns: TableColumns,
  raw: string,
  fallbackDir: TableSortDirection,
): Parsed<TableSort[]> {
  if (raw.length > SORT_PARAM_MAX_LENGTH) return fail("El orden es demasiado largo");
  const parts = raw.split(",");
  if (parts.length > MAX_TABLE_SORTS) {
    return fail(`Podés ordenar por hasta ${MAX_TABLE_SORTS} columnas`);
  }
  const sorts: TableSort[] = [];
  for (const part of parts) {
    const [field = "", dir, ...extra] = part.split(":");
    if (extra.length > 0) return fail("El orden no es válido");
    const column = Object.hasOwn(columns, field) ? columns[field] : undefined;
    if (column === undefined || !isSortable(column)) {
      return fail("Se pidió ordenar por una columna que no se puede ordenar");
    }
    if (dir !== undefined && dir !== "asc" && dir !== "desc") {
      return fail("La dirección del orden debe ser asc o desc");
    }
    if (sorts.some((s) => s.field === field)) return fail("Hay columnas repetidas en el orden");
    sorts.push({ field, dir: dir ?? fallbackDir });
  }
  return { ok: true, value: sorts };
}

/** Lector mínimo de parámetros: registro de `searchParams` de Next o query string. */
export type TableRawParams =
  string | Readonly<Record<string, string | readonly string[] | undefined>>;

function toRecord(raw: TableRawParams): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof raw === "string") {
    for (const pair of (raw.startsWith("?") ? raw.slice(1) : raw).split("&")) {
      if (pair === "") continue;
      const eq = pair.indexOf("=");
      const decode = (s: string) => {
        const spaced = s.replace(/\+/g, " ");
        try {
          return decodeURIComponent(spaced);
        } catch {
          return spaced;
        }
      };
      const key = decode(eq === -1 ? pair : pair.slice(0, eq));
      if (!(key in out)) out[key] = eq === -1 ? "" : decode(pair.slice(eq + 1));
    }
    return out;
  }
  for (const [key, value] of Object.entries(raw)) {
    const first = typeof value === "string" ? value : value?.[0];
    if (first !== undefined) out[key] = first;
  }
  return out;
}

const dirSchema = z.enum(TABLE_SORT_DIRECTIONS, "La dirección del orden debe ser asc o desc");

/** Tipo de salida de `extend`: lo anterior de la lista (menos `sort`/`order`) más el estado de la tabla. */
export type TableQueryOutput<S extends z.ZodRawShape, C extends TableColumns> = Omit<
  z.output<z.ZodObject<S>>,
  "sort" | "order"
> & {
  /** Primer campo del orden (el parámetro anterior `sort`). */
  sort: SortableKey<C>;
  /** Dirección del primer campo (el parámetro anterior `order`). */
  order: TableSortDirection;
  /** Orden completo (1 a `MAX_TABLE_SORTS`). */
  sorts: TableSort<SortableKey<C>>[];
  /** Filtros por columna `f.*` ya validados. */
  filters: TableFilters<C>;
};

/**
 * Define la tabla a partir de su lista blanca de columnas.
 *  - `extend(base)`: schema ESTRICTO de la query de la API (agrega `sort`, `order` y `f.<columna>` al schema
 *    anterior; rechaza columnas fuera de la lista blanca, filtros mal formados y cualquier `f.*` desconocido).
 *  - `parseSearch(raw)`: lectura LENIENTE de la URL del panel (descarta lo inválido, nunca lanza).
 *  - `serialize(state)`: query string canónica (sin `?`) para la URL del panel y para la API.
 *  - `apply(rows, state, accessors)`: filtra y ordena en memoria las tablas que se cargan completas.
 */
export function defineTableQuery<const C extends TableColumns>(
  columns: C,
  options: TableQueryOptions<C>,
) {
  const names = Object.keys(columns);
  for (const name of names) {
    if (!COLUMN_NAME.test(name)) throw new Error(`Nombre de columna no válido: ${name}`);
  }
  const { defaultSort } = options;
  if (!Object.hasOwn(columns, defaultSort.field) || !isSortable(columns[defaultSort.field]!)) {
    throw new Error(`El orden por defecto «${defaultSort.field}» no es una columna ordenable`);
  }
  const sortFields = names.filter((n) => isSortable(columns[n]!)) as SortableKey<C>[];
  const filterFields = names.filter((n) => isFilterable(columns[n]!)) as Extract<keyof C, string>[];
  const filterParam = (name: string) => `${TABLE_FILTER_PREFIX}${name}`;

  const sharedShape = {
    sort: z.string("El orden no es válido").optional(),
    order: dirSchema.optional(),
  };

  function extend<S extends z.ZodRawShape>(base: z.ZodObject<S>) {
    const filterShape = Object.fromEntries(
      filterFields.map((name) => [
        filterParam(name),
        z.string("El filtro no es válido").optional(),
      ]),
    );
    return z
      .object({ ...base.shape, ...sharedShape, ...filterShape })
      .catchall(z.unknown())
      .transform((input, ctx): TableQueryOutput<S, C> => {
        const record = input as Record<string, unknown>;
        const issue = (message: string, key: string) =>
          ctx.issues.push({ code: "custom", message, input: record[key], path: [key] });

        // Claves `f.*` desconocidas: columna fuera de la lista blanca.
        for (const key of Object.keys(record)) {
          if (
            key.startsWith(TABLE_FILTER_PREFIX) &&
            !filterFields.some((n) => filterParam(n) === key)
          ) {
            issue("Se pidió filtrar por una columna que no se puede filtrar", key.slice(0, 60));
          }
        }
        const order = (record.order as TableSortDirection | undefined) ?? undefined;
        let sorts: TableSort<SortableKey<C>>[] = [
          { field: defaultSort.field, dir: order ?? defaultSort.dir },
        ];
        if (typeof record.sort === "string") {
          const parsed = parseSortParam(columns, record.sort, order ?? defaultSort.dir);
          if (parsed.ok) sorts = parsed.value as typeof sorts;
          else issue(parsed.message, "sort");
        }
        const filters: TableFilters<C> = {};
        for (const name of filterFields) {
          const value = record[filterParam(name)];
          if (typeof value !== "string") continue;
          const parsed = parseTableFilter(name, columns[name]!, value);
          if (parsed.ok) (filters as Record<string, TableFilter>)[name] = parsed.value;
          else issue(parsed.message, filterParam(name));
        }

        const out: Record<string, unknown> = {};
        for (const key of Object.keys(base.shape)) {
          if (key !== "sort" && key !== "order" && key in record) out[key] = record[key];
        }
        out.sort = sorts[0]!.field;
        out.order = sorts[0]!.dir;
        out.sorts = sorts;
        out.filters = filters;
        return out as TableQueryOutput<S, C>;
      });
  }

  function emptyState(): TableState<C> {
    return { sorts: [{ ...defaultSort }], filters: {} };
  }

  /** Lectura leniente (URL del panel): descarta lo inválido y lo informa en `invalid` (nombres de parámetro). */
  function parseSearch(raw: TableRawParams): TableState<C> & { invalid: string[] } {
    const params = toRecord(raw);
    const state = emptyState();
    const invalid: string[] = [];
    const order = params.order === "asc" || params.order === "desc" ? params.order : undefined;
    if (params.sort !== undefined && params.sort !== "") {
      const parsed = parseSortParam(columns, params.sort, order ?? defaultSort.dir);
      if (parsed.ok) state.sorts = parsed.value as typeof state.sorts;
      else invalid.push("sort");
    } else if (order !== undefined) {
      state.sorts = [{ field: defaultSort.field, dir: order }];
    }
    for (const key of Object.keys(params)) {
      if (!key.startsWith(TABLE_FILTER_PREFIX)) continue;
      const name = key.slice(TABLE_FILTER_PREFIX.length);
      const column = Object.hasOwn(columns, name) ? columns[name] : undefined;
      if (column === undefined) {
        invalid.push(key.slice(0, 60));
        continue;
      }
      const parsed = parseTableFilter(name, column, params[key] ?? "");
      if (parsed.ok) (state.filters as Record<string, TableFilter>)[name] = parsed.value;
      else invalid.push(key);
    }
    return { ...state, invalid };
  }

  const enc = encodeURIComponent;
  function filterValue(filter: TableFilter): string {
    switch (filter.op) {
      case "in":
        return `in:${filter.values.map(enc).join(",")}`;
      case "contains":
        return `contains:${enc(filter.value)}`;
      case "between":
        return `between:${filter.min === undefined ? "" : enc(String(filter.min))},${
          filter.max === undefined ? "" : enc(String(filter.max))
        }`;
      case "eq":
        return `eq:${filter.value}`;
    }
  }

  /** Query string canónica: `sort` solo si difiere del orden por defecto; filtros en el orden de las columnas. */
  function serialize(state: Partial<TableState<C>>): string {
    const out: string[] = [];
    const sorts = state.sorts ?? [];
    const isDefault =
      sorts.length === 0 ||
      (sorts.length === 1 &&
        sorts[0]!.field === defaultSort.field &&
        sorts[0]!.dir === defaultSort.dir);
    if (!isDefault) out.push(`sort=${sorts.map((s) => `${enc(s.field)}:${s.dir}`).join(",")}`);
    for (const name of filterFields) {
      const filter = state.filters?.[name];
      if (filter !== undefined) out.push(`${filterParam(name)}=${filterValue(filter)}`);
    }
    return out.join("&");
  }

  /**
   * Filtra y ordena filas en memoria (tablas que se cargan completas, p. ej. usuarios). `accessors` da el valor
   * de cada columna; `null`/`undefined` no cumple ningún filtro y va al final del orden. Texto sin acentos ni
   * mayúsculas; los días se comparan como texto AAAA-MM-DD (para fechas con hora, que el accessor devuelva el día).
   */
  function apply<R>(
    rows: readonly R[],
    state: Partial<TableState<C>>,
    accessors: {
      [K in Extract<keyof C, string>]?: (row: R) => string | number | boolean | null | undefined;
    },
  ): R[] {
    const fold = (s: string) =>
      s
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();
    const get = (row: R, name: string) =>
      (accessors as Record<string, ((r: R) => unknown) | undefined>)[name]?.(row);
    let result = rows.filter((row) =>
      Object.entries(state.filters ?? {}).every(([name, filter]) => {
        if (filter === undefined) return true;
        const value = get(row, name);
        if (value === null || value === undefined) return false;
        switch (filter.op) {
          case "in":
            return filter.values.includes(String(value));
          case "contains":
            return fold(String(value)).includes(fold(filter.value));
          case "between":
            return (
              (filter.min === undefined || (value as string | number) >= filter.min) &&
              (filter.max === undefined || (value as string | number) <= filter.max)
            );
          case "eq":
            return value === filter.value;
        }
      }),
    );
    const sorts = state.sorts ?? [];
    if (sorts.length > 0) {
      result = [...result].sort((a, b) => {
        for (const { field, dir } of sorts) {
          const x = get(a, field) as string | number | boolean | null | undefined;
          const y = get(b, field) as string | number | boolean | null | undefined;
          if (x === y) continue;
          if (x === null || x === undefined) return 1;
          if (y === null || y === undefined) return -1;
          const cmp =
            typeof x === "string" && typeof y === "string"
              ? fold(x).localeCompare(fold(y), "es")
              : x < y
                ? -1
                : 1;
          return dir === "asc" ? cmp : -cmp;
        }
        return 0;
      });
    }
    return result;
  }

  return { columns, defaultSort, sortFields, filterFields, extend, parseSearch, serialize, apply };
}
export type TableQuery<C extends TableColumns> = ReturnType<typeof defineTableQuery<C>>;
