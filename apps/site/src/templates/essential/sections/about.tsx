import { resolveLocalizedText } from "@smartprop/shared/site";
import Image from "next/image";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { Dim, H2, WRAP } from "../parts";

/**
 * "Quienes somos": una franja del color de superficie entre dos filetes de tinta. El primer parrafo va grande (la
 * frase que resume) y el resto como texto corrido; el texto es plano en parrafos de React (se escapa, T5). Con foto, va
 * en una columna a la derecha con su linea de medida; sin ella, titulo y texto se reparten el ancho.
 */
export function EssentialAbout({ props, locale, defaultLocale }: PlainSectionViewProps<"about">) {
  const paragraphs = sectionText(props.body, locale, defaultLocale)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const imageSrc = props.image ? mediaBaseUrl(props.image.cloudinaryId) : null;
  const imageAlt = props.image
    ? resolveLocalizedText(props.image.alt, locale, defaultLocale)
    : null;
  return (
    <section
      data-section="about"
      className="bg-surface text-foreground border-foreground mt-16 border-y py-12 sm:mt-24 sm:py-20"
    >
      <div className={`${WRAP} grid gap-x-14 gap-y-10 lg:grid-cols-12`}>
        <div
          className={`min-w-0 ${imageSrc ? "lg:col-span-7" : "lg:col-span-12 lg:grid lg:grid-cols-12 lg:gap-x-14"}`}
        >
          <h2 className={`${H2} ${imageSrc ? "" : "lg:col-span-4"}`}>
            {sectionText(props.title, locale, defaultLocale)}
          </h2>
          <div className={`mt-6 max-w-[68ch] ${imageSrc ? "" : "lg:col-span-8 lg:mt-0"}`}>
            {paragraphs.map((paragraph, index) => (
              <p
                key={index}
                className={`whitespace-pre-line ${
                  index === 0
                    ? "text-xl leading-snug font-medium tracking-[-0.01em] sm:text-2xl"
                    : "mt-4 text-[1.0625rem]"
                }`}
              >
                {paragraph}
              </p>
            ))}
          </div>
        </div>
        {imageSrc ? (
          <div className="flex flex-col gap-2 lg:col-span-5">
            <div className="bg-background relative aspect-[4/3] overflow-hidden">
              <Image
                src={imageSrc}
                alt={imageAlt ?? ""}
                fill
                sizes="(min-width: 1024px) 34rem, 100vw"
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
