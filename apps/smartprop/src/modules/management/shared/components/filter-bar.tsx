"use client";

import * as React from "react";
import { Sheet } from "@/components/ui/table-controls";
import { SHARED_MESSAGES } from "../messages";

export interface FilterBarProps {
  /** Hay filtros aplicados: el boton del movil lo marca. */
  active?: boolean;
  /** Formulario de filtros (un `<form method="get">`): en linea desde 768 px y dentro de la hoja inferior en el movil. */
  children: React.ReactNode;
}

/**
 * Barra de filtros de las listas de gestion. Desde 768 px el formulario se muestra en linea; en el movil queda detras
 * de un boton «Filtros» que abre una hoja inferior (la misma que usan Leads y Propiedades). El formulario es un GET:
 * los filtros viajan en la URL y funcionan sin JavaScript. Nunca se montan los dos a la vez, asi los campos no
 * repiten sus ids.
 */
export function FilterBar({ active = false, children }: FilterBarProps) {
  const t = SHARED_MESSAGES.filters;
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const sheetId = React.useId();

  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }

  return (
    <div>
      {open ? null : <div className="hidden md:block">{children}</div>}
      <div className="md:hidden">
        <button
          ref={trigger}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="chip min-h-11"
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
          {t.button}
          {active ? <span aria-hidden="true" className="size-2 rounded-full bg-primary" /> : null}
          {active ? <span className="sr-only">{t.active}</span> : null}
        </button>
      </div>
      {open ? (
        <Sheet id={sheetId} title={t.title} onClose={close}>
          {children}
        </Sheet>
      ) : null}
    </div>
  );
}
