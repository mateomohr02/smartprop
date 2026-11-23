"use client";

import dynamic from "next/dynamic";
import { useRef, useState, type ReactNode } from "react";
import type { Messages } from "@/i18n/messages";
import { MenuIcon } from "@/modules/ui/icons";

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

/** Contacto del tenant que el menu repite debajo de los enlaces (ya resuelto y traducido por el servidor). */
export interface MenuContact {
  title: string;
  whatsappHref?: string;
  whatsappLabel: string;
  phone?: string;
  phoneLabel: string;
  hours?: string;
}

/** Radix (Dialog) se descarga la primera vez que se abre el menu, no con la pagina. */
const MobileMenuSheet = dynamic(() => import("./mobile-menu-sheet"), { ssr: false });

/**
 * Menu de la cabecera en pantallas chicas: un boton que abre un Sheet (Dialog de Radix: foco atrapado, Escape y
 * retorno del foco, en `mobile-menu-sheet.tsx`). Los enlaces llegan como datos desde el servidor; al elegir uno el
 * menu se cierra. El boton (HTML del servidor) ya es operable antes de que el Sheet se descargue: al hidratar,
 * el primer clic lo monta abierto. `brand` es la marca ya dibujada por el servidor: el Sheet repite la cabecera.
 */
export function MobileMenu({
  items,
  languages,
  brand,
  labels,
  contact,
}: {
  items: readonly MenuLink[];
  languages: readonly MenuLink[];
  brand: ReactNode;
  labels: MenuLabels;
  contact?: MenuContact | undefined;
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
        className="border-line hover:bg-surface inline-flex size-11 items-center justify-center rounded-md border transition-colors md:hidden"
      >
        <MenuIcon width={26} height={26} />
        <span className="sr-only">{labels.openMenu}</span>
      </button>
      {opened ? (
        <MobileMenuSheet
          items={items}
          languages={languages}
          brand={brand}
          open={open}
          onOpenChange={setOpen}
          onCloseFocus={() => trigger.current?.focus()}
          labels={labels}
          contact={contact}
        />
      ) : null}
    </>
  );
}
