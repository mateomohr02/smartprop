"use client";

import { useRef } from "react";

/**
 * Selector de orden del listado (D41), siempre visible junto a la cantidad de resultados. Es un `<form method="get">`
 * con los demas filtros como campos ocultos: sin JavaScript se envia con el boton; con JavaScript, al elegir una
 * opcion se envia solo. El orden nuevo vuelve a la pagina 1. Las publicaciones destacadas siempre van primero: lo
 * resuelve la API, no este componente.
 */
export function SortSelect({
  action,
  label,
  submitLabel,
  name,
  value,
  options,
  hidden,
}: {
  action: string;
  label: string;
  submitLabel: string;
  /** Nombre del parametro de la URL (`orden`). */
  name: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  /** Resto de los parametros de la URL (filtros y vista) que deben conservarse. */
  hidden: ReadonlyArray<readonly [string, string]>;
}) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} method="get" action={action} className="flex items-center gap-2">
      {hidden.map(([key, val]) => (
        <input key={`${key}=${val}`} type="hidden" name={key} value={val} />
      ))}
      <label htmlFor="listing-sort" className="text-muted text-sm font-semibold whitespace-nowrap">
        {label}
      </label>
      <select
        id="listing-sort"
        name={name}
        defaultValue={value}
        onChange={() => form.current?.requestSubmit()}
        className="sp-control w-auto min-w-0"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <noscript>
        <button type="submit" className="sp-btn sp-btn-outline sp-btn-sm">
          {submitLabel}
        </button>
      </noscript>
    </form>
  );
}
