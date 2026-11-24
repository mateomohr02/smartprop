import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { ED_H2, ED_WRAP } from "../ui";

/**
 * Servicios como indice de revista: el titular a la izquierda (fijo mientras se lee la lista en pantallas anchas) y,
 * a la derecha, una fila por servicio entre filetes con su numero en serif, el titulo y la descripcion.
 */
export function EditorialServices({
  props,
  locale,
  defaultLocale,
}: PlainSectionViewProps<"services">) {
  return (
    <section data-section="services" className="bg-surface text-foreground py-20 sm:py-28 lg:py-32">
      <div className={`${ED_WRAP} grid gap-12 lg:grid-cols-12 lg:gap-x-12`}>
        <div className="lg:col-span-4">
          <div className="border-foreground border-t pt-6 lg:sticky lg:top-28">
            <h2 className={`${ED_H2} text-balance`}>
              {sectionText(props.title, locale, defaultLocale)}
            </h2>
          </div>
        </div>
        <ul className="border-foreground border-t lg:col-span-8">
          {props.items.map((item, index) => (
            <li
              key={index}
              className="border-line grid grid-cols-[3.25rem_1fr] gap-x-4 gap-y-3 border-b py-8 sm:grid-cols-[5rem_1fr_1.1fr] sm:gap-x-8 sm:py-10"
            >
              <span
                aria-hidden="true"
                className="font-heading sp-num text-muted text-3xl leading-none font-light sm:text-4xl"
              >
                {String(index + 1).padStart(2, "0")}
              </span>
              <h3 className="font-heading text-[1.75rem] leading-[1.1] font-normal sm:text-3xl">
                {sectionText(item.title, locale, defaultLocale)}
              </h3>
              <p className="text-muted col-start-2 text-pretty sm:col-start-3">
                {sectionText(item.description, locale, defaultLocale)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
