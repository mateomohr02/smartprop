import Image from "next/image";
import { sectionText } from "../../behavior";
import type { HeroViewProps } from "../../types";
import { H1, WRAP } from "../parts";

/**
 * Hero compacto de herramienta de busqueda: titular corto y, debajo, el buscador como pieza dominante (borde fuerte
 * sobre el fondo de la pagina). Es el `h1` de la home. La imagen de fondo del tenant, si existe, se muestra solo desde
 * 1024 px como un cuadro chico a un costado (nunca como portada a pantalla completa) y no se precarga: en pantallas
 * chicas el LCP es el titular, no una foto.
 */
export function EssentialHero({ props, locale, defaultLocale, imageSrc, search }: HeroViewProps) {
  const subheadline = sectionText(props.subheadline, locale, defaultLocale);
  const hasSearch = Boolean(search);
  return (
    <section
      data-section="hero"
      {...(hasSearch ? { "data-has-search": "" } : {})}
      className="bg-surface border-line border-b"
    >
      <div
        className={`${WRAP} grid gap-8 py-8 sm:py-12 ${imageSrc ? "lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-end lg:gap-12" : ""}`}
      >
        <div className="min-w-0">
          <div data-enter="" className="max-w-3xl">
            <h1 className={`${H1} text-balance sm:text-[2.5rem]`}>
              {sectionText(props.headline, locale, defaultLocale)}
            </h1>
            {subheadline ? (
              <p className="text-muted mt-3 max-w-xl text-base text-pretty sm:text-lg">
                {subheadline}
              </p>
            ) : null}
          </div>
          {search ? (
            <div className="bg-background border-foreground mt-6 rounded-md border p-3 sm:mt-8 sm:p-4">
              {search}
            </div>
          ) : null}
        </div>
        {imageSrc ? (
          <div className="bg-background border-line relative hidden aspect-[4/3] overflow-hidden rounded-md border lg:block">
            <Image
              src={imageSrc}
              alt=""
              fill
              sizes="21rem"
              loading="lazy"
              className="object-cover"
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
