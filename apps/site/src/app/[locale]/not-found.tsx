import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { localizedPath } from "@/i18n/routing";
import { getRequestSite } from "@/lib/preview/request-site";

/** 404 generico (la pagina de S4 con su diseno final es de M4-04). Se renderiza dentro del layout del tenant. */
export default async function NotFound() {
  const [locale, { site }] = await Promise.all([getLocale(), getRequestSite()]);
  const t = await getTranslations("notFound");
  const lang = site.locales.enabled.find((l) => l === locale) ?? site.locales.default;
  return (
    <div className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-3xl font-semibold">{t("title")}</h1>
      <p className="mt-3">{t("body")}</p>
      <Link
        href={localizedPath("/", lang, site.locales.default)}
        className="bg-primary text-on-primary mt-6 inline-flex min-h-11 items-center rounded-md px-4"
      >
        {t("backHome")}
      </Link>
    </div>
  );
}
