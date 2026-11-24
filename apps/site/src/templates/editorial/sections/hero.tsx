import Image from "next/image";
import { sectionText } from "../../behavior";
import type { HeroViewProps } from "../../types";
import { ED_RULE, ED_WRAP } from "../ui";

const H1 =
  "font-heading text-[clamp(2.75rem,1.4rem+6vw,6rem)] leading-[0.98] font-light tracking-[-0.03em] text-balance";

/**
 * Portada de publicacion (es el `h1` de la home). El titular va sobre el papel, en la serif y sin velo: su contraste es
 * el del tema (texto sobre fondo).
 *  - Con foto: el titular y su bajada arriba; debajo, la foto a sangre (es el LCP: `preload`; asienta su escala una
 *    sola vez al cargar, solo con movimiento permitido). En pantallas anchas la busqueda rapida (`search`) se apoya en
 *    el borde inferior izquierdo con el color del fondo, como una muesca recortada en la foto; en las chicas va debajo.
 *  - Sin foto: portada tipografica. El titular ocupa la columna izquierda; a la derecha, la bajada y, bajo un filete
 *    doble, la busqueda. Todo entra en la primera pantalla.
 */
export function EditorialHero({ props, locale, defaultLocale, imageSrc, search }: HeroViewProps) {
  const headline = sectionText(props.headline, locale, defaultLocale);
  const subheadline = sectionText(props.subheadline, locale, defaultLocale);
  const section = {
    "data-section": "hero",
    ...(search ? { "data-has-search": "" } : {}),
    className: "bg-background text-foreground",
  };

  if (!imageSrc) {
    return (
      <section {...section}>
        <div className={`${ED_WRAP} pt-12 pb-16 sm:pt-16 lg:pt-20 lg:pb-24`}>
          <div
            data-enter=""
            className="grid items-end gap-x-12 gap-y-8 lg:grid-cols-12 lg:[&>*:first-child]:col-span-7"
          >
            <h1 className={H1}>{headline}</h1>
            {subheadline || search ? (
              <div className="lg:col-span-5">
                {subheadline ? (
                  <p className="text-muted max-w-[36ch] text-lg text-pretty sm:text-xl">
                    {subheadline}
                  </p>
                ) : null}
                {search ? (
                  <div className={`${ED_RULE} ${subheadline ? "mt-8" : ""} pt-7`}>{search}</div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section {...section}>
      <div className={`${ED_WRAP} pt-12 sm:pt-16 lg:pt-20`}>
        <div
          data-enter=""
          className="grid items-end gap-x-12 gap-y-6 lg:grid-cols-12 lg:[&>*:first-child]:col-span-9"
        >
          <h1 className={H1}>{headline}</h1>
          {subheadline ? (
            <p className="text-muted max-w-[34ch] text-lg text-pretty sm:text-xl lg:col-span-3 lg:pb-3">
              {subheadline}
            </p>
          ) : null}
        </div>
      </div>
      <div className="relative mt-10 sm:mt-14">
        <div className="bg-contrast relative isolate h-[21rem] overflow-hidden sm:h-[28rem] lg:h-[clamp(26rem,calc(100svh_-_26rem),44rem)]">
          <Image
            src={imageSrc}
            alt=""
            fill
            sizes="100vw"
            preload
            fetchPriority="high"
            className="ed-settle object-cover"
          />
        </div>
        {search ? (
          <div className="lg:absolute lg:inset-x-0 lg:bottom-0">
            <div className={ED_WRAP}>
              <div className="bg-background pt-6 pb-2 sm:pt-8 lg:w-[62%] lg:pt-10 lg:pr-12 lg:pb-10">
                {search}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
