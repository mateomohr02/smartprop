import { sectionText, type SectionComponentProps } from "../section-props";

/** "Quienes somos". Texto plano: los parrafos se separan con una linea en blanco y React lo escapa (T5). La imagen la suma M4-04. */
export function AboutSection({ props, locale, defaultLocale }: SectionComponentProps<"about">) {
  const paragraphs = sectionText(props.body, locale, defaultLocale)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <section data-section="about" className="bg-background text-foreground px-4 py-12 sm:py-16">
      <div className="mx-auto max-w-3xl">
        <h2 className="text-2xl font-semibold sm:text-3xl">
          {sectionText(props.title, locale, defaultLocale)}
        </h2>
        {paragraphs.map((paragraph, index) => (
          <p key={index} className="mt-4 whitespace-pre-line">
            {paragraph}
          </p>
        ))}
      </div>
    </section>
  );
}
