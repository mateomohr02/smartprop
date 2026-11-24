import Image from "next/image";
import { sectionText } from "@/sections/section-props";
import type { HeroViewProps } from "../../types";

/**
 * Hero (S1), solo presentacion. Es el `h1` de la home. Superficie oscura del color de contraste del tema: con imagen
 * de fondo (Cloudinary, es el LCP: se precarga) lleva un velo de ese mismo color para que el texto cumpla el contraste;
 * sin imagen, un fondo de contraste con luces del primario y el terciario. El titular va alineado a la izquierda y
 * `search` (la busqueda rapida: un `<form method="get">` hacia el listado) es una tarjeta que se apoya sobre el borde
 * inferior de la portada.
 */
export function ClassicHero({ props, locale, defaultLocale, imageSrc, search }: HeroViewProps) {
  const subheadline = sectionText(props.subheadline, locale, defaultLocale);
  const hasSearch = Boolean(search);
  return (
    <section data-section="hero" {...(hasSearch ? { "data-has-search": "" } : {})}>
      <div className="bg-contrast text-on-contrast relative isolate overflow-hidden">
        {imageSrc ? (
          <>
            <Image
              src={imageSrc}
              alt=""
              fill
              sizes="100vw"
              preload
              className="-z-20 object-cover"
            />
            <div aria-hidden="true" className="sp-hero-scrim absolute inset-0 -z-10" />
          </>
        ) : (
          <div aria-hidden="true" className="sp-hero-ground absolute inset-0 -z-10" />
        )}
        <div
          className={`sp-wrap pt-14 sm:pt-24 ${hasSearch ? "pb-36 sm:pb-44" : "pb-14 sm:pb-24"}`}
        >
          <div data-enter="" className="max-w-3xl">
            <span aria-hidden="true" className="bg-secondary mb-6 block h-1 w-14 rounded-full" />
            <h1 className="sp-display text-balance">
              {sectionText(props.headline, locale, defaultLocale)}
            </h1>
            {subheadline ? (
              <p className="text-on-contrast/90 mt-5 max-w-xl text-lg text-pretty sm:text-xl">
                {subheadline}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      {search ? (
        <div className="sp-wrap relative z-10 -mt-24 sm:-mt-28">
          <div className="bg-background text-foreground border-line rounded-xl border p-4 shadow-2xl shadow-black/15 sm:p-6">
            {search}
          </div>
        </div>
      ) : null}
    </section>
  );
}
