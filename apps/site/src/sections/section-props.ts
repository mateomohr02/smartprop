import {
  resolveLocalizedText,
  type Locale,
  type LocalizedTextValue,
  type PublicSection,
  type SectionType,
} from "@smartprop/shared/site";
import type { SectionViews } from "@/templates/types";

/**
 * Props de un contenedor de seccion: las validadas por tipo en `shared` + el contexto de idioma. `views` son las
 * vistas de la plantilla del tenant (D44); sin ellas rige `classic`.
 */
export interface SectionComponentProps<T extends SectionType> {
  props: Extract<PublicSection, { type: T }>["props"];
  locale: Locale;
  defaultLocale: Locale;
  views?: SectionViews | undefined;
}

/** Texto de la seccion en el idioma pedido, con respaldo al principal (nunca `undefined`). */
export function sectionText(
  text: LocalizedTextValue | null | undefined,
  locale: Locale,
  defaultLocale: Locale,
): string {
  return resolveLocalizedText(text, locale, defaultLocale) ?? "";
}
