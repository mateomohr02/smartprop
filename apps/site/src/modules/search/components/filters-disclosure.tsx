"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CloseIcon, SlidersIcon } from "@/modules/ui/icons";

/**
 * En pantallas chicas los filtros se abren a pantalla completa con un boton (patron de divulgacion: `aria-expanded`
 * y `aria-controls`); el formulario lleva sus botones "Limpiar" y "Aplicar" fijos abajo. Desde `md` el panel esta
 * siempre visible a un costado. Hay UN solo formulario en el documento (los `id` no se duplican): solo cambia como se
 * dibuja. Abierto: Escape lo cierra, el scroll de la pagina se bloquea y el foco vuelve al boton al cerrar.
 */
export const OPEN_FILTERS_EVENT = "sp:open-filters";

export function FiltersDisclosure({
  label,
  closeLabel,
  activeCount = 0,
  brand,
  variant = "listing",
  children,
}: {
  label: string;
  closeLabel: string;
  /** Cantidad de filtros aplicados (se muestra en el boton). */
  activeCount?: number;
  /** Marca ya dibujada por el servidor: la hoja a pantalla completa repite la cabecera de color. */
  brand?: ReactNode;
  /**
   * `listing`: panel fijo a un costado desde `md` (el listado). `home`: sin panel de escritorio; solo la hoja de
   * pantallas chicas, que se arma al abrirla (no duplica los `id` del buscador de la portada) y que tambien abre
   * `OPEN_FILTERS_EVENT` (el boton "Mas filtros" del buscador). El formulario es el MISMO del listado.
   */
  variant?: "listing" | "home";
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const home = variant === "home";

  useEffect(() => {
    if (variant !== "home") return;
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_FILTERS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_FILTERS_EVENT, onOpen);
  }, [variant]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    // Fuera de la portada ocupa todo el alto de su columna: el panel `sticky` necesita lugar dentro de su contenedor
    // para quedar fijo mientras se baja la pagina (si el contenedor mide lo mismo que el panel, se va con la pagina).
    <div className={home ? "flex-1" : "md:h-full"}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(true)}
        className={`sp-btn sp-btn-outline md:hidden ${home ? "sp-btn-sm w-full" : ""}`}
      >
        <SlidersIcon />
        {label}
        {activeCount > 0 ? (
          <span className="bg-primary text-on-primary sp-num inline-flex size-6 items-center justify-center rounded-full text-xs">
            {activeCount}
          </span>
        ) : null}
      </button>
      <div
        id={id}
        role={open ? "dialog" : undefined}
        aria-modal={open ? true : undefined}
        aria-label={open ? label : undefined}
        className={
          open
            ? "sp-sheet bg-background text-foreground fixed inset-0 z-[60] flex flex-col"
            : home
              ? "hidden"
              : "border-line hidden md:sticky md:top-24 md:flex md:max-h-[calc(100dvh-7rem)] md:flex-col md:overflow-hidden md:rounded-xl md:border"
        }
      >
        {open ? (
          <div className="border-line bg-background flex h-16 shrink-0 items-center justify-between border-b px-4 md:hidden">
            {brand ?? <p className="font-heading text-lg font-bold">{label}</p>}
            <button
              ref={closeButton}
              type="button"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
              className="border-line hover:bg-surface inline-flex size-11 items-center justify-center rounded-md border transition-colors"
            >
              <CloseIcon width={26} height={26} />
              <span className="sr-only">{closeLabel}</span>
            </button>
          </div>
        ) : null}
        {home && !open ? null : children}
      </div>
    </div>
  );
}
