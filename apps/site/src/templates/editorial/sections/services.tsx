import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { ED_H2, ED_RULE, ED_WRAP } from "../ui";

/**
 * Servicios como indice tipografico: el titular a la izquierda (fijo mientras se lee la lista en pantallas anchas) y,
 * a la derecha, una entrada por servicio entre filetes: el titulo en serif grande y su descripcion al lado. Sin
 * numeracion: el orden no lleva informacion.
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
          <div className={`${ED_RULE} pt-6 lg:sticky lg:top-28`}>
            <h2 className={ED_H2}>{sectionText(props.title, locale, defaultLocale)}</h2>
          </div>
        </div>
        <ul className={`${ED_RULE} lg:col-span-8`}>
          {props.items.map((item, index) => (
            <li
              key={index}
              className="border-line grid gap-x-10 gap-y-3 border-b py-8 first:pt-6 sm:grid-cols-[1fr_1.05fr] sm:py-10 sm:first:pt-8"
            >
              <h3 className="font-heading text-[1.875rem] leading-[1.08] font-normal tracking-[-0.015em] text-balance sm:text-[2.25rem]">
                {sectionText(item.title, locale, defaultLocale)}
              </h3>
              <p className="text-muted text-pretty sm:pt-2 sm:text-lg">
                {sectionText(item.description, locale, defaultLocale)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
