"use client";

import { usePathname } from "next/navigation";
import * as React from "react";
import type { NavItem } from "../nav";
import { NavIcon } from "./nav-icons";
import { ShellNav } from "./shell-nav";
import { useScrollLock } from "./use-scroll-lock";

export interface MobileMenuProps {
  navLabel: string;
  items: readonly NavItem[];
  onlyHref?: string;
  /** Contadores del menu por ruta (ver `ShellNav`). */
  badges?: Readonly<Record<string, number>>;
  /** Marca (logo + area) del encabezado del cajon. */
  brand: React.ReactNode;
  /** Usuario y cierre de sesion; se renderiza solo con el cajon abierto. */
  account: React.ReactNode;
}

/**
 * Menu del movil: boton de la barra superior + cajon con `<dialog>` nativo (foco atrapado, Escape cierra, el resto
 * queda inerte). Se cierra al navegar. El contenido solo existe mientras esta abierto, asi no duplica la navegacion
 * ni el cierre de sesion del resto del shell.
 */
export function MobileMenu({ navLabel, items, onlyHref, badges, brand, account }: MobileMenuProps) {
  const pathname = usePathname();
  // Se guarda la ruta en la que se abrio: al navegar deja de coincidir y el cajon se cierra solo.
  const [openedAt, setOpenedAt] = React.useState<string | null>(null);
  const open = openedAt === pathname;
  const setOpen = (value: boolean) => setOpenedAt(value ? pathname : null);
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();

  // El fondo no scrollea con el cajon abierto; al cerrar vuelve a la misma posicion.
  useScrollLock(open);

  React.useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="on-dark -mr-2 flex size-11 items-center justify-center rounded-full text-white transition-colors duration-150 hover:bg-white/15"
      >
        <NavIcon name="menu" className="size-6" />
        <span className="sr-only">Abrir menú</span>
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          // Clic en el fondo (fuera del panel): cierra.
          if (event.target === event.currentTarget) setOpen(false);
        }}
        className="on-dark shell-metal m-0 h-dvh max-h-dvh w-[min(19rem,88vw)] max-w-none overflow-x-hidden overflow-y-auto overscroll-contain p-0 text-sidebar-foreground shadow-raised backdrop:bg-brand-950/60"
      >
        {open ? (
          <div className="flex min-h-full flex-col gap-6 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))]">
            <div className="flex items-center justify-between gap-2">
              <h2 id={titleId} className="min-w-0 text-base font-semibold">
                {brand}
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-white/15"
              >
                <NavIcon name="close" className="size-6" />
                <span className="sr-only">Cerrar menú</span>
              </button>
            </div>
            <ShellNav
              label={navLabel}
              items={items}
              {...(onlyHref ? { onlyHref } : {})}
              {...(badges ? { badges } : {})}
            />
            <div className="mt-auto border-t border-sidebar-border pt-4">{account}</div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
