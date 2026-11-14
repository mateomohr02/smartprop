import type { Locale, PublicSiteDto } from "@smartprop/shared/site";
import { resolveLocalizedText } from "@smartprop/shared/site";
import Link from "next/link";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { legalPath, type LegalKind } from "@/lib/routes/site-routes";

/** Pie: razon social y matricula del corredor (Tenant), contacto, enlaces legales y, si el tenant usa tracking, las preferencias de cookies. */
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
  const def = site.locales.default;
  const legalLinks: Array<{ doc: LegalKind; label: string }> = [
    { doc: "terms", label: t("terms") },
    { doc: "privacy", label: t("privacy") },
    ...(site.legal.cookies ? [{ doc: "cookies" as const, label: t("cookies") }] : []),
  ];
  const tl = await getTranslations({ locale, namespace: "layout" });
  return (
    <footer className="bg-surface text-foreground px-4 py-8 text-sm">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:justify-between">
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
      <nav aria-label={tl("legalNav")} className="mx-auto mt-4 max-w-6xl">
        <ul className="flex flex-wrap gap-x-4">
          {legalLinks.map((link) => (
            <li key={link.doc}>
              <Link
                href={legalPath(link.doc, locale, def)}
                className="inline-flex min-h-11 items-center underline"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {cookiePreferences ? <div className="mx-auto mt-4 max-w-6xl">{cookiePreferences}</div> : null}
    </footer>
  );
}
