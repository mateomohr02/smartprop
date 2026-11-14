import { LOCALE_HREFLANG, requiresCookieConsent } from "@smartprop/shared/site";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { preconnect } from "react-dom";
import { getMediaConfig, getPublicEnv } from "@/config/env";
import { loadMessages } from "@/i18n/messages";
import { buildThemeCss } from "@/lib/theme/theme-css";
import { themeFontClassName } from "@/lib/theme/fonts";
import { buildRootMetadata } from "@/lib/seo/metadata";
import { loadRouteSite } from "@/lib/site/route-site";
import {
  ConsentManager,
  CookiePreferencesButton,
} from "@/modules/consent/components/consent-manager";
import { CONSENT_EARLY_SCRIPT } from "@/modules/consent/lib/consent-early-script";
import { validatedTrackers } from "@/modules/consent/lib/trackers-config";
import { SiteFooter } from "@/modules/site-shell/components/site-footer";
import { SiteHeader } from "@/modules/site-shell/components/site-header";
import "../globals.css";

/**
 * Sin paginas en el build (las propiedades y la config son datos del tenant: el build no los conoce). Devolver
 * una lista vacia hace que cada pagina se genere en el primer pedido y quede en cache (ISR bajo demanda).
 */
export function generateStaticParams(): Array<{ locale: string }> {
  return [];
}

type LayoutProps = { children: ReactNode; params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Pick<LayoutProps, "params">): Promise<Metadata> {
  const { site } = await loadRouteSite(params);
  return buildRootMetadata(getPublicEnv(), site.brand.name);
}

/**
 * Layout raiz del sitio. Carga la configuracion publicada del tenant una vez (ISR, tag `tenant:<id>:site`) y
 * con ella fija el idioma, inyecta el tema como variables CSS en `:root` y monta el consentimiento de cookies
 * solo si el tenant activa GA4/Pixel/GTM.
 */
export default async function LocaleLayout({ children, params }: LayoutProps) {
  const { site, locale } = await loadRouteSite(params);
  const messages = await loadMessages(locale);
  const consentRequired = requiresCookieConsent(site.tracking);
  // Las fotos salen de Cloudinary (otro origen): abrir la conexion mientras llega el HTML, no al pedir la primera foto.
  if (getMediaConfig().cloudinaryCloudName) preconnect("https://res.cloudinary.com");

  // Solo los textos que usan los componentes de cliente (consentimiento, galeria, mapa, filtros, menu, error).
  const clientMessages = {
    consent: messages.consent,
    gallery: messages.gallery,
    map: messages.map,
    search: messages.search,
    layout: messages.layout,
    error: messages.error,
  };

  return (
    <html lang={LOCALE_HREFLANG[locale]} className={themeFontClassName(site.theme)}>
      <head>
        {/* Valores de un conjunto cerrado y revalidados en buildThemeCss: no hay CSS arbitrario. */}
        <style dangerouslySetInnerHTML={{ __html: buildThemeCss(site.theme) }} />
        {/* Constante propia (sin datos del tenant ni del visitante): ver CONSENT_EARLY_SCRIPT. */}
        {consentRequired ? (
          <script dangerouslySetInnerHTML={{ __html: CONSENT_EARLY_SCRIPT }} />
        ) : null}
      </head>
      <body className="bg-background text-foreground font-body flex min-h-screen flex-col antialiased">
        <a
          href="#contenido"
          className="bg-primary text-on-primary sr-only z-50 px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          {messages.layout.skipToContent}
        </a>
        <NextIntlClientProvider locale={locale} messages={clientMessages}>
          <SiteHeader site={site} locale={locale} />
          <main id="contenido" tabIndex={-1} className="flex-1 outline-none">
            {children}
          </main>
          <SiteFooter
            site={site}
            locale={locale}
            {...(consentRequired ? { cookiePreferences: <CookiePreferencesButton /> } : {})}
          />
          {consentRequired ? <ConsentManager trackers={validatedTrackers(site.tracking)} /> : null}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
