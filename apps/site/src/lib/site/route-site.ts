import "server-only";
import type { Locale, PublicSiteDto } from "@smartprop/shared/site";
import { notFound } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { resolveRouteLocale } from "@/i18n/routing";
import { getRequestSite, type PreviewState } from "@/lib/preview/request-site";

export interface RouteSite {
  site: PublicSiteDto;
  /** Idioma efectivo de la pagina (nunca `_default`). */
  locale: Locale;
  defaultLocale: Locale;
  /** Vista previa del borrador (draft mode): `null` en una visita normal. */
  preview: PreviewState;
}

/**
 * Punto de entrada de todo layout, pagina y `generateMetadata` bajo `[locale]`: carga la configuracion publicada
 * (tags `tenant:<id>:site`) o, con el draft mode activo y su sesion, el borrador de esa sesion; resuelve el segmento
 * a un idioma habilitado (404 si no lo esta: sin la feature `i18n`, `/pt/...` no existe) y fija el idioma de
 * next-intl para que la pagina siga siendo estatica (ISR) en el camino normal.
 */
export async function loadRouteSite(params: Promise<{ locale: string }>): Promise<RouteSite> {
  const { locale: segment } = await params;
  const { site, preview } = await getRequestSite();
  const locale = resolveRouteLocale(segment, site.locales);
  if (!locale) notFound();
  setRequestLocale(locale);
  return { site, locale, defaultLocale: site.locales.default, preview };
}
