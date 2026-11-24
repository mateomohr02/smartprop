import { resolveLocalizedText } from "@smartprop/shared/site";
import Image from "next/image";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { ED_H2, ED_WRAP } from "../ui";

/**
 * «Quienes somos»: una foto vertical a la izquierda con un marco fino desplazado detras, y el texto como un articulo
 * (titular, primer parrafo mas grande con capitular, el resto en lectura). Texto plano: los parrafos se separan con
 * una linea en blanco y React lo escapa (T5). La foto lleva su texto alternativo por idioma o es decorativa.
 */
export function EditorialAbout({ props, locale, defaultLocale }: PlainSectionViewProps<"about">) {
  const paragraphs = sectionText(props.body, locale, defaultLocale)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const imageSrc = props.image ? mediaBaseUrl(props.image.cloudinaryId) : null;
  const imageAlt = props.image
    ? resolveLocalizedText(props.image.alt, locale, defaultLocale)
    : null;
  return (
    <section data-section="about" className="bg-background text-foreground py-20 sm:py-28 lg:py-32">
      <div
        className={`${ED_WRAP} grid items-start gap-14 lg:grid-cols-12 lg:gap-x-12 ${imageSrc ? "" : "lg:[&>div]:col-span-8 lg:[&>div]:col-start-3"}`}
      >
        {imageSrc ? (
          <div className="relative lg:col-span-5">
            <div
              aria-hidden="true"
              className="border-foreground/40 absolute top-5 left-5 hidden h-full w-full border sm:block"
            />
            <div className="ed-photo bg-surface relative aspect-[4/5] w-full">
              <Image
                src={imageSrc}
                alt={imageAlt ?? ""}
                fill
                sizes="(min-width: 1024px) 40vw, 100vw"
                className="object-cover"
              />
            </div>
          </div>
        ) : null}
        <div className={imageSrc ? "lg:col-span-6 lg:col-start-7" : ""}>
          <div className="border-foreground border-t pt-6">
            <h2 className={`${ED_H2} text-balance`}>
              {sectionText(props.title, locale, defaultLocale)}
            </h2>
          </div>
          <div className="mt-10 max-w-[60ch] space-y-6">
            {paragraphs.map((paragraph, index) => (
              <p
                key={index}
                className={
                  index === 0
                    ? "ed-lede font-heading text-[1.375rem] leading-[1.45] whitespace-pre-line sm:text-[1.625rem]"
                    : "text-muted text-lg whitespace-pre-line"
                }
              >
                {paragraph}
              </p>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
