import { sectionText } from "@/sections/section-props";
import type { PlainSectionViewProps } from "../../types";

/**
 * Servicios: tarjetas numeradas sobre el fondo de seccion. El dato del servicio (`ServiceItem`) no trae icono, asi que
 * el orden (1, 2, 3...) va en un sello del color secundario. Con menos servicios que columnas, la fila queda alineada
 * a la izquierda bajo el titulo.
 */
export function ClassicServices({
  props,
  locale,
  defaultLocale,
}: PlainSectionViewProps<"services">) {
  return (
    <section data-section="services" className="bg-surface text-foreground py-16 sm:py-24">
      <div className="sp-wrap">
        <h2 className="sp-title max-w-2xl">{sectionText(props.title, locale, defaultLocale)}</h2>
        <ul className="mt-8 grid gap-5 sm:mt-12 sm:grid-cols-2 lg:grid-cols-3">
          {props.items.map((item, index) => (
            <li
              key={index}
              className="bg-background border-line rounded-xl border p-6 transition-colors sm:p-7"
            >
              <span
                aria-hidden="true"
                className="bg-secondary text-on-secondary font-heading sp-num inline-flex size-11 items-center justify-center rounded-lg text-lg font-bold"
              >
                {index + 1}
              </span>
              <h3 className="mt-5 text-xl font-bold">
                {sectionText(item.title, locale, defaultLocale)}
              </h3>
              <p className="text-muted mt-2 text-pretty">
                {sectionText(item.description, locale, defaultLocale)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
