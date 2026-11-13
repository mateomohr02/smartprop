import { sectionText, type SectionComponentProps } from "../section-props";

export function ServicesSection({
  props,
  locale,
  defaultLocale,
}: SectionComponentProps<"services">) {
  return (
    <section data-section="services" className="bg-surface text-foreground px-4 py-12 sm:py-16">
      <div className="mx-auto max-w-5xl">
        <h2 className="text-2xl font-semibold sm:text-3xl">
          {sectionText(props.title, locale, defaultLocale)}
        </h2>
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {props.items.map((item, index) => (
            <li key={index} className="bg-background rounded-md p-4">
              <h3 className="text-lg font-semibold">
                {sectionText(item.title, locale, defaultLocale)}
              </h3>
              <p className="mt-2">{sectionText(item.description, locale, defaultLocale)}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
