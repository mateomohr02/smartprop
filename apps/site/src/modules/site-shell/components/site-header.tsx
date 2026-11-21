import {
  LOCALE_HREFLANG,
  resolveLocalizedText,
  type Locale,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { localizedPath } from "@/i18n/routing";
import { mainNav } from "../lib/nav";
import { BrandMark } from "./brand-mark";
import { MobileMenu, type MenuContact, type MenuLink } from "./mobile-menu";

/**
 * Encabezado en el color primario del tenant (texto `on-primary`): la marca en su placa a la izquierda, la
 * navegacion (datos, no JSX por item) y el selector de idioma si el tenant tiene mas de uno. En pantallas chicas la
 * navegacion es un Sheet (Dialog de shadcn/Radix). El selector lleva a la home de cada idioma; la version de una
 * propiedad en otro idioma se ofrece en su detalle.
 */
export async function SiteHeader({ site, locale }: { site: PublicSiteDto; locale: Locale }) {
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

  return (
    <header className="bg-primary text-on-primary sticky top-0 z-40">
      <div className="mx-auto flex h-[4.5rem] max-w-6xl items-center justify-between gap-4 px-4">
        <BrandMark site={site} locale={locale} />
        <nav aria-label={t("mainNavigation")} className="ml-auto hidden md:block">
          <ul className="flex items-center gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="hover:bg-on-primary/12 inline-flex min-h-11 items-center rounded-md px-3.5 font-semibold transition-colors"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {languages.length > 0 ? (
          <nav aria-label={t("languageNav")} className="hidden md:block">
            <ul className="border-on-primary/30 flex items-center gap-1 border-l pl-3">
              {languages.map((language) => (
                <li key={language.href}>
                  <Link
                    href={language.href}
                    lang={language.lang}
                    hrefLang={language.lang}
                    aria-current={language.current ? "true" : undefined}
                    className="text-on-primary/85 hover:text-on-primary aria-[current=true]:text-on-primary inline-flex min-h-11 items-center px-2 text-sm font-medium transition-colors aria-[current=true]:font-bold aria-[current=true]:underline aria-[current=true]:underline-offset-8"
                  >
                    {language.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <MobileMenu
          contact={menuContact}
          items={nav}
          languages={languages}
          brand={<BrandMark site={site} locale={locale} />}
          labels={{
            openMenu: t("openMenu"),
            closeMenu: t("closeMenu"),
            menuTitle: t("menuTitle"),
            mainNavigation: t("mainNavigation"),
            languageNav: t("languageNav"),
          }}
        />
      </div>
    </header>
  );
}
