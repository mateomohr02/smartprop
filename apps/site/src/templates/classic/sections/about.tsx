import Image from "next/image";
import { resolveLocalizedText } from "@smartprop/shared/site";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { sectionText } from "@/sections/section-props";
import type { PlainSectionViewProps } from "../../types";

/**
 * "Quienes somos". Texto plano: los parrafos se separan con una linea en blanco y React lo escapa (T5). La
 * imagen (Cloudinary) lleva su texto alternativo por idioma; sin texto alternativo es decorativa. Un bloque del
 * color terciario asoma detras de la foto.
 */
export function ClassicAbout({ props, locale, defaultLocale }: PlainSectionViewProps<"about">) {
  const paragraphs = sectionText(props.body, locale, defaultLocale)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const imageSrc = props.image ? mediaBaseUrl(props.image.cloudinaryId) : null;
  const imageAlt = props.image
    ? resolveLocalizedText(props.image.alt, locale, defaultLocale)
    : null;
  return (
    <section data-section="about" className="bg-background text-foreground py-16 sm:py-24">
      <div
        className={`sp-wrap ${imageSrc ? "grid items-center gap-12 md:grid-cols-2 lg:gap-20" : "max-w-3xl"}`}
      >
        <div>
          <h2 className="sp-title">{sectionText(props.title, locale, defaultLocale)}</h2>
          {paragraphs.map((paragraph, index) => (
            <p key={index} className="text-muted mt-5 max-w-prose text-lg whitespace-pre-line">
              {paragraph}
            </p>
          ))}
        </div>
        {imageSrc ? (
          <div className="relative order-first md:order-none">
            <div
              aria-hidden="true"
              className="bg-tertiary absolute -right-3 -bottom-3 h-full w-full rounded-xl"
            />
            <div className="bg-surface relative aspect-[4/3] overflow-hidden rounded-xl">
              <Image
                src={imageSrc}
                alt={imageAlt ?? ""}
                fill
                sizes="(min-width: 768px) 50vw, 100vw"
                className="object-cover"
              />
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
