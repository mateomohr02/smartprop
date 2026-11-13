"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { FormField } from "./form-field";
import { Input } from "./input";

export interface ComboboxItem {
  id: string;
  label: string;
  /** Texto secundario (por ejemplo, la ruta "Crespo · Paraná · Entre Ríos"). */
  detail?: string;
}

export type ComboboxSearch = { ok: true; items: ComboboxItem[] } | { ok: false; message: string };

export interface SearchComboboxProps {
  id: string;
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  /** Elemento elegido; `null` si no hay. El texto del campo lo muestra mientras no se edite. */
  value: ComboboxItem | null;
  onSelect: (item: ComboboxItem | null) => void;
  search: (query: string) => Promise<ComboboxSearch>;
  /** Notifica el texto escrito (para que quien usa el campo pueda ofrecer acciones propias). */
  onQueryChange?: (query: string) => void;
  noResultsText: string;
  minChars?: number;
  debounceMs?: number;
}

/**
 * Campo de busqueda con lista de sugerencias (patron ARIA 1.2 "combobox" con "listbox"): flechas para moverse,
 * Enter para elegir, Escape para cerrar. Los resultados se anuncian en una region `status` para lectores de
 * pantalla. Quien lo usa decide como se busca; aca solo se maneja el teclado y el foco.
 */
export function SearchCombobox({
  id,
  label,
  hint,
  error,
  placeholder,
  disabled,
  value,
  onSelect,
  search,
  onQueryChange,
  noResultsText,
  minChars = 2,
  debounceMs = 250,
}: SearchComboboxProps) {
  const [typed, setTyped] = React.useState("");
  const [result, setResult] = React.useState<{
    query: string;
    items: ComboboxItem[];
    failure: string | null;
  } | null>(null);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const listId = `${id}-list`;

  // Con un valor elegido el campo muestra su nombre; al escribir se vuelve al texto de la persona.
  const text = value !== null ? value.label : typed;
  const query = text.trim();
  const enabled = value === null && query.length >= minChars;

  // La funcion de busqueda puede cambiar en cada render: se lee desde una ref para no repetir la busqueda.
  const searchRef = React.useRef(search);
  React.useEffect(() => {
    searchRef.current = search;
  });

  React.useEffect(() => {
    if (!enabled) return;
    let stale = false;
    const timer = setTimeout(() => {
      void searchRef.current(query).then((found) => {
        if (stale) return; // llego tarde: ya se escribio otra cosa
        setResult(
          found.ok
            ? { query, items: found.items, failure: null }
            : { query, items: [], failure: found.message },
        );
      });
    }, debounceMs);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [enabled, query, debounceMs]);

  // Solo valen los resultados de lo que esta escrito ahora.
  const current = enabled && result?.query === query ? result : null;
  const loading = enabled && current === null;
  const failure = current?.failure ?? null;
  const searched = current ? query : "";
  const rows = current?.items ?? [];
  const showList = open && enabled;

  function choose(index: number) {
    const item = rows[index];
    if (!item) return;
    onSelect(item);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((current) => (rows.length === 0 ? -1 : (current + 1) % rows.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => (rows.length === 0 ? -1 : (current - 1 + rows.length) % rows.length));
    } else if (event.key === "Enter" && showList && active >= 0) {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  }

  const status = loading
    ? "Buscando…"
    : failure
      ? failure
      : showList && searched === query
        ? rows.length === 0
          ? noResultsText
          : `${rows.length} ${rows.length === 1 ? "resultado" : "resultados"}`
        : "";

  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      {(control) => (
        <div className="relative">
          <Input
            {...control}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showList}
            aria-controls={listId}
            aria-activedescendant={showList && active >= 0 ? `${id}-opt-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled}
            placeholder={placeholder}
            value={text}
            onChange={(event) => {
              setTyped(event.target.value);
              onQueryChange?.(event.target.value.trim());
              setOpen(true);
              setActive(-1);
              if (value !== null) onSelect(null);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
          />
          <ul
            id={listId}
            role="listbox"
            aria-label={label}
            hidden={!showList || rows.length === 0}
            className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-surface py-1 shadow-md"
          >
            {rows.map((item, index) => (
              <li
                key={item.id}
                id={`${id}-opt-${index}`}
                role="option"
                aria-selected={index === active}
                // `mousedown` (no `click`): el blur del input cerraria la lista antes del clic.
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(index);
                }}
                className={cn("cursor-pointer px-3 py-2 text-sm", index === active && "bg-muted")}
              >
                <span className="block">{item.label}</span>
                {item.detail ? (
                  <span className="block text-xs text-muted-foreground">{item.detail}</span>
                ) : null}
              </li>
            ))}
          </ul>
          <p role="status" className="sr-only">
            {status}
          </p>
          {/* No depende del foco: si el texto apareciera y desapareciera al salir del campo, empujaria el contenido
              de abajo y se perderia el clic en un boton (el clic empieza con la perdida de foco). */}
          {rows.length === 0 && current !== null && !loading ? (
            <p className="mt-1 text-xs text-muted-foreground" aria-hidden="true">
              {failure ?? noResultsText}
            </p>
          ) : null}
        </div>
      )}
    </FormField>
  );
}
