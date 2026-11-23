"use client";

import { SlidersIcon } from "@/modules/ui/icons";
import { OPEN_FILTERS_EVENT } from "./filters-disclosure";

/**
 * Boton del buscador de la portada que abre el panel completo de filtros (la hoja de `FiltersDisclosure` en su
 * variante `home`). Se comunica por un evento del navegador: el buscador es un `<form>` y la hoja contiene OTRO
 * formulario, asi que no pueden anidarse. Sin JavaScript el buscador rapido sigue funcionando (form GET).
 */
export function OpenFiltersButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      className="sp-btn sp-btn-outline w-full"
      onClick={() => window.dispatchEvent(new Event(OPEN_FILTERS_EVENT))}
    >
      <SlidersIcon />
      {label}
    </button>
  );
}
