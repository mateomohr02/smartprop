import {
  resolveLocalizedText,
  type Locale,
  type LocalizedTextValue,
  type PublicSection,
  type SectionType,
} from "@smartprop/shared/site";

/** Props de un componente de seccion: las validadas por tipo en `shared` + el contexto de idioma. */
export interface SectionComponentProps<T extends SectionType> {
  props: Extract<PublicSection, { type: T }>["props"];
  locale: Locale;
  defaultLocale: Locale;
}

/** Texto de la seccion en el idioma pedido, con respaldo al principal (nunca `undefined`). */
export function sectionText(
  text: LocalizedTextValue | null | undefined,
  locale: Locale,
  defaultLocale: Locale,
): string {
  return resolveLocalizedText(text, locale, defaultLocale) ?? "";
}
