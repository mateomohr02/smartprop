import type { Locale, PublicSiteDto } from "@smartprop/shared/site";
import { resolveLocalizedText } from "@smartprop/shared/site";
import Link from "next/link";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { legalPath, type LegalKind } from "@/lib/routes/site-routes";
import { ClockIcon, MapPinIcon, PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";

const LINK =
  "text-background/80 hover:text-background inline-flex min-h-11 items-center gap-2 transition-colors";

/**
 * Pie: oscuro (los colores del tema invertidos). Razon social y matricula del corredor (Tenant), contacto con
 * iconos, enlaces legales y, si el tenant usa tracking, las preferencias de cookies.
 */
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
  const tl = await getTranslations({ locale, namespace: "layout" });
  const { contact, broker } = site;
  const hours = resolveLocalizedText(contact.hours, locale, site.locales.default);
  const def = site.locales.default;
  const legalLinks: Array<{ doc: LegalKind; label: string }> = [
    { doc: "terms", label: t("terms") },
    { doc: "privacy", label: t("privacy") },
    ...(site.legal.cookies ? [{ doc: "cookies" as const, label: t("cookies") }] : []),
  ];
  return (
    <footer className="bg-foreground text-background px-4 pt-12 pb-6 text-sm">
      <div className="mx-auto grid max-w-6xl gap-10 md:grid-cols-2">
        <div>
          <p className="font-heading text-xl font-bold tracking-tight">
            {broker.legalName ?? site.brand.name}
          </p>
          {broker.licenseNumber ? (
            <p className="text-background/80 mt-2">
              {t("license")}: {broker.licenseNumber}
            </p>
          ) : null}
        </div>
        <address className="not-italic">
          <p className="font-heading text-base font-semibold">{t("contact")}</p>
          <ul className="mt-2">
            {contact.address ? (
              <li className="text-background/80 flex min-h-11 items-center gap-2">
                <MapPinIcon className="shrink-0" />
                {contact.address}
              </li>
            ) : null}
            {hours ? (
              <li className="text-background/80 flex min-h-11 items-center gap-2">
                <ClockIcon className="shrink-0" />
                {hours}
              </li>
            ) : null}
            {contact.phone ? (
              <li>
                <a href={`tel:${contact.phone}`} className={LINK}>
                  <PhoneIcon className="shrink-0" />
                  {t("call")}: {contact.phone}
                </a>
              </li>
            ) : null}
            {contact.whatsapp ? (
              <li>
                <a
                  href={`https://wa.me/${contact.whatsapp.slice(1)}`}
                  rel="noopener noreferrer"
                  className={LINK}
                >
                  <WhatsAppIcon className="shrink-0" />
                  {t("whatsapp")}
                </a>
              </li>
            ) : null}
          </ul>
        </address>
      </div>
      <div className="border-background/20 mx-auto mt-10 flex max-w-6xl flex-col gap-1 border-t pt-4 md:flex-row md:items-center md:justify-between">
        <nav aria-label={tl("legalNav")}>
          <ul className="flex flex-wrap gap-x-5">
            {legalLinks.map((link) => (
              <li key={link.doc}>
                <Link href={legalPath(link.doc, locale, def)} className={LINK}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {cookiePreferences ? (
          <div className="text-background/80 [&_button]:hover:text-background [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center">
            {cookiePreferences}
          </div>
        ) : null}
      </div>
    </footer>
  );
}
