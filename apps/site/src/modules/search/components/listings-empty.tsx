import type { Locale, SiteContact } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { listingsPath } from "@/lib/routes/site-routes";
import { whatsappHref } from "@/modules/property/lib/view";

/**
 * Estado "sin resultados" (S2): el aviso, el enlace para ver todas las propiedades y, si la inmobiliaria tiene
 * WhatsApp, el boton para consultar. (La busqueda sin resultados como metrica, D3, la registra el beacon de M6.)
 */
export function ListingsEmpty({
  contact,
  locale,
  defaultLocale,
}: {
  contact: SiteContact;
  locale: Locale;
  defaultLocale: Locale;
}) {
  const t = useTranslations("listings.empty");
  return (
    <div role="status" className="bg-surface text-foreground rounded-md px-4 py-12 text-center">
      <h2 className="text-xl font-semibold">{t("title")}</h2>
      <p className="mt-2">{t("hint")}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href={listingsPath(locale, defaultLocale)}
          className="border-primary text-primary inline-flex min-h-11 items-center rounded-md border-2 px-4 font-semibold"
        >
          {t("clear")}
        </Link>
        {contact.whatsapp ? (
          <a
            href={whatsappHref(contact.whatsapp, t("whatsapp"))}
            rel="noopener noreferrer"
            className="bg-primary text-on-primary inline-flex min-h-11 items-center rounded-md px-4 font-semibold"
          >
            {t("whatsapp")}
          </a>
        ) : null}
      </div>
    </div>
  );
}
