import { CheckIcon } from "@/modules/ui/icons";
import { sectionText, type SectionComponentProps } from "../section-props";

export function ServicesSection({
  props,
  locale,
  defaultLocale,
}: SectionComponentProps<"services">) {
  return (
    <section data-section="services" className="bg-surface text-foreground px-4 py-14 sm:py-20">
      <div className="mx-auto max-w-6xl">
        <h2 className="text-2xl font-bold sm:text-4xl">
          {sectionText(props.title, locale, defaultLocale)}
        </h2>
        <ul className="mt-6 grid gap-4 sm:mt-8 sm:grid-cols-2 lg:grid-cols-3">
          {props.items.map((item, index) => (
            <li key={index} className="bg-background border-line rounded-lg border p-6">
              <span className="bg-primary-soft text-primary inline-flex size-11 items-center justify-center rounded-full">
                <CheckIcon />
              </span>
              <h3 className="mt-4 text-lg font-bold">
                {sectionText(item.title, locale, defaultLocale)}
              </h3>
              <p className="text-muted mt-2">
                {sectionText(item.description, locale, defaultLocale)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
