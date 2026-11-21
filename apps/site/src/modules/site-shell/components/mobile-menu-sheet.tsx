"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { ClockIcon, CloseIcon, PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import type { MenuContact, MenuLabels, MenuLink } from "./mobile-menu";

/**
 * El Sheet del menu movil (Dialog de Radix: foco atrapado, Escape y retorno del foco). Vive en su propio archivo
 * porque `MobileMenu` lo carga recien cuando el visitante abre el menu: Radix no entra al JavaScript inicial de
 * ninguna pagina (LCP, NF-02). Repite la cabecera de color (marca y cierre) y debajo una hoja blanca con los enlaces.
 */
export default function MobileMenuSheet({
  items,
  languages,
  brand,
  open,
  onOpenChange,
  onCloseFocus,
  labels: t,
  contact,
}: {
  items: readonly MenuLink[];
  languages: readonly MenuLink[];
  brand: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseFocus: () => void;
  labels: MenuLabels;
  contact?: MenuContact | undefined;
}) {
  const close = () => onOpenChange(false);
  const link =
    "font-heading hover:bg-surface flex min-h-14 items-center justify-center text-lg font-semibold transition-colors";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sp-sheet bg-background text-foreground inset-0 flex flex-col overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseFocus();
        }}
      >
        <div className="bg-primary text-on-primary sticky top-0 z-10 shrink-0">
          <div className="mx-auto flex h-[4.5rem] max-w-6xl items-center justify-between px-4">
            <div onClick={close}>{brand}</div>
            <DialogClose className="hover:bg-on-primary/12 inline-flex size-11 items-center justify-center rounded-md transition-colors">
              <CloseIcon width={26} height={26} />
              <span className="sr-only">{t.closeMenu}</span>
            </DialogClose>
          </div>
        </div>
        <DialogTitle className="sr-only">{t.menuTitle}</DialogTitle>
        <DialogDescription className="sr-only">{t.mainNavigation}</DialogDescription>
        <nav aria-label={t.mainNavigation} className="px-6 pt-4">
          <ul>
            {items.map((item) => (
              <li key={item.href} className="border-foreground/20 border-b first:border-t">
                <Link href={item.href} onClick={close} className={link}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {contact ? (
          <section aria-label={contact.title} className="px-6 pt-8">
            {contact.whatsappHref ? (
              <a
                href={contact.whatsappHref}
                rel="noopener noreferrer"
                className="bg-primary text-on-primary hover:bg-primary/90 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md px-4 font-semibold transition-colors"
              >
                <WhatsAppIcon />
                {contact.whatsappLabel}
              </a>
            ) : null}
            <ul className="mt-3 text-center">
              {contact.phone ? (
                <li>
                  <a
                    href={`tel:${contact.phone}`}
                    className="hover:bg-surface inline-flex min-h-11 items-center gap-2 rounded-md px-3 font-semibold transition-colors"
                  >
                    <PhoneIcon className="shrink-0" />
                    {contact.phoneLabel}: {contact.phone}
                  </a>
                </li>
              ) : null}
              {contact.hours ? (
                <li className="text-muted flex min-h-11 items-center justify-center gap-2 text-sm">
                  <ClockIcon className="shrink-0" />
                  {contact.hours}
                </li>
              ) : null}
            </ul>
          </section>
        ) : null}
        {languages.length > 0 ? (
          <nav aria-label={t.languageNav} className="px-6 pt-8 pb-10">
            <ul className="flex flex-wrap justify-center gap-2">
              {languages.map((language) => (
                <li key={language.href}>
                  <Link
                    href={language.href}
                    lang={language.lang}
                    hrefLang={language.lang}
                    aria-current={language.current ? "true" : undefined}
                    onClick={close}
                    className="border-line hover:bg-surface aria-[current=true]:bg-primary aria-[current=true]:text-on-primary aria-[current=true]:border-primary inline-flex min-h-11 items-center rounded-full border px-4 font-semibold transition-colors"
                  >
                    {language.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
