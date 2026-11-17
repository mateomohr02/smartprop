"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CloseIcon, SlidersIcon } from "@/modules/ui/icons";

/**
 * En pantallas chicas los filtros se abren a pantalla completa con un boton (patron de divulgacion: `aria-expanded`
 * y `aria-controls`); el formulario lleva sus botones "Limpiar" y "Aplicar" fijos abajo. Desde `md` el panel esta
 * siempre visible a un costado. Hay UN solo formulario en el documento (los `id` no se duplican): solo cambia como se
 * dibuja. Abierto: Escape lo cierra, el scroll de la pagina se bloquea y el foco vuelve al boton al cerrar.
 */
export function FiltersDisclosure({
  label,
  closeLabel,
  activeCount = 0,
  children,
}: {
  label: string;
  closeLabel: string;
  /** Cantidad de filtros aplicados (se muestra en el boton). */
  activeCount?: number;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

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
    <div>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(true)}
        className="border-line hover:bg-surface inline-flex min-h-11 items-center gap-2 rounded-md border px-4 font-semibold transition-colors md:hidden"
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
            ? "bg-background text-foreground fixed inset-0 z-[60] flex flex-col"
            : "border-line hidden md:sticky md:top-20 md:block md:rounded-lg md:border md:p-5"
        }
      >
        {open ? (
          <div className="border-line flex h-16 shrink-0 items-center justify-between border-b px-4 md:hidden">
            <p className="font-heading text-lg font-bold">{label}</p>
            <button
              ref={closeButton}
              type="button"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
              className="border-line hover:bg-surface inline-flex size-11 items-center justify-center rounded-md border transition-colors"
            >
              <CloseIcon width={22} height={22} />
              <span className="sr-only">{closeLabel}</span>
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}
