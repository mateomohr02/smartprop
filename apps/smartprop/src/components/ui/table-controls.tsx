"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  parseTableFilter,
  type TableColumn,
  type TableFilter,
  type TableState,
} from "@smartprop/shared";
import { Button } from "@/components/ui/button";
import { readTable, tableHref, TABLES, type TableId } from "@/lib/table/url";
import { cn } from "@/lib/utils";
import { minorToInput, parseMoneyInput } from "@/modules/property/lib/money";
import { TABLE_MESSAGES as M } from "./table-messages";

/**
 * D40: encabezado de columna "tipo planilla" (menú con orden y filtro por columna), chips de filtros activos y
 * "Limpiar todo". El estado vive en la URL (`sort`, `f.<columna>`; formato de `packages/shared`): cada cambio
 * navega, y la pantalla (que lee la URL en el servidor) vuelve a pedir los datos a la API con la lista blanca de
 * columnas. En pantallas angostas (< 768 px) las tablas pasan a tarjetas sin encabezado: la barra `TableToolbar`
 * muestra una sola fila con "Filtros" y "Ordenar", que abren una hoja inferior (los filtros por columna van
 * agrupados dentro de la de "Filtros"). Entre 768 y 1179 px la barra conserva un chip por columna.
 */

export interface ColumnOption {
  value: string;
  label: string;
}

export interface ColumnSpec {
  /** Nombre de la columna en la lista blanca de la tabla (`LISTING_TABLE_COLUMNS`...). */
  name: string;
  label: string;
  /** Valores de una columna `enum` o `id` con su texto (en español). Una columna `id` sin opciones no filtra. */
  options?: readonly ColumnOption[];
  /** Número en la unidad mínima de una moneda: se escribe y se muestra en unidades ("145.000,50"). */
  money?: boolean;
  /** Filtro obligatorio que acompaña a este (el precio exige una sola moneda, `f.currency`). */
  companion?: { name: string; label: string; options: readonly ColumnOption[] };
}

interface TableRef {
  table: TableId;
  /** Prefijo de los parámetros cuando hay más de una tabla en la pantalla (`u.`). */
  prefix?: string;
  /** Parámetro de página que se reinicia al cambiar el orden o los filtros (`null` si no hay paginación). */
  pageParam?: string | null;
}

type Filters = Record<string, TableFilter | undefined>;

function useTableState({ table, prefix = "", pageParam = "pagina" }: TableRef) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const state = React.useMemo(() => readTable(table, params, prefix), [table, params, prefix]);
  const go = React.useCallback(
    (next: Partial<TableState>) => {
      const href = tableHref(pathname, params, table, next, { prefix, pageParam });
      startTransition(() => router.push(href, { scroll: false }));
    },
    [pathname, params, table, prefix, pageParam, router],
  );
  return { state, go, pending };
}

/* ----------------------------------------------------------------------------------------------- */

function sortLabels(column: TableColumn): [string, string] {
  if (column.type === "number") return [M.sortNumberAsc, M.sortNumberDesc];
  if (column.type === "date") return [M.sortDateAsc, M.sortDateDesc];
  return [M.sortTextAsc, M.sortTextDesc];
}

function sortShortLabels(column: TableColumn): [string, string] {
  if (column.type === "number") return [M.sortShortNumberAsc, M.sortShortNumberDesc];
  if (column.type === "date") return [M.sortShortDateAsc, M.sortShortDateDesc];
  return [M.sortShortTextAsc, M.sortShortTextDesc];
}

function columnOptions(spec: ColumnSpec, column: TableColumn): readonly ColumnOption[] {
  if (spec.options) return spec.options;
  if (column.type === "enum") return column.values.map((value) => ({ value, label: value }));
  return [];
}

function isSortable(column: TableColumn): boolean {
  return column.sortable !== false;
}

function canFilterColumn(spec: ColumnSpec, column: TableColumn): boolean {
  return (
    column.filterable !== false && (column.type !== "id" || columnOptions(spec, column).length > 0)
  );
}

