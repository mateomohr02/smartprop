"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

export interface FilterDisclosureProps {
  /** Texto del boton que abre y cierra los filtros en el movil. */
  label?: string;
  /** Hay filtros aplicados: arranca abierto y el boton lo marca. */
  active?: boolean;
  children: React.ReactNode;
}

/**
 * En el movil los filtros no ocupan la pantalla: quedan detras de un chip "Filtros" (boton con `aria-expanded`).
 * Desde 768 px el formulario se muestra siempre. El contenido sigue en el DOM, asi el formulario GET funciona igual.
 */
export function FilterDisclosure({
  label = "Filtros",
  active = false,
  children,
}: FilterDisclosureProps) {
  const [open, setOpen] = React.useState(active);
  const panelId = React.useId();
  return (
    <div>
      <div className="md:hidden">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className="chip"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 6h16M7 12h10M10 18h4" />
          </svg>
          {label}
          {active ? <span aria-hidden="true" className="size-2 rounded-full bg-primary" /> : null}
          {active ? <span className="sr-only">(hay filtros aplicados)</span> : null}
        </button>
      </div>
      <div id={panelId} className={cn(open ? "mt-3 block" : "hidden", "md:mt-0 md:block")}>
        {children}
      </div>
    </div>
  );
}
