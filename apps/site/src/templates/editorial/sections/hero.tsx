import Image from "next/image";
import { sectionText } from "../../behavior";
import type { HeroViewProps } from "../../types";
import { ED_WRAP } from "../ui";

/**
 * Portada de revista (es el `h1` de la home): la foto a sangre ocupa toda la pantalla, con un velo del color de
 * contraste del tema (el texto `on-contrast` siempre cumple AA) y un marco fino interior. El titular, enorme y en
 * serif liviana, se apoya en la base; la bajada va a su derecha en pantallas anchas. La busqueda rapida (`search`) es
 * una hoja de papel que monta sobre el borde inferior de la foto. Sin foto: superficie de contraste con el mismo marco.
 */
export function EditorialHero({ props, locale, defaultLocale, imageSrc, search }: HeroViewProps) {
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
              fetchPriority="high"
              className="-z-20 object-cover"
            />
            <div
              aria-hidden="true"
              className="from-contrast/95 via-contrast/60 to-contrast/15 absolute inset-0 -z-10 bg-gradient-to-t"
            />
          </>
        ) : (
          <div
            aria-hidden="true"
            className="from-primary/40 absolute inset-0 -z-10 bg-gradient-to-br to-transparent"
          />
        )}
        <div
          aria-hidden="true"
          className="border-on-contrast/35 pointer-events-none absolute inset-5 -z-10 hidden border sm:block"
        />
        <div
          className={`${ED_WRAP} flex min-h-[32rem] flex-col justify-end pt-24 ${
            hasSearch ? "pb-32 sm:pb-40" : "pb-16 sm:pb-24"
          } sm:min-h-[40rem] lg:min-h-[46rem]`}
        >
          <div
            data-enter=""
            className="grid items-end gap-x-12 gap-y-6 lg:grid-cols-12 lg:[&>*:first-child]:col-span-12"
          >
            <span aria-hidden="true" className="bg-on-contrast block h-px w-16 sm:w-24" />
            <h1 className="font-heading text-[clamp(2.75rem,1.2rem+7vw,6.5rem)] leading-[0.96] font-light tracking-[-0.035em] text-balance lg:col-span-9">
              {sectionText(props.headline, locale, defaultLocale)}
            </h1>
            {subheadline ? (
              <p className="text-on-contrast/90 max-w-[34ch] text-lg text-pretty sm:text-xl lg:col-span-3 lg:pb-3">
                {subheadline}
              </p>
            ) : null}
          </div>
        </div>
      </div>
      {search ? (
        <div className={`${ED_WRAP} relative z-10 -mt-24 sm:-mt-28`}>
          <div className="bg-background text-foreground p-5 shadow-[0_40px_80px_-40px_color-mix(in_srgb,var(--color-contrast)_70%,transparent)] sm:p-8">
            {search}
          </div>
        </div>
      ) : null}
    </section>
  );
}
