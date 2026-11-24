import { classicSectionViews } from "@/templates/classic/sections";
import type { SectionComponentProps } from "../section-props";

/** "Quienes somos" (contenedor sin datos externos): la presentacion es la `about` de la plantilla. */
export function AboutSection({
  props,
  locale,
  defaultLocale,
  views = classicSectionViews,
}: SectionComponentProps<"about">) {
  const View = views.about;
  return <View props={props} locale={locale} defaultLocale={defaultLocale} />;
}
