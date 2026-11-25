import { sectionText } from "../../behavior";
import type { PlainSectionViewProps } from "../../types";
import { H2, H3, WRAP } from "../parts";

/** Columnas segun la cantidad, para que ninguna fila quede a medias. */
function columns(count: number): string {
  if (count <= 1) return "max-w-xl";
  if (count === 2) return "sm:grid-cols-2";
  if (count === 4) return "sm:grid-cols-2 xl:grid-cols-4";
  return "sm:grid-cols-2 lg:grid-cols-3";
}

/**
 * Servicios como columnas de especificacion: cada uno abre con una regla de tinta gruesa, el nombre en negrita y su
 * descripcion debajo. Sin tarjetas, iconos ni numeros.
 */
export function EssentialServices({
  props,
  locale,
  defaultLocale,
}: PlainSectionViewProps<"services">) {
  return (
    <section data-section="services" className="bg-background text-foreground pt-16 sm:pt-24">
      <div className={WRAP}>
        <h2 className={`${H2} max-w-[24ch]`}>{sectionText(props.title, locale, defaultLocale)}</h2>
        <ul className={`mt-8 grid gap-x-8 gap-y-8 sm:mt-10 ${columns(props.items.length)}`}>
          {props.items.map((item, index) => (
            <li key={index} className="border-foreground border-t-2 pt-3">
              <h3 className={H3}>{sectionText(item.title, locale, defaultLocale)}</h3>
              <p className="text-muted mt-2 max-w-prose text-pretty">
                {sectionText(item.description, locale, defaultLocale)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
