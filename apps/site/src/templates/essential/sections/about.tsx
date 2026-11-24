import { resolveLocalizedText } from "@smartprop/shared/site";
import Image from "next/image";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { H2, WRAP } from "../parts";

/**
 * "Quienes somos": titulo a la izquierda, texto plano en parrafos (React lo escapa, T5) y, si hay foto, un cuadro
 * enmarcado a la derecha. La foto lleva su texto alternativo por idioma; sin el, es decorativa.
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
    <section data-section="about" className="bg-background text-foreground pt-10 sm:pt-14">
      <div
        className={`${WRAP} grid gap-x-12 gap-y-4 ${imageSrc ? "lg:grid-cols-[16rem_minmax(0,1fr)_20rem]" : "lg:grid-cols-[16rem_minmax(0,1fr)]"}`}
      >
        <h2 className={H2}>{sectionText(props.title, locale, defaultLocale)}</h2>
        <div className="border-foreground max-w-prose border-t pt-4">
          {paragraphs.map((paragraph, index) => (
            <p key={index} className="text-foreground mb-4 whitespace-pre-line last:mb-0">
              {paragraph}
            </p>
          ))}
        </div>
        {imageSrc ? (
          <div className="bg-surface border-line relative aspect-[4/3] overflow-hidden rounded-md border lg:mt-0">
            <Image
              src={imageSrc}
              alt={imageAlt ?? ""}
              fill
              sizes="(min-width: 1024px) 20rem, 100vw"
              className="object-cover"
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
