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
import { ArrowRightIcon, ClockIcon, CloseIcon, PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import type { MenuContact, MenuLabels, MenuLink } from "./mobile-menu";

/**
 * El Sheet del menu movil (Dialog de Radix: foco atrapado, Escape y retorno del foco). Vive en su propio archivo
 * porque `MobileMenu` lo carga recien cuando el visitante abre el menu: Radix no entra al JavaScript inicial de
 * ninguna pagina (LCP, NF-02). Repite la barra de la cabecera (marca y cierre); debajo, los enlaces grandes, el
 * contacto del tenant y los idiomas.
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
    "font-heading hover:text-primary flex min-h-16 items-center justify-between text-2xl font-bold tracking-tight transition-colors";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sp-sheet bg-background text-foreground inset-0 flex flex-col overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseFocus();
        }}
      >
        <div className="border-line bg-background sticky top-0 z-10 shrink-0 border-b">
          <div className="sp-wrap flex h-16 items-center justify-between">
            <div onClick={close}>{brand}</div>
            <DialogClose className="border-line hover:bg-surface inline-flex size-11 items-center justify-center rounded-md border transition-colors">
              <CloseIcon width={24} height={24} />
              <span className="sr-only">{t.closeMenu}</span>
            </DialogClose>
          </div>
        </div>
        <DialogTitle className="sr-only">{t.menuTitle}</DialogTitle>
        <DialogDescription className="sr-only">{t.mainNavigation}</DialogDescription>
        <nav aria-label={t.mainNavigation} className="sp-wrap pt-4">
          <ul>
            {items.map((item) => (
              <li key={item.href} className="border-line border-b first:border-t">
                <Link href={item.href} onClick={close} className={link}>
                  {item.label}
                  <ArrowRightIcon className="text-secondary" width={22} height={22} />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {contact ? (
          <section aria-label={contact.title} className="sp-wrap pt-8">
            <div className="flex flex-col gap-3">
              {contact.whatsappHref ? (
                <a
                  href={contact.whatsappHref}
                  rel="noopener noreferrer"
                  className="sp-btn sp-btn-primary w-full"
                >
                  <WhatsAppIcon />
                  {contact.whatsappLabel}
                </a>
              ) : null}
              {contact.phone ? (
                <a href={`tel:${contact.phone}`} className="sp-btn sp-btn-outline w-full">
                  <PhoneIcon className="shrink-0" />
                  {contact.phoneLabel}: {contact.phone}
                </a>
              ) : null}
            </div>
            {contact.hours ? (
              <p className="text-muted mt-4 flex items-center gap-2 text-sm">
                <ClockIcon className="shrink-0" />
                {contact.hours}
              </p>
            ) : null}
          </section>
        ) : null}
        {languages.length > 0 ? (
          <nav aria-label={t.languageNav} className="sp-wrap pt-8 pb-10">
            <ul className="flex flex-wrap gap-2">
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
