import { DEFAULT_LOCALE, LocaleSchema } from "@smartprop/shared/site";
import { getRequestConfig } from "next-intl/server";
import { loadMessages } from "./messages";

/**
 * Configuracion de next-intl por request. El layout y las paginas llaman a `setRequestLocale(locale)` con el
 * idioma ya resuelto (el segmento `_default` no es un idioma), asi que aca `requestLocale` ya viene resuelto y
 * la pagina puede ser estatica (ISR). Un valor desconocido cae al idioma por defecto del contrato.
 */
export default getRequestConfig(async ({ requestLocale }) => {
  const parsed = LocaleSchema.safeParse(await requestLocale);
  const locale = parsed.success ? parsed.data : DEFAULT_LOCALE;
  return { locale, messages: await loadMessages(locale) };
});
