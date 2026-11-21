import type { Locale, SiteContact } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { listingsPath } from "@/lib/routes/site-routes";
import { whatsappHref } from "@/modules/property/lib/view";
import { SearchIcon } from "@/modules/ui/icons";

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
    <div role="status" className="bg-surface text-foreground rounded-lg px-4 py-14 text-center">
      <span className="bg-primary text-on-primary mb-5 inline-flex size-14 items-center justify-center rounded-full">
        <SearchIcon width={26} height={26} />
      </span>
      <h2 className="text-xl font-bold">{t("title")}</h2>
      <p className="text-muted mt-2">{t("hint")}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href={listingsPath(locale, defaultLocale)}
          className="border-foreground/40 bg-background hover:bg-background/60 inline-flex min-h-12 items-center rounded-md border px-5 font-semibold transition-colors"
        >
          {t("clear")}
        </Link>
        {contact.whatsapp ? (
          <a
            href={whatsappHref(contact.whatsapp, t("whatsapp"))}
            rel="noopener noreferrer"
            className="bg-foreground text-background hover:bg-foreground/85 inline-flex min-h-12 items-center rounded-md px-5 font-semibold transition-colors"
          >
            {t("whatsapp")}
          </a>
        ) : null}
      </div>
    </div>
  );
}
