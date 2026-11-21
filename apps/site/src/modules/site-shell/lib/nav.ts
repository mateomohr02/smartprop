import type { Locale, PublicSiteDto } from "@smartprop/shared/site";
import { localizedPath } from "@/i18n/routing";
import { blogPath } from "@/lib/routes/blog-routes";
import { listingsPath } from "@/lib/routes/site-routes";

/** Un enlace de navegacion ya resuelto (el menu y el pie son datos mapeados, no JSX por item). */
export interface NavItem {
  href: string;
  label: string;
}

/**
 * Navegacion principal del sitio: Inicio, Propiedades y, solo si el plan lo habilita (`capabilities.blog`, D1.1:
 * se oculta, no se borra), Blog. Servicios, Nosotros y Contacto son secciones de la home o el pie, no paginas.
 */
export function mainNav(
  site: PublicSiteDto,
  locale: Locale,
  labels: { home: string; listings: string; blog: string },
): NavItem[] {
  const def = site.locales.default;
  return [
    { href: localizedPath("/", locale, def), label: labels.home },
    { href: listingsPath(locale, def), label: labels.listings },
    ...(site.capabilities.blog ? [{ href: blogPath(locale, def), label: labels.blog }] : []),
  ];
}
