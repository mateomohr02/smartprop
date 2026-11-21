import { sectionText, type SectionComponentProps } from "../section-props";

/**
 * Servicios: columnas sin caja (regla fina arriba, titulo y texto). El dato del servicio (`ServiceItem`) no trae
 * icono, asi que no se dibuja ninguno. Con menos servicios que columnas, la fila queda centrada bajo el titulo.
 */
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
        <ul className="mt-8 flex flex-wrap justify-center gap-x-10 gap-y-8 sm:mt-12">
          {props.items.map((item, index) => (
            <li
              key={index}
              className="border-foreground/25 w-full border-t pt-5 sm:w-[calc((100%-2.5rem)/2)] lg:w-[calc((100%-5rem)/3)]"
            >
              <h3 className="text-lg font-bold">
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
