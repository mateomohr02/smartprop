"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { MenuLink } from "./mobile-menu";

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
}: {
  items: readonly MenuLink[];
  languages: readonly MenuLink[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseFocus: () => void;
}) {
  const t = useTranslations("layout");
  const close = () => onOpenChange(false);
  const link = "flex min-h-11 items-center text-lg";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="bg-background text-foreground inset-y-0 right-0 flex w-72 max-w-full flex-col gap-4 p-4 shadow-lg"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseFocus();
        }}
      >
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
