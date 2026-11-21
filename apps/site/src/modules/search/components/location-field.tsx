"use client";

import { useId, useState } from "react";
import type { LocationOption } from "../lib/filter-ui";

/**
 * Selector de "Ubicacion": una sola lista (localidad y, debajo, sus barrios) que se envia como los dos parametros
 * de la URL (`localidad` y `barrio`). Un barrio solo tiene sentido con su localidad (shared lo exige), por eso se
 * separan ac ante el cambio. Sin JavaScript el selector no filtra por ubicacion (el resto del formulario si).
 */
export function LocationField({
  options,
  value,
  selectClassName,
  labels,
  hideHint = false,
  className,
  labelClassName = "mb-1.5 block text-sm font-semibold",
}: {
  options: readonly LocationOption[];
  /** `localidad` o `localidad/barrio` de la URL actual, o `""`. */
  value: string;
  selectClassName: string;
  labels: { location: string; anyLocation: string; locationHint: string };
  /** Oculta el aviso a la vista (sigue disponible para lectores de pantalla): el buscador de la portada es compacto. */
  hideHint?: boolean;
  className?: string | undefined;
  labelClassName?: string;
}) {
  const id = useId();
  const [current, setCurrent] = useState(value);
  const [locality = "", neighborhood = ""] = current.split("/");
  return (
    <div className={className}>
      <label htmlFor={id} className={labelClassName}>
        {labels.location}
      </label>
      <select
        id={id}
        value={current}
        onChange={(event) => setCurrent(event.target.value)}
        aria-describedby={`${id}-hint`}
        className={selectClassName}
      >
        <option value="">{labels.anyLocation}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <input type="hidden" name="localidad" value={locality} />
      <input type="hidden" name="barrio" value={neighborhood} />
      <p id={`${id}-hint`} className={hideHint ? "sr-only" : "text-muted mt-1.5 text-xs"}>
        {labels.locationHint}
      </p>
    </div>
  );
}
