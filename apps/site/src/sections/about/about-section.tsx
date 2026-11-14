import Image from "next/image";
import { resolveLocalizedText } from "@smartprop/shared/site";
import { mediaBaseUrl } from "@/lib/images/media-url";
import { sectionText, type SectionComponentProps } from "../section-props";

/**
 * "Quienes somos". Texto plano: los parrafos se separan con una linea en blanco y React lo escapa (T5). La
 * imagen (Cloudinary) lleva su texto alternativo por idioma; sin texto alternativo es decorativa.
 */
export function AboutSection({ props, locale, defaultLocale }: SectionComponentProps<"about">) {
  const paragraphs = sectionText(props.body, locale, defaultLocale)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const imageSrc = props.image ? mediaBaseUrl(props.image.cloudinaryId) : null;
  const imageAlt = props.image
    ? resolveLocalizedText(props.image.alt, locale, defaultLocale)
    : null;
  return (
    <section data-section="about" className="bg-background text-foreground px-4 py-12 sm:py-16">
      <div
        className={`mx-auto max-w-6xl ${imageSrc ? "grid items-center gap-8 md:grid-cols-2" : "max-w-3xl"}`}
      >
        <div>
          <h2 className="text-2xl font-semibold sm:text-3xl">
            {sectionText(props.title, locale, defaultLocale)}
          </h2>
          {paragraphs.map((paragraph, index) => (
            <p key={index} className="mt-4 whitespace-pre-line">
              {paragraph}
            </p>
          ))}
        </div>
        {imageSrc ? (
          <div className="bg-surface relative aspect-[4/3] overflow-hidden rounded-md">
            <Image
              src={imageSrc}
              alt={imageAlt ?? ""}
              fill
              sizes="(min-width: 768px) 50vw, 100vw"
              className="object-cover"
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
