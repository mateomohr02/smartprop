import { classicSectionViews } from "@/templates/classic/sections";
import type { SectionComponentProps } from "../section-props";

/** Servicios (contenedor sin datos externos): la presentacion es la `services` de la plantilla. */
export function ServicesSection({
  props,
  locale,
  defaultLocale,
  views = classicSectionViews,
}: SectionComponentProps<"services">) {
  const View = views.services;
  return <View props={props} locale={locale} defaultLocale={defaultLocale} />;
}
