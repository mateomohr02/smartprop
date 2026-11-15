import {
  LOCALE_HREFLANG,
  resolveLocalizedText,
  type Locale,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import Image from "next/image";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { localizedPath } from "@/i18n/routing";
import { blogPath } from "@/lib/routes/blog-routes";
import { listingsPath } from "@/lib/routes/site-routes";
import { MobileMenu, type MenuLink } from "./mobile-menu";

/**
 * Encabezado: logo (Cloudinary; sin logo, el nombre), navegacion (datos, no JSX por item) y selector de idioma
 * si el tenant tiene mas de uno. En pantallas chicas la navegacion es un Sheet (Dialog de shadcn/Radix).
 * El selector lleva a la home de cada idioma; la version de una propiedad en otro idioma se ofrece en su detalle.
 */
export async function SiteHeader({ site, locale }: { site: PublicSiteDto; locale: Locale }) {
  const [t, tp] = await Promise.all([
    getTranslations({ locale, namespace: "layout" }),
    getTranslations({ locale, namespace: "property.languages" }),
  ]);
  const def = site.locales.default;
  const nav: MenuLink[] = [
    { href: localizedPath("/", locale, def), label: t("home") },
    { href: listingsPath(locale, def), label: t("listings") },
    // El enlace al blog solo existe si el plan lo habilita (`capabilities.blog`, D1.1: se oculta, no se borra).
    ...(site.capabilities.blog ? [{ href: blogPath(locale, def), label: t("blog") }] : []),
  ];
  const languages: MenuLink[] =
    site.locales.enabled.length > 1
      ? site.locales.enabled.map((l) => ({
          href: localizedPath("/", l, def),
          label: tp(l),
          lang: LOCALE_HREFLANG[l],
          current: l === locale,
        }))
      : [];

  const logo = site.brand.logo?.light;
  const logoSrc = logo ? mediaBaseUrl(logo.cloudinaryId) : null;
  const logoAlt = (logo && resolveLocalizedText(logo.alt, locale, def)) || site.brand.name;

  return (
    <header className="bg-background text-foreground border-foreground/10 border-b">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link
          href={nav[0]!.href}
          className="inline-flex min-h-11 items-center text-lg font-semibold"
        >
          {logoSrc ? (
            // SVG de marca: se entrega tal cual (sin transformaciones raster), con la altura fija del encabezado.
            <Image
              src={logoSrc}
              alt={logoAlt}
              width={160}
              height={40}
              unoptimized
              className="h-10 w-auto"
            />
          ) : (
            site.brand.name
          )}
        </Link>
        <nav aria-label={t("mainNavigation")} className="hidden md:block">
          <ul className="flex items-center gap-6">
            {nav.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="inline-flex min-h-11 items-center">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {languages.length > 0 ? (
          <nav aria-label={t("languageNav")} className="hidden md:block">
            <ul className="flex items-center gap-2">
              {languages.map((language) => (
                <li key={language.href}>
                  <Link
                    href={language.href}
                    lang={language.lang}
                    hrefLang={language.lang}
                    aria-current={language.current ? "true" : undefined}
                    className="inline-flex min-h-11 items-center px-2 aria-[current=true]:font-bold aria-[current=true]:underline"
                  >
                    {language.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <MobileMenu
          items={nav}
          languages={languages}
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
