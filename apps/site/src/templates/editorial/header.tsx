import Link from "next/link";
import { MobileMenu } from "../behavior";
import type { HeaderViewProps } from "../types";
import { EditorialBrand } from "./brand";
import { ED_LABEL, ED_WRAP } from "./ui";

/**
 * Cabecera de revista: la marca al centro (desde 1024 px; antes, a la izquierda), la navegacion a su izquierda en
 * versalitas, y a la derecha los idiomas (siglas con un filete bajo el activo) y el contacto como boton de filo.
 * Pegajosa, sobre el fondo del tema (sin transparencias), con un filete abajo. En pantallas chicas la navegacion es la hoja del
 * `MobileMenu` (comportamiento compartido).
 */
export function EditorialHeader({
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
    <header className="bg-background border-line sticky top-0 z-40 border-b">
      <div
        className={`${ED_WRAP} flex h-16 items-center justify-between gap-3 sm:gap-6 md:h-20 lg:grid lg:grid-cols-[1fr_auto_1fr]`}
      >
        <EditorialBrand site={site} locale={locale} className="lg:col-start-2 lg:row-start-1" />
        <nav
          aria-label={labels.mainNavigation}
          className="hidden md:mr-auto md:block lg:col-start-1 lg:row-start-1"
        >
          <ul className="flex items-center gap-x-6 lg:gap-x-8">
            {nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`sp-link inline-flex min-h-11 items-center ${ED_LABEL}`}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex shrink-0 items-center gap-3 sm:gap-5 lg:col-start-3 lg:row-start-1 lg:justify-self-end">
          {languages.length > 0 ? (
            <nav aria-label={labels.languageNav} className="hidden md:block">
              <ul className="flex items-center gap-1">
                {languages.map((language) => (
                  <li key={language.href}>
                    <Link
                      href={language.href}
                      lang={language.lang}
                      hrefLang={language.lang}
                      title={language.label}
                      aria-current={language.current ? "true" : undefined}
                      className={`text-muted hover:text-foreground aria-[current=true]:text-foreground aria-[current=true]:border-foreground inline-flex min-h-11 min-w-10 items-center justify-center border-b-2 border-transparent px-1 transition-colors ${ED_LABEL}`}
                    >
                      {/* Abreviatura visible; el lector de pantalla lee el nombre completo. */}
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
              className={`border-foreground hover:bg-foreground hover:text-background inline-flex min-h-11 items-center border px-3.5 transition-colors duration-200 sm:px-5 active:translate-y-px ${ED_LABEL}`}
            >
              {cta.label}
            </a>
          ) : null}
          <MobileMenu
            contact={menuContact}
            items={nav}
            languages={languages}
            brand={<EditorialBrand site={site} locale={locale} />}
            labels={menuLabels}
          />
        </div>
      </div>
    </header>
  );
}
