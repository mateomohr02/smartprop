import { getLocale } from "next-intl/server";
import { localizedPath } from "@/i18n/routing";
import { getRequestSite } from "@/lib/preview/request-site";
import { getTemplate } from "@/templates/registry";

/** 404 generico (S4). Se renderiza dentro del layout del tenant; la presentacion es la `NotFound` de su plantilla. */
export default async function NotFound() {
  const [locale, { site }] = await Promise.all([getLocale(), getRequestSite()]);
  const template = await getTemplate(site);
  const lang = site.locales.enabled.find((l) => l === locale) ?? site.locales.default;
  return <template.NotFound homeHref={localizedPath("/", lang, site.locales.default)} />;
}
