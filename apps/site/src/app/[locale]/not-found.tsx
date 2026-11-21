import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { localizedPath } from "@/i18n/routing";
import { getRequestSite } from "@/lib/preview/request-site";
import { SparkIcon } from "@/modules/ui/icons";

/** 404 generico (la pagina de S4 con su diseno final es de M4-04). Se renderiza dentro del layout del tenant. */
export default async function NotFound() {
  const [locale, { site }] = await Promise.all([getLocale(), getRequestSite()]);
  const t = await getTranslations("notFound");
  const lang = site.locales.enabled.find((l) => l === locale) ?? site.locales.default;
  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center px-4 py-20 text-center sm:py-28">
      <span className="bg-primary text-on-primary inline-flex size-16 items-center justify-center rounded-full">
        <SparkIcon width={30} height={30} />
      </span>
      <h1 className="mt-6 text-3xl font-bold sm:text-4xl">{t("title")}</h1>
      <p className="text-muted mt-3 max-w-md">{t("body")}</p>
      <Link
        href={localizedPath("/", lang, site.locales.default)}
        className="bg-foreground text-background hover:bg-foreground/85 mt-8 inline-flex min-h-12 items-center rounded-md px-6 font-semibold transition-colors"
      >
        {t("backHome")}
      </Link>
    </div>
  );
}
