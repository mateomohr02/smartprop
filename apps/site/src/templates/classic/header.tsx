import Link from "next/link";
import { BrandMark } from "@/modules/site-shell/components/brand-mark";
import { MobileMenu } from "@/modules/site-shell/components/mobile-menu";
import type { HeaderViewProps } from "../types";

/**
 * Cabecera clara y pegajosa (fondo del tema con leve desenfoque): la marca a la izquierda, la navegacion (datos, no
 * JSX por item), el selector de idioma si el tenant tiene mas de uno y el boton de contacto en el color secundario
 * (WhatsApp, o el telefono, o el pie si no hay canal). En pantallas chicas la navegacion es una hoja (Dialog de
 * shadcn/Radix). El selector lleva a la home de cada idioma; la version de una propiedad en otro idioma se ofrece
 * en su detalle.
 */
export function ClassicHeader({
  site,
  locale,
  nav,
  languages,
  cta,
  menuContact,
  menuLabels,
  labels,
}: HeaderViewProps) {
  return (
    <header className="bg-background/90 border-line sticky top-0 z-40 border-b backdrop-blur-md">
      <div className="sp-wrap flex h-16 items-center gap-4 md:h-[4.5rem] md:gap-6">
        <BrandMark site={site} locale={locale} />
        <nav aria-label={labels.mainNavigation} className="ml-4 hidden md:block">
          <ul className="flex items-center gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="hover:bg-surface inline-flex min-h-11 items-center rounded-md px-3.5 text-[0.9375rem] font-semibold transition-colors"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {languages.length > 0 ? (
            <nav aria-label={labels.languageNav} className="hidden md:block">
              <ul className="border-line flex items-center gap-0.5 rounded-full border p-0.5">
                {languages.map((language) => (
                  <li key={language.href}>
                    <Link
                      href={language.href}
                      lang={language.lang}
                      hrefLang={language.lang}
                      title={language.label}
                      aria-current={language.current ? "true" : undefined}
                      className="text-muted hover:text-foreground aria-[current=true]:bg-primary aria-[current=true]:text-on-primary inline-flex min-h-9 min-w-9 items-center justify-center rounded-full px-2.5 text-xs font-bold tracking-wide uppercase transition-colors"
                    >
                      {/* Abreviatura visible; el lector de pantalla lee el nombre completo (sin aria-label: axe exige que
                          el texto visible forme parte del nombre accesible). */}
                      <span aria-hidden="true">{(language.lang ?? "").slice(0, 2)}</span>
                      <span className="sr-only">{language.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          {cta ? (
            <a
              href={cta.href}
              {...(cta.external ? { rel: "noopener noreferrer" } : {})}
              className="sp-btn sp-btn-sm sp-btn-accent"
            >
              {cta.label}
            </a>
          ) : null}
          <MobileMenu
            contact={menuContact}
            items={nav}
            languages={languages}
            brand={<BrandMark site={site} locale={locale} />}
            labels={menuLabels}
          />
        </div>
      </div>
    </header>
  );
}
