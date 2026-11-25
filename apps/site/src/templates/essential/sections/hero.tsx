import Image from "next/image";
import { sectionText } from "../../behavior";
import type { HeroViewProps } from "../../types";
import { Dim, WRAP } from "../parts";

/** Tamano del titular segun su largo: un titular de 120 caracteres tiene que entrar igual que uno de 30. */
function headlineSize(length: number, withImage: boolean): string {
  if (length <= 44)
    return withImage
      ? "text-[clamp(2.5rem,1rem+6vw,4.75rem)] leading-[0.96]"
      : "text-[clamp(2.5rem,1rem+7vw,6rem)] leading-[0.95]";
  if (length <= 80) return "text-[clamp(2.25rem,1rem+5vw,4.5rem)] leading-[0.98]";
  return "text-[clamp(1.875rem,1rem+3.4vw,3.25rem)] leading-[1.02]";
}

/**
 * Buscador como una ficha de control: marco de tinta de 2 px sobre el fondo; desde 1280 px el selector de operacion,
 * el tipo, la ubicacion y el boton quedan en una sola linea. El formulario es el de `behavior.ts` (mismos campos y
 * URL): aca solo se le da la piel.
 */
const SEARCH_SKIN =
  "@container bg-background border-foreground border-2 p-4 sm:p-5 [&_.sp-control]:border-foreground @5xl:[&_form]:flex @5xl:[&_form]:items-end @5xl:[&_form]:gap-6 @5xl:[&_form>div.grid]:mt-0 @5xl:[&_form>div.grid]:flex-1";

/**
 * Portada de herramienta: un titular enorme y apretado, la bajada al costado y el buscador debajo, a todo el ancho. Es
 * el `h1` de la home. Con foto de portada (opcional): una columna a la derecha desde 1024 px, con su linea de medida
 * debajo; en pantallas chicas va despues del buscador y es perezosa (nunca el LCP de mobile, que es el titular).
 */
export function EssentialHero({ props, locale, defaultLocale, imageSrc, search }: HeroViewProps) {
  const headline = sectionText(props.headline, locale, defaultLocale);
  const subheadline = sectionText(props.subheadline, locale, defaultLocale);
  const hasSearch = Boolean(search);
  return (
    <section
      data-section="hero"
      {...(hasSearch ? { "data-has-search": "" } : {})}
      className="bg-background text-foreground border-foreground border-b"
    >
      <div
        className={`${WRAP} grid gap-x-14 pt-10 pb-12 sm:pt-14 sm:pb-14 lg:pt-20 lg:pb-16 ${imageSrc ? "lg:grid-cols-[minmax(0,1fr)_24rem]" : ""}`}
      >
        <div className="min-w-0">
          <div
            data-enter=""
            className={`grid gap-x-12 gap-y-5 ${imageSrc ? "" : "xl:grid-cols-12 xl:items-end"}`}
          >
            <h1
              className={`font-bold tracking-[-0.04em] text-balance ${headlineSize(headline.length, Boolean(imageSrc))} ${imageSrc ? "" : subheadline ? "xl:col-span-8" : "xl:col-span-12"}`}
            >
              {headline}
            </h1>
            {subheadline ? (
              <p
                className={`text-muted max-w-[36ch] text-lg text-pretty sm:text-xl ${imageSrc ? "" : "xl:col-span-4 xl:pb-2"}`}
              >
                {subheadline}
              </p>
            ) : null}
          </div>
          {search ? <div className={`mt-8 sm:mt-12 ${SEARCH_SKIN}`}>{search}</div> : null}
        </div>
        {imageSrc ? (
          <div className="mt-10 flex flex-col gap-2 lg:mt-0">
            <div className="bg-surface relative aspect-[16/9] w-full overflow-hidden sm:aspect-[21/9] lg:aspect-auto lg:min-h-[26rem] lg:flex-1">
              <Image
                src={imageSrc}
                alt=""
                fill
                sizes="(min-width: 1024px) 24rem, 100vw"
                loading="lazy"
                className="object-cover"
              />
            </div>
            <Dim className="text-foreground w-full" />
          </div>
        ) : null}
      </div>
    </section>
  );
}