function formatBound(value: number | string | undefined, spec: ColumnSpec): string {
  if (value === undefined) return "";
  if (typeof value === "number") return spec.money ? minorToInput(value) : String(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

/** Texto corto del filtro para el chip: `Borrador, Pausada` · `contiene «casa»` · `desde 1.000 hasta 5.000`. */
export function describeFilter(
  filter: TableFilter,
  spec: ColumnSpec,
  column: TableColumn,
  companion?: TableFilter,
): string {
  switch (filter.op) {
    case "in": {
      const options = columnOptions(spec, column);
      return filter.values
        .map(
          (v) =>
            options.find((o) => o.value === v)?.label ?? (column.type === "id" ? M.otherOption : v),
        )
        .join(", ");
    }
    case "contains":
      return M.chipContains(filter.value);
    case "eq":
      return filter.value ? M.yes : M.no;
    case "between": {
      const currency =
        companion?.op === "in" && companion.values[0] ? `${companion.values[0]} ` : "";
      const lo = filter.min === undefined ? "" : `${currency}${formatBound(filter.min, spec)}`;
      const hi = filter.max === undefined ? "" : `${currency}${formatBound(filter.max, spec)}`;
      if (lo && hi) return M.chipRange(lo, hi);
      return lo ? M.chipFrom(lo) : M.chipUntil(hi);
    }
  }
}

/* ----------------------------------------------------------------------------------------------- */

function SortIcon({ dir }: { dir: "asc" | "desc" | null }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 12 14" width="10" height="12" className="shrink-0">
      <path d="M6 1 2 5h8z" fill="currentColor" opacity={dir === "asc" ? 1 : 0.3} />
      <path d="m6 13 4-4H2z" fill="currentColor" opacity={dir === "desc" ? 1 : 0.3} />
    </svg>
  );
}

function FilterIcon({ active }: { active: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="13"
      height="13"
      className="shrink-0"
      fill={active ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    >
      <path d="M3 5h18l-7 8v6l-4 2v-8z" />
    </svg>
  );
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** Escape cierra; Tab no se escapa del diálogo. */
function dialogKeys(
  event: React.KeyboardEvent,
  root: React.RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  if (event.key === "Escape") {
    event.stopPropagation();
    onClose();
    return;
  }
  if (event.key !== "Tab") return;
  const items = [...(root.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
  if (items.length === 0) return;
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

interface MenuProps extends TableRef {
  spec: ColumnSpec;
  /** Cómo se dibuja el botón que lo abre. */
  variant: "header" | "chip";
}

function ColumnMenu({ spec, variant, ...ref }: MenuProps) {
  const { state, go, pending } = useTableState(ref);
  const column = TABLES[ref.table].columns[spec.name]!;
  const [open, setOpen] = React.useState(false);
  const [place, setPlace] = React.useState<React.CSSProperties>({});
  const trigger = React.useRef<HTMLButtonElement>(null);
  const dialogId = React.useId();

  const sort = state.sorts.find((s) => s.field === spec.name);
  const filter = (state.filters as Filters)[spec.name];
  const sortable = isSortable(column);
  const filterable = column.filterable !== false;
  const options = columnOptions(spec, column);
  const canFilter = canFilterColumn(spec, column);

  const status = [
    sort ? (sort.dir === "asc" ? M.statusAsc : M.statusDesc) : "",
    filter ? M.statusFiltered : "",
  ]
    .filter(Boolean)
    .join(", ");

  function openMenu() {
    const rect = trigger.current?.getBoundingClientRect();
    if (rect && window.innerWidth >= 640) {
      const width = 288;
      setPlace({
        top: Math.min(rect.bottom + 4, window.innerHeight - 160),
        left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        width,
        maxHeight: "min(32rem, 80vh)",
      });
    } else {
      setPlace({ left: 12, right: 12, bottom: 12, maxHeight: "80vh" });
    }
    setOpen(true);
  }

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }

  function applySort(dir: "asc" | "desc") {
    const same = sort?.dir === dir;
    go({ ...state, sorts: same ? [] : [{ field: spec.name, dir }] });
    close();
  }

  function applyFilter(next: Filters) {
    go({ ...state, filters: next });
    close();
  }

  const label = spec.label;
  const triggerButton = (
    <button
      ref={trigger}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? dialogId : undefined}
      aria-label={M.openMenu(label, status)}
      onClick={() => (open ? close(false) : openMenu())}
      data-active={sort || filter ? "true" : undefined}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        variant === "header"
          ? "-mx-1 px-1 py-0.5 text-xs font-medium hover:text-foreground data-[active=true]:text-primary"
          : "chip shadow-card ring-1 ring-brand-100 ring-inset data-[active=true]:bg-primary-soft data-[active=true]:text-primary",
      )}
    >
      <span aria-hidden="true">{label}</span>
      {sortable ? <SortIcon dir={sort?.dir ?? null} /> : null}
      {filterable && canFilter ? <FilterIcon active={filter !== undefined} /> : null}
    </button>
  );

  return (
    <>
      {triggerButton}
      {pending ? (
        <span className="sr-only" role="status">
          {M.updating}
        </span>
      ) : null}
      {open
        ? createPortal(
            <MenuDialog
              id={dialogId}
              spec={spec}
              column={column}
              options={options}
              sortable={sortable}
              canFilter={canFilter}
              sortDir={sort?.dir ?? null}
              filters={state.filters as Filters}
              place={place}
              onSort={applySort}
              onApply={applyFilter}
              onClose={close}
            />,
            document.body,
          )
        : null}
    </>
  );
}

/* ----------------------------------------------------------------------------------------------- */

interface FilterFormProps {
  id: string;
  spec: ColumnSpec;
  column: TableColumn;
  options: readonly ColumnOption[];
  filters: Filters;
  /** Línea separadora arriba (cuando el formulario sigue a los botones de orden). */
  separated?: boolean;
  onApply(filters: Filters): void;
}

/** Formulario del filtro de UNA columna (según su tipo). Lo usan el menú del encabezado y la hoja "Filtros". */
function ColumnFilterForm({
  id,
  spec,
  column,
  options,
  filters,
  separated = false,
  onApply,
}: FilterFormProps) {
  const current = filters[spec.name];
  const companionCurrent = spec.companion ? filters[spec.companion.name] : undefined;

  const [selected, setSelected] = React.useState<string[]>(
    current?.op === "in" ? [...current.values] : [],
  );
  const [text, setText] = React.useState(current?.op === "contains" ? current.value : "");
  const [lo, setLo] = React.useState(
    current?.op === "between" && current.min !== undefined
      ? column.type === "date"
        ? String(current.min)
        : spec.money
          ? minorToInput(Number(current.min))
          : String(current.min)
      : "",
  );
  const [hi, setHi] = React.useState(
    current?.op === "between" && current.max !== undefined
      ? column.type === "date"
        ? String(current.max)
        : spec.money
          ? minorToInput(Number(current.max))
          : String(current.max)
      : "",
  );
  const [flag, setFlag] = React.useState<"all" | "true" | "false">(
    current?.op === "eq" ? (current.value ? "true" : "false") : "all",
  );
  const [currency, setCurrency] = React.useState(
    companionCurrent?.op === "in" ? (companionCurrent.values[0] ?? "") : "",
  );
  const [error, setError] = React.useState("");

  function bound(text: string): { ok: true; value: string } | { ok: false } {
    const value = text.trim();
    if (value === "" || column.type === "date" || !spec.money) return { ok: true, value };
    const parsed = parseMoneyInput(value);
    return parsed.ok && parsed.minor !== null
      ? { ok: true, value: String(parsed.minor) }
      : { ok: false };
  }

  function raw(): string | null {
    switch (column.type) {
      case "text":
        return text.trim() === "" ? null : `contains:${text.trim()}`;
      case "enum":
      case "id":
        return selected.length === 0 ? null : `in:${selected.join(",")}`;
      case "boolean":
        return flag === "all" ? null : `eq:${flag}`;
      case "number":
      case "date": {
        const a = bound(lo);
        const b = bound(hi);
        if (!a.ok || !b.ok) throw new Error(M.badNumber);
        return a.value === "" && b.value === "" ? null : `between:${a.value},${b.value}`;
      }
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const next = { ...filters };
    let value: string | null;
    try {
      value = raw();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : M.badNumber);
      return;
    }
    if (value === null) {
      delete next[spec.name];
      if (spec.companion) delete next[spec.companion.name];
      setError("");
      onApply(next);
      return;
    }
    if (spec.companion) {
      if (currency === "") {
        setError(M.needCurrency(spec.companion.label.toLowerCase()));
        return;
      }
      next[spec.companion.name] = { op: "in", values: [currency] };
    }
    const parsed = parseTableFilter(spec.name, column, value);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    next[spec.name] = parsed.value;
    setError("");
    onApply(next);
  }

  function clear() {
    const next = { ...filters };
    delete next[spec.name];
    if (spec.companion) delete next[spec.companion.name];
    onApply(next);
  }

  const field = "h-11 w-full rounded-md border border-input bg-surface px-3 text-sm md:h-9";

  return (
    <form
      onSubmit={submit}
      noValidate
      className={cn("grid gap-3", separated && "mt-3 border-t border-border pt-3")}
    >
      {column.type === "text" ? (
        <div>
          <label htmlFor={`${id}-text`} className="mb-1 block text-xs font-medium">
            {M.contains}
          </label>
          <input
            id={`${id}-text`}
            type="text"
            maxLength={100}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className={field}
          />
        </div>
      ) : null}
      {column.type === "enum" || column.type === "id" ? (
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-xs font-medium">{M.onlyShow}</legend>
          <div className="grid max-h-56 gap-0.5 overflow-auto">
            {options.map((option) => (
              <label
                key={option.value}
                className="flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-primary-soft md:min-h-8"
              >
                <input
                  type="checkbox"
                  checked={selected.includes(option.value)}
                  onChange={(e) =>
                    setSelected((prev) =>
                      e.target.checked
                        ? [...prev, option.value]
                        : prev.filter((v) => v !== option.value),
                    )
                  }
                  className="size-4 accent-[var(--primary)]"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {column.type === "boolean" ? (
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-xs font-medium">{M.onlyShow}</legend>
          {(
            [
              ["all", M.all],
              ["true", M.yes],
              ["false", M.no],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              className="flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-primary-soft md:min-h-8"
            >
              <input
                type="radio"
                name={`${id}-flag`}
                checked={flag === value}
                onChange={() => setFlag(value)}
                className="size-4 accent-[var(--primary)]"
              />
              {label}
            </label>
          ))}
        </fieldset>
      ) : null}
      {column.type === "number" || column.type === "date" ? (
        <>
          {spec.companion ? (
            <fieldset className="grid gap-1">
              <legend className="mb-1 text-xs font-medium">{spec.companion.label}</legend>
              <div className="flex flex-wrap gap-3">
                {spec.companion.options.map((option) => (
                  <label key={option.value} className="flex min-h-11 items-center gap-2 md:min-h-8">
                    <input
                      type="radio"
                      name={`${id}-currency`}
                      checked={currency === option.value}
                      onChange={() => setCurrency(option.value)}
                      className="size-4 accent-[var(--primary)]"
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={`${id}-lo`} className="mb-1 block text-xs font-medium">
                {column.type === "date" ? M.from : M.min}
              </label>
              <input
                id={`${id}-lo`}
                type={column.type === "date" ? "date" : "text"}
                inputMode={column.type === "date" ? undefined : spec.money ? "decimal" : "numeric"}
                value={lo}
                onChange={(e) => setLo(e.target.value)}
                className={field}
              />
            </div>
            <div>
              <label htmlFor={`${id}-hi`} className="mb-1 block text-xs font-medium">
                {column.type === "date" ? M.to : M.max}
              </label>
              <input
                id={`${id}-hi`}
                type={column.type === "date" ? "date" : "text"}
                inputMode={column.type === "date" ? undefined : spec.money ? "decimal" : "numeric"}
                value={hi}
                onChange={(e) => setHi(e.target.value)}
                className={field}
              />
            </div>
          </div>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-err">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm">
          {M.apply}
        </Button>
        {current ? (
          <Button type="button" variant="ghost" size="sm" onClick={clear}>
            {M.clearFilter}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/* ----------------------------------------------------------------------------------------------- */

interface DialogProps {
  id: string;
  spec: ColumnSpec;
  column: TableColumn;
  options: readonly ColumnOption[];
  sortable: boolean;
  canFilter: boolean;
  sortDir: "asc" | "desc" | null;
  filters: Filters;
  place: React.CSSProperties;
  onSort(dir: "asc" | "desc"): void;
  onApply(filters: Filters): void;
  onClose(returnFocus?: boolean): void;
}

function MenuDialog(props: DialogProps) {
  const { id, spec, column, options, sortable, canFilter, sortDir, filters, place } = props;
  const root = React.useRef<HTMLDivElement>(null);

  // Foco adentro al abrir; Escape cierra; Tab no se escapa del menú; un clic afuera o un scroll de la página lo cierra.
  React.useEffect(() => {
    const node = root.current;
    const first = node?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const onScroll = (event: Event) => {
      if (!node?.contains(event.target as Node)) props.onClose(false);
    };
    const onResize = () => props.onClose(false);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [ascLabel, descLabel] = sortLabels(column);

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        aria-hidden="true"
        onPointerDown={() => props.onClose()}
      />
      <div
        ref={root}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-label={M.menuTitle(spec.label)}
        onKeyDown={(event) => dialogKeys(event, root, () => props.onClose())}
        style={place}
        className="fixed z-50 overflow-auto rounded-lg bg-surface p-3 text-sm text-foreground shadow-raised ring-1 ring-border"
      >
        <p className="mb-2 text-xs font-semibold text-muted-foreground">{spec.label}</p>
        {sortable ? (
          <div role="group" aria-label={M.sortGroup} className="grid gap-1">
            {(
              [
                ["asc", ascLabel],
                ["desc", descLabel],
              ] as const
            ).map(([dir, text]) => (
              <button
                key={dir}
                type="button"
                aria-pressed={sortDir === dir}
                onClick={() => props.onSort(dir)}
                className="flex min-h-11 items-center justify-between gap-2 rounded-md px-3 text-left hover:bg-primary-soft hover:text-primary aria-pressed:bg-primary-soft aria-pressed:font-semibold aria-pressed:text-primary md:min-h-9"
              >
                {text}
                {sortDir === dir ? <span className="text-xs">{M.remove}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
        {canFilter ? (
          <ColumnFilterForm
            id={id}
            spec={spec}
            column={column}
            options={options}
            filters={filters}
            separated={sortable}
            onApply={props.onApply}
          />
        ) : null}
      </div>
    </>
  );
}

/* ----------------------------------------------------------------------------------------------- */

/** Encabezado `<th>` de una columna con su menú. `aria-sort` refleja el orden activo. */
export function ColumnHeader({
  spec,
  className,
  ...ref
}: TableRef & { spec: ColumnSpec; className?: string }) {
  const { state } = useTableState(ref);
  const sort = state.sorts.find((s) => s.field === spec.name);
  return (
    <th
      scope="col"
      aria-sort={sort ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
      className={cn("px-3 py-2 font-medium", className)}
    >
      <ColumnMenu spec={spec} variant="header" {...ref} />
    </th>
  );
}

/* ----------------------------------------------------------------------------------------------- */

/** Hoja inferior de las pantallas angostas: fondo que cierra, título, cuerpo con scroll y pie opcional. */
export function Sheet({
  id,
  title,
  onClose,
  footer,
  children,
}: {
  id: string;
  title: string;
  onClose(returnFocus?: boolean): void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const root = React.useRef<HTMLDivElement>(null);
  const titleId = `${id}-title`;

  React.useEffect(() => {
    root.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  }, []);

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-40 bg-brand-950/55"
        aria-hidden="true"
        onPointerDown={() => onClose()}
      />
      <div
        ref={root}
        id={id}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => dialogKeys(event, root, () => onClose())}
        className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-xl bg-surface text-sm text-foreground shadow-raised"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border pr-2 pl-4">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => onClose()}
            aria-label={M.close}
            className="inline-flex size-11 items-center justify-center rounded-full hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-ring"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
        {footer ? <div className="border-t border-border p-3">{footer}</div> : null}
      </div>
    </>,
    document.body,
  );
}

function SortSheet({
  id,
  specs,
  table,
  current,
  onSort,
  onClose,
}: {
  id: string;
  specs: readonly ColumnSpec[];
  table: TableId;
  current: { field: string; dir: "asc" | "desc" };
  onSort(spec: ColumnSpec, dir: "asc" | "desc"): void;
  onClose(returnFocus?: boolean): void;
}) {
  const meta = TABLES[table].columns;
  return (
    <Sheet id={id} title={M.sortTitle} onClose={onClose}>
      <ul className="grid gap-1">
        {specs.map((spec) => {
          const column = meta[spec.name]!;
          const [ascFull, descFull] = sortLabels(column);
          const [ascShort, descShort] = sortShortLabels(column);
          return (
            <li
              key={spec.name}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
            >
              <span id={`${id}-${spec.name}`} className="font-medium">
                {spec.label}
              </span>
              <div role="group" aria-labelledby={`${id}-${spec.name}`} className="flex gap-1">
                {(
                  [
                    ["asc", ascShort, ascFull],
                    ["desc", descShort, descFull],
                  ] as const
                ).map(([dir, short, full]) => {
                  const pressed = current.field === spec.name && current.dir === dir;
                  return (
                    <button
                      key={dir}
                      type="button"
                      aria-pressed={pressed}
                      aria-label={`${spec.label}: ${full}`}
                      onClick={() => onSort(spec, dir)}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 text-sm ring-1 ring-border ring-inset hover:bg-primary-soft aria-pressed:bg-primary-soft aria-pressed:font-semibold aria-pressed:text-primary aria-pressed:ring-primary focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span aria-hidden="true">{short}</span>
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

function FiltersSheet({
  id,
  specs,
  table,
  filters,
  pageFilters,
  hasActive,
  onApply,
  onClearAll,
  onClose,
}: {
  id: string;
  specs: readonly ColumnSpec[];
  table: TableId;
  filters: Filters;
  pageFilters?: React.ReactNode;
  hasActive: boolean;
  onApply(filters: Filters): void;
  onClearAll(): void;
  onClose(returnFocus?: boolean): void;
}) {
  const meta = TABLES[table].columns;
  const [openName, setOpenName] = React.useState<string | null>(null);
  return (
    <Sheet
      id={id}
      title={M.filtersTitle}
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          {hasActive ? (
            <Button type="button" variant="outline" className="flex-1" onClick={onClearAll}>
              {M.clearAll}
            </Button>
          ) : null}
          <Button type="button" className="flex-1" onClick={() => onClose()}>
            {M.done}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {pageFilters}
        {specs.length > 0 ? (
          <section aria-labelledby={`${id}-cols`}>
            <h3 id={`${id}-cols`} className="mb-1 text-xs font-semibold text-muted-foreground">
              {M.columnFilters}
            </h3>
            <ul className="divide-y divide-border">
              {specs.map((spec) => {
                const column = meta[spec.name]!;
                const filter = filters[spec.name];
                const expanded = openName === spec.name;
                const panel = `${id}-${spec.name}`;
                return (
                  <li key={spec.name}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={expanded ? panel : undefined}
                      onClick={() => setOpenName(expanded ? null : spec.name)}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-md py-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="font-medium">{spec.label}</span>
                      <span
                        className={cn(
                          "min-w-0 truncate text-xs",
                          filter ? "font-semibold text-primary" : "text-muted-foreground",
                        )}
                      >
                        {filter
                          ? describeFilter(
                              filter,
                              spec,
                              column,
                              spec.companion ? filters[spec.companion.name] : undefined,
                            )
                          : M.noFilter}
                      </span>
                    </button>
                    {expanded ? (
                      <div id={panel} className="pb-3">
                        <ColumnFilterForm
                          id={panel}
                          spec={spec}
                          column={column}
                          options={columnOptions(spec, column)}
                          filters={filters}
                          onApply={(next) => {
                            setOpenName(null);
                            onApply(next);
                          }}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </Sheet>
  );
}

/**
 * Barra sobre la tabla.
 * - Menos de 768 px (tarjetas sin encabezado): una fila con «Filtros» (contador) y «Ordenar» (columna y sentido
 *   actuales); cada uno abre una hoja inferior. Los filtros por columna van dentro de la hoja de «Filtros», junto
 *   con el formulario de filtros generales de la pantalla (`pageFilters`).
 * - De 768 a 1179 px: un chip por columna que abre el menú de la columna, y `pageFilters` en línea.
 * - Siempre: los chips de filtros activos con su `×` y «Limpiar todo» (en una sola fila con scroll en móvil).
 */
export function TableToolbar({
  columns,
  extra = [],
  pageFilters,
  pageFiltersActive = false,
  ...ref
}: TableRef & {
  columns: readonly ColumnSpec[];
  /** Columnas que la tabla NO muestra como encabezado: su menú está siempre en la barra, también en pantallas anchas. */
  extra?: readonly string[];
  /** Formulario de filtros generales de la pantalla: en línea desde 768 px, dentro de la hoja «Filtros» en móvil. */
  pageFilters?: React.ReactNode;
  /** El formulario de `pageFilters` tiene algo aplicado (cuenta como un filtro activo). */
  pageFiltersActive?: boolean;
}) {
  const { state, go, pending } = useTableState(ref);
  const [panel, setPanel] = React.useState<"filters" | "sort" | null>(null);
  const filtersTrigger = React.useRef<HTMLButtonElement>(null);
  const sortTrigger = React.useRef<HTMLButtonElement>(null);
  const baseId = React.useId();
  const meta = TABLES[ref.table].columns;
  const defaultSort = TABLES[ref.table].defaultSort;
  const filters = state.filters as Filters;
  const active = columns.filter((spec) => filters[spec.name] !== undefined);
  const sortedBySomething = state.sorts.some(
    (s) => s.field !== defaultSort.field || s.dir !== defaultSort.dir,
  );
  const sortableSpecs = columns.filter((spec) => isSortable(meta[spec.name]!));
  const filterableSpecs = columns.filter((spec) => canFilterColumn(spec, meta[spec.name]!));
  const activeCount = active.length + (pageFiltersActive ? 1 : 0);
  const current = state.sorts[0] ?? defaultSort;
  const currentLabel = columns.find((spec) => spec.name === current.field)?.label;

  function removeFilter(spec: ColumnSpec) {
    const next = { ...filters };
    delete next[spec.name];
    if (spec.companion) delete next[spec.companion.name];
    go({ ...state, filters: next });
  }

  function closePanel(returnFocus = true) {
    const which = panel;
    setPanel(null);
    if (returnFocus) (which === "sort" ? sortTrigger : filtersTrigger).current?.focus();
  }

  function applySort(spec: ColumnSpec, dir: "asc" | "desc") {
    const same = state.sorts.find((s) => s.field === spec.name)?.dir === dir;
    go({ ...state, sorts: same ? [] : [{ field: spec.name, dir }] });
    closePanel();
  }

  const showFiltersButton = pageFilters !== undefined || filterableSpecs.length > 0;
  const showSortButton = sortableSpecs.length > 0;
  const barButton = "chip min-w-0 flex-1 justify-center ring-1 ring-brand-100 ring-inset";

  return (
    <div className="space-y-2" data-testid="table-toolbar">
      {pageFilters !== undefined && panel !== "filters" ? (
        <div className="hidden md:block">{pageFilters}</div>
      ) : null}

      {showFiltersButton || showSortButton ? (
        <div className="flex gap-2 md:hidden" data-testid="table-toolbar-mobile">
          {showFiltersButton ? (
            <button
              ref={filtersTrigger}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={panel === "filters"}
              aria-controls={panel === "filters" ? `${baseId}-filters` : undefined}
              data-active={activeCount > 0 ? "true" : undefined}
              onClick={() => setPanel(panel === "filters" ? null : "filters")}
              className={cn(
                barButton,
                "data-[active=true]:bg-primary-soft data-[active=true]:text-primary",
              )}
            >
              <FilterIcon active={activeCount > 0} />
              <span>{M.filtersButton}</span>
              {activeCount > 0 ? (
                <>
                  <span
                    aria-hidden="true"
                    className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-white"
                  >
                    {activeCount}
                  </span>
                  <span className="sr-only">({M.activeCount(activeCount)})</span>
                </>
              ) : null}
            </button>
          ) : null}
          {showSortButton ? (
            <button
              ref={sortTrigger}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={panel === "sort"}
              aria-controls={panel === "sort" ? `${baseId}-sort` : undefined}
              aria-label={M.sortButtonLabel(
                currentLabel,
                current.dir === "asc" ? M.statusAsc : M.statusDesc,
              )}
              data-active={sortedBySomething ? "true" : undefined}
              onClick={() => setPanel(panel === "sort" ? null : "sort")}
              className={cn(
                barButton,
                "data-[active=true]:bg-primary-soft data-[active=true]:text-primary",
              )}
            >
              <SortIcon dir={current.dir} />
              <span aria-hidden="true" className="truncate">
                {currentLabel
                  ? `${currentLabel} ${current.dir === "asc" ? "↑" : "↓"}`
                  : M.sortButton}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      <div className={cn("max-md:hidden", extra.length > 0 ? undefined : "min-[1180px]:hidden")}>
        <p id={`${ref.table}-cols`} className="mb-1 text-xs font-medium text-muted-foreground">
          {M.toolbarTitle}
        </p>
        <ul aria-labelledby={`${ref.table}-cols`} className="flex flex-wrap gap-2">
          {columns
            .filter((spec) => isSortable(meta[spec.name]!) || meta[spec.name]!.filterable !== false)
            .map((spec) => (
              <li
                key={spec.name}
                className={extra.includes(spec.name) ? undefined : "min-[1180px]:hidden"}
              >
                <ColumnMenu spec={spec} variant="chip" {...ref} />
              </li>
            ))}
        </ul>
      </div>

      {active.length > 0 || sortedBySomething ? (
        <div className="flex items-center gap-2 max-md:flex-nowrap max-md:overflow-x-auto md:flex-wrap">
          {active.length > 0 ? (
            <ul
              aria-label={M.activeFilters}
              className="flex items-center gap-2 max-md:flex-nowrap md:flex-wrap"
            >
              {active.map((spec) => (
                <li
                  key={spec.name}
                  className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-primary-soft py-1 pr-1 pl-3 text-xs whitespace-nowrap text-primary max-md:min-h-11 max-md:py-0"
                >
                  <span>
                    <span className="font-semibold">{spec.label}:</span>{" "}
                    {describeFilter(
                      filters[spec.name]!,
                      spec,
                      meta[spec.name]!,
                      spec.companion ? filters[spec.companion.name] : undefined,
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeFilter(spec)}
                    aria-label={M.removeFilter(spec.label)}
                    className="inline-flex size-7 items-center justify-center rounded-full hover:bg-white focus-visible:outline-2 focus-visible:outline-ring max-md:size-11"
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      width="12"
                      height="12"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3"
                      strokeLinecap="round"
                    >
                      <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            onClick={() => go({ sorts: [], filters: {} })}
            className="min-h-9 shrink-0 rounded-full px-3 text-xs font-medium whitespace-nowrap text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
          >
            {M.clearAll}
          </button>
        </div>
      ) : null}

      {pending ? (
        <span className="sr-only" role="status">
          {M.updating}
        </span>
      ) : null}

      {panel === "filters" ? (
        <FiltersSheet
          id={`${baseId}-filters`}
          specs={filterableSpecs}
          table={ref.table}
          filters={filters}
          pageFilters={pageFilters}
          hasActive={activeCount > 0 || sortedBySomething}
          onApply={(next) => go({ ...state, filters: next })}
          onClearAll={() => go({ sorts: [], filters: {} })}
          onClose={closePanel}
        />
      ) : null}
      {panel === "sort" ? (
        <SortSheet
          id={`${baseId}-sort`}
          specs={sortableSpecs}
          table={ref.table}
          current={current}
          onSort={applySort}
          onClose={closePanel}
        />
      ) : null}
    </div>
  );
}
