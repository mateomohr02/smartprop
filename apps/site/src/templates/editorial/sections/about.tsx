import { resolveLocalizedText } from "@smartprop/shared/site";
import Image from "next/image";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { ED_H2, splitParagraphs } from "../ui";

/**
 * «Quienes somos»: la unica seccion que rompe el contenedor. La foto vertical sale a sangre por el borde izquierdo y
 * ocupa la mitad de la pantalla; el texto va en un panel del color de contraste del tema (titular, primer parrafo mas
 * grande con capitular, el resto en lectura). Sin foto, el panel ocupa todo el ancho con el texto centrado. Texto
 * plano: los parrafos se separan con una linea en blanco y React lo escapa (T5). La foto lleva su texto alternativo por
 * idioma o es decorativa.
 */
export function EditorialAbout({ props, locale, defaultLocale }: PlainSectionViewProps<"about">) {
  const paragraphs = splitParagraphs(sectionText(props.body, locale, defaultLocale));
  const imageSrc = props.image ? mediaBaseUrl(props.image.cloudinaryId) : null;
  const imageAlt = props.image
    ? resolveLocalizedText(props.image.alt, locale, defaultLocale)
    : null;
  return (
    <section
      data-section="about"
      className={`bg-contrast text-on-contrast ${imageSrc ? "lg:grid lg:grid-cols-2" : ""}`}
    >
      {imageSrc ? (
        <div className="ed-photo bg-surface relative aspect-[4/5] w-full sm:aspect-[3/2] lg:aspect-auto lg:min-h-[44rem]">
          <Image
            src={imageSrc}
            alt={imageAlt ?? ""}
            fill
            sizes="(min-width: 1024px) 50vw, 100vw"
            className="object-cover"
          />
        </div>
      ) : null}
      <div
        className={`flex items-center px-4 py-20 sm:px-8 sm:py-28 lg:py-32 ${
          imageSrc ? "lg:px-16 xl:px-24" : "justify-center lg:px-12"
        }`}
      >
        <div className="w-full max-w-[36rem]">
          <div className="border-on-contrast border-t-4 border-double pt-6">
            <h2 className={ED_H2}>{sectionText(props.title, locale, defaultLocale)}</h2>
          </div>
          <div className="mt-10 space-y-6">
            {paragraphs.map((paragraph, index) => (
              <p
                key={index}
                className={
                  index === 0
                    ? "ed-lede font-heading text-[1.375rem] leading-[1.45] whitespace-pre-line sm:text-[1.625rem]"
                    : "text-on-contrast/80 text-lg whitespace-pre-line"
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
