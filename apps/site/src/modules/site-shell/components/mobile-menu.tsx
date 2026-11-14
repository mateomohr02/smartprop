"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export interface MenuLink {
  href: string;
  label: string;
  /** Solo en los enlaces de idioma. */
  lang?: string;
  current?: boolean;
}

/**
 * Menu de la cabecera en pantallas chicas: un Sheet (Dialog de Radix: foco atrapado, Escape y retorno del foco).
 * Los enlaces llegan como datos desde el servidor; al elegir uno el menu se cierra.
 */
export function MobileMenu({
  items,
  languages,
}: {
  items: readonly MenuLink[];
  languages: readonly MenuLink[];
}) {
  const t = useTranslations("layout");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const link = "flex min-h-11 items-center text-lg";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="border-foreground/40 inline-flex min-h-11 items-center rounded-md border px-3 md:hidden">
        {t("openMenu")}
      </DialogTrigger>
      <DialogContent className="bg-background text-foreground inset-y-0 right-0 flex w-72 max-w-full flex-col gap-4 p-4 shadow-lg">
        <div className="flex items-center justify-between">
          <DialogTitle className="text-lg font-semibold">{t("menuTitle")}</DialogTitle>
          <DialogClose className="border-foreground/40 min-h-11 rounded-md border px-3">
            {t("closeMenu")}
          </DialogClose>
        </div>
        <DialogDescription className="sr-only">{t("mainNavigation")}</DialogDescription>
        <nav aria-label={t("mainNavigation")}>
          <ul>
            {items.map((item) => (
              <li key={item.href}>
                <Link href={item.href} onClick={close} className={link}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {languages.length > 0 ? (
          <nav aria-label={t("languageNav")} className="border-foreground/20 border-t pt-2">
            <ul>
              {languages.map((language) => (
                <li key={language.href}>
                  <Link
                    href={language.href}
                    lang={language.lang}
                    hrefLang={language.lang}
                    aria-current={language.current ? "true" : undefined}
                    onClick={close}
                    className={link}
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
