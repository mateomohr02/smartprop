import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { H2, WRAP } from "../parts";

/**
 * Servicios como tabla de dos columnas: el nombre a la izquierda y la descripcion a la derecha, una fila por
 * servicio entre filetes. Sin tarjetas ni iconos.
 */
export function EssentialServices({
  props,
  locale,
  defaultLocale,
}: PlainSectionViewProps<"services">) {
  return (
    <section data-section="services" className="bg-background text-foreground pt-10 sm:pt-14">
      <div className={`${WRAP} grid gap-x-12 gap-y-4 lg:grid-cols-[16rem_minmax(0,1fr)]`}>
        <h2 className={H2}>{sectionText(props.title, locale, defaultLocale)}</h2>
        <ul className="border-foreground border-t">
          {props.items.map((item, index) => (
            <li
              key={index}
              className="border-line grid gap-1 border-b py-4 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-8"
            >
              <h3 className="text-base font-semibold tracking-[-0.01em]">
                {sectionText(item.title, locale, defaultLocale)}
              </h3>
              <p className="text-muted max-w-prose text-pretty">
                {sectionText(item.description, locale, defaultLocale)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
