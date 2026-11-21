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
        <h2 className="text-center text-2xl font-bold sm:text-4xl">
          {sectionText(props.title, locale, defaultLocale)}
        </h2>
        <ul className="mt-8 grid gap-4 sm:mt-10 sm:grid-cols-2 lg:grid-cols-3">
          {props.items.map((item, index) => (
            <li
              key={index}
              className="bg-background border-line flex flex-col items-center rounded-lg border px-6 py-8 text-center"
            >
              <span className="bg-primary text-on-primary inline-flex size-14 items-center justify-center rounded-full">
                <CheckIcon width={26} height={26} />
              </span>
              <h3 className="mt-5 text-lg font-bold">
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
