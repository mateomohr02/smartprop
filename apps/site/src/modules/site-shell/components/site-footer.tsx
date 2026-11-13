import type { Locale, PublicSiteDto } from "@smartprop/shared/site";
import { resolveLocalizedText } from "@smartprop/shared/site";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

/** Pie base: razon social y matricula del corredor (Tenant), contacto y, si el tenant usa tracking, las preferencias de cookies. Los enlaces legales los suma M4-04. */
export async function SiteFooter({
  site,
  locale,
  cookiePreferences,
}: {
  site: PublicSiteDto;
  locale: Locale;
  /** Boton de preferencias de cookies; solo se pasa si el tenant activa GA4/Pixel/GTM. */
  cookiePreferences?: ReactNode;
}) {
  const t = await getTranslations({ locale, namespace: "layout.footer" });
  const { contact, broker } = site;
  const hours = resolveLocalizedText(contact.hours, locale, site.locales.default);
  return (
    <footer className="bg-surface text-foreground px-4 py-8 text-sm">
      <div className="mx-auto flex max-w-5xl flex-col gap-4 sm:flex-row sm:justify-between">
        <div>
          <p className="font-semibold">{broker.legalName ?? site.brand.name}</p>
          {broker.licenseNumber ? (
            <p>
              {t("license")}: {broker.licenseNumber}
            </p>
          ) : null}
        </div>
        <address className="not-italic">
          <p className="font-semibold">{t("contact")}</p>
          {contact.address ? <p>{contact.address}</p> : null}
          {hours ? <p>{hours}</p> : null}
          <ul className="mt-1 flex flex-wrap gap-x-4">
            {contact.phone ? (
              <li>
                <a
                  href={`tel:${contact.phone}`}
                  className="inline-flex min-h-11 items-center underline"
                >
                  {t("call")}: {contact.phone}
                </a>
              </li>
            ) : null}
            {contact.whatsapp ? (
              <li>
                <a
                  href={`https://wa.me/${contact.whatsapp.slice(1)}`}
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center underline"
                >
                  {t("whatsapp")}
                </a>
              </li>
            ) : null}
          </ul>
        </address>
      </div>
      {cookiePreferences ? <div className="mx-auto mt-4 max-w-5xl">{cookiePreferences}</div> : null}
    </footer>
  );
}
