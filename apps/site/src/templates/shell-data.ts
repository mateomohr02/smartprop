import "server-only";
import {
  LOCALE_HREFLANG,
  resolveLocalizedText,
  type Locale,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import { getTranslations } from "next-intl/server";
import { localizedPath } from "@/i18n/routing";
import { legalPath, type LegalKind } from "@/lib/routes/site-routes";
import type { MenuContact, MenuLink } from "@/modules/site-shell/components/mobile-menu";
import { contactCta } from "@/modules/site-shell/lib/contact-cta";
import { mainNav } from "@/modules/site-shell/lib/nav";
import type { FooterViewProps, HeaderViewProps } from "./types";

/**
 * Datos de la cabecera (comportamiento): navegacion segun el plan, idiomas habilitados, destino del boton de
 * contacto y contacto del menu. Son iguales para todas las variantes; la variante solo decide como se ven.
 */
export async function buildHeaderProps(
  site: PublicSiteDto,
  locale: Locale,
): Promise<HeaderViewProps> {
  const [t, tp, tf] = await Promise.all([
    getTranslations({ locale, namespace: "layout" }),
    getTranslations({ locale, namespace: "property.languages" }),
    getTranslations({ locale, namespace: "layout.footer" }),
  ]);
  const def = site.locales.default;
  const nav: MenuLink[] = mainNav(site, locale, {
    home: t("home"),
    listings: t("listings"),
    blog: t("blog"),
  });
  const { contact } = site;
  const hours = resolveLocalizedText(contact.hours, locale, def);
  const cta = contactCta(contact);
  const menuContact: MenuContact | undefined =
    contact.whatsapp || contact.phone || hours
      ? {
          title: tf("contact"),
          ...(contact.whatsapp
            ? { whatsappHref: `https://wa.me/${contact.whatsapp.slice(1)}` }
            : {}),
          whatsappLabel: tf("whatsapp"),
          ...(contact.phone ? { phone: contact.phone } : {}),
          phoneLabel: tf("call"),
          ...(hours ? { hours } : {}),
        }
      : undefined;
  const languages: MenuLink[] =
    site.locales.enabled.length > 1
      ? site.locales.enabled.map((l) => ({
          href: localizedPath("/", l, def),
          label: tp(l),
          lang: LOCALE_HREFLANG[l],
          current: l === locale,
        }))
      : [];
  return {
    site,
    locale,
    defaultLocale: def,
    nav,
    languages,
    cta: cta ? { ...cta, label: t("contactCta") } : null,
    menuContact,
    menuLabels: {
      openMenu: t("openMenu"),
      closeMenu: t("closeMenu"),
      menuTitle: t("menuTitle"),
      mainNavigation: t("mainNavigation"),
      languageNav: t("languageNav"),
    },
    labels: { mainNavigation: t("mainNavigation"), languageNav: t("languageNav") },
  };
}

/** Datos del pie: la misma navegacion del menu, los legales que el tenant cargo y el horario. */
export async function buildFooterProps(
  site: PublicSiteDto,
  locale: Locale,
): Promise<Omit<FooterViewProps, "cookiePreferences">> {
  const [t, tl] = await Promise.all([
    getTranslations({ locale, namespace: "layout.footer" }),
    getTranslations({ locale, namespace: "layout" }),
  ]);
  const def = site.locales.default;
  const legal: Array<{ doc: LegalKind; label: string }> = [
    { doc: "terms", label: t("terms") },
    { doc: "privacy", label: t("privacy") },
    ...(site.legal.cookies ? [{ doc: "cookies" as const, label: t("cookies") }] : []),
  ];
  return {
    site,
    locale,
    defaultLocale: def,
    nav: mainNav(site, locale, { home: tl("home"), listings: tl("listings"), blog: tl("blog") }),
    legalLinks: legal.map((l) => ({ href: legalPath(l.doc, locale, def), label: l.label })),
    hours: resolveLocalizedText(site.contact.hours, locale, def) ?? null,
  };
}
