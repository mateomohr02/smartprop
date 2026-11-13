import { sectionText, type SectionComponentProps } from "../section-props";

/**
 * Hero (S1). Es el `h1` de la home. La imagen de fondo (Cloudinary) y el buscador sobre el hero
 * (`showSearch`) los suma M4-04 junto con la pagina; sin imagen el fondo es el color primario del tema.
 */
export function HeroSection({ props, locale, defaultLocale }: SectionComponentProps<"hero">) {
  const subheadline = sectionText(props.subheadline, locale, defaultLocale);
  return (
    <section data-section="hero" className="bg-primary text-on-primary px-4 py-16 sm:py-24">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-3xl font-bold text-balance sm:text-5xl">
          {sectionText(props.headline, locale, defaultLocale)}
        </h1>
        {subheadline ? <p className="mt-4 max-w-2xl text-lg">{subheadline}</p> : null}
      </div>
    </section>
  );
}
