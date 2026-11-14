"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import type { Messages } from "@/i18n/messages";

/** Textos del menu ya traducidos: el navegador no carga `next-intl`. */
export type MenuLabels = Pick<
  Messages["layout"],
  "openMenu" | "closeMenu" | "menuTitle" | "mainNavigation" | "languageNav"
>;

export interface MenuLink {
  href: string;
  label: string;
  /** Solo en los enlaces de idioma. */
  lang?: string;
  current?: boolean;
}

/** Radix (Dialog) se descarga la primera vez que se abre el menu, no con la pagina. */
const MobileMenuSheet = dynamic(() => import("./mobile-menu-sheet"), { ssr: false });

/**
 * Menu de la cabecera en pantallas chicas: un boton que abre un Sheet (Dialog de Radix: foco atrapado, Escape y
 * retorno del foco, en `mobile-menu-sheet.tsx`). Los enlaces llegan como datos desde el servidor; al elegir uno el
 * menu se cierra. El boton (HTML del servidor) ya es operable antes de que el Sheet se descargue: al hidratar,
 * el primer clic lo monta abierto.
 */
export function MobileMenu({
  items,
  languages,
  labels,
}: {
  items: readonly MenuLink[];
  languages: readonly MenuLink[];
  labels: MenuLabels;
}) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
        className="border-foreground/40 inline-flex min-h-11 items-center rounded-md border px-3 md:hidden"
      >
        {labels.openMenu}
      </button>
      {opened ? (
        <MobileMenuSheet
          items={items}
          languages={languages}
          open={open}
          onOpenChange={setOpen}
          onCloseFocus={() => trigger.current?.focus()}
          labels={labels}
        />
      ) : null}
    </>
  );
}
