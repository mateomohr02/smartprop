"use client";

import Link from "next/link";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { ArrowRightIcon, CloseIcon } from "@/modules/ui/icons";
import type { MenuLabels, MenuLink } from "./mobile-menu";

/**
 * El Sheet del menu movil (Dialog de Radix: foco atrapado, Escape y retorno del foco). Vive en su propio archivo
 * porque `MobileMenu` lo carga recien cuando el visitante abre el menu: Radix no entra al JavaScript inicial de
 * ninguna pagina (LCP, NF-02).
 */
export default function MobileMenuSheet({
  items,
  languages,
  open,
  onOpenChange,
  onCloseFocus,
  labels: t,
}: {
  items: readonly MenuLink[];
  languages: readonly MenuLink[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseFocus: () => void;
  labels: MenuLabels;
}) {
  const close = () => onOpenChange(false);
  const link =
    "border-line flex min-h-14 items-center justify-between border-b font-heading text-xl font-semibold";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="bg-background text-foreground inset-0 flex flex-col overflow-y-auto px-4 pb-8"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseFocus();
        }}
      >
        <div className="flex h-16 shrink-0 items-center justify-between">
          <DialogTitle className="text-muted text-sm font-semibold tracking-wide uppercase">
            {t.menuTitle}
          </DialogTitle>
          <DialogClose className="border-line hover:bg-surface inline-flex size-11 items-center justify-center rounded-md border transition-colors">
            <CloseIcon width={22} height={22} />
            <span className="sr-only">{t.closeMenu}</span>
          </DialogClose>
        </div>
        <DialogDescription className="sr-only">{t.mainNavigation}</DialogDescription>
        <nav aria-label={t.mainNavigation} className="mt-2">
          <ul className="border-line border-t">
            {items.map((item) => (
              <li key={item.href}>
                <Link href={item.href} onClick={close} className={link}>
                  {item.label}
                  <ArrowRightIcon className="text-muted" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {languages.length > 0 ? (
          <nav aria-label={t.languageNav} className="mt-8">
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
