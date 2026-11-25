import Link from "next/link";
import { MobileMenu } from "../behavior";
import type { HeaderViewProps } from "../types";
import { EssentialBrand } from "./brand";

/**
 * Cabecera: marca, navegacion en linea (desde 768 px) con subrayado que se dibuja, idiomas como texto mono (el actual
 * va subrayado, no solo en otro color), el boton de contacto en el color primario y, en pantallas chicas, el menu (hoja
 * de Radix). Fondo del tema y un filete de tinta debajo.
 */
export function EssentialHeader({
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
    <header className="bg-background border-foreground sticky top-0 z-40 border-b">
      <div className="sp-wrap flex h-14 max-w-[84rem] items-center gap-4 md:gap-8">
        <EssentialBrand site={site} locale={locale} />
        <nav aria-label={labels.mainNavigation} className="hidden md:block">
          <ul className="flex items-center gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="sp-link text-foreground inline-flex min-h-11 items-center px-3 text-sm font-semibold"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-2 md:gap-4">
          {languages.length > 0 ? (
            <nav aria-label={labels.languageNav} className="hidden md:block">
              <ul className="flex items-center">
                {languages.map((language) => (
                  <li key={language.href}>
                    <Link
                      href={language.href}
                      lang={language.lang}
                      hrefLang={language.lang}
                      title={language.label}
                      aria-current={language.current ? "true" : undefined}
                      className="ess-num text-muted hover:text-foreground aria-[current=true]:text-foreground inline-flex min-h-11 min-w-9 items-center justify-center px-1.5 text-xs font-medium uppercase transition-colors aria-[current=true]:font-bold aria-[current=true]:underline aria-[current=true]:decoration-2 aria-[current=true]:underline-offset-[6px]"
                    >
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
              className="sp-btn sp-btn-sm sp-btn-primary"
            >
              {cta.label}
            </a>
          ) : null}
          <MobileMenu
            contact={menuContact}
            items={nav}
            languages={languages}
            brand={<EssentialBrand site={site} locale={locale} />}
            labels={menuLabels}
          />
        </div>
      </div>
    </header>
  );
}
