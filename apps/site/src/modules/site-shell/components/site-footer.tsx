import type { Locale, PublicSiteDto } from "@smartprop/shared/site";
import { resolveLocalizedText } from "@smartprop/shared/site";
import Link from "next/link";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { legalPath, type LegalKind } from "@/lib/routes/site-routes";
import { ClockIcon, MapPinIcon, PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import { mainNav } from "../lib/nav";
import { BrandMark } from "./brand-mark";

const LINK =
  "text-on-primary/90 hover:text-on-primary inline-flex min-h-11 items-center gap-2.5 underline-offset-4 transition-colors hover:underline";
const HEADING = "font-heading text-base font-bold";

/**
 * Pie en un tono mas profundo del primario del tenant (texto `on-primary`). Marca, razon social y matricula del
 * corredor (Tenant), la misma navegacion del menu, contacto con iconos, enlaces legales y, si el tenant usa
 * tracking, las preferencias de cookies.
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
  const nav = mainNav(site, locale, {
    home: tl("home"),
    listings: tl("listings"),
    blog: tl("blog"),
  });
  const legalLinks: Array<{ doc: LegalKind; label: string }> = [
    { doc: "terms", label: t("terms") },
    { doc: "privacy", label: t("privacy") },
    ...(site.legal.cookies ? [{ doc: "cookies" as const, label: t("cookies") }] : []),
  ];
  return (
    <footer className="bg-primary-deep text-on-primary border-on-primary/15 border-t px-4 pt-12 pb-6 text-sm">
      <div className="mx-auto grid max-w-6xl gap-10 md:grid-cols-[1.2fr_1fr_1.4fr]">
        <div>
          <BrandMark site={site} locale={locale} />
          <p className="font-heading mt-4 text-lg font-bold tracking-tight">
            {broker.legalName ?? site.brand.name}
          </p>
          {broker.licenseNumber ? (
            <p className="text-on-primary/90 mt-1">
              {t("license")}: {broker.licenseNumber}
            </p>
          ) : null}
        </div>
        <nav aria-label={tl("footerNav")}>
          <p className={HEADING}>{tl("menuTitle")}</p>
          <ul className="mt-2">
            {nav.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={LINK}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <address className="not-italic">
          <p className={HEADING}>{t("contact")}</p>
          <ul className="mt-2">
            {contact.address ? (
              <li className="text-on-primary/90 flex min-h-11 items-center gap-2.5">
                <MapPinIcon className="shrink-0" />
                {contact.address}
              </li>
            ) : null}
            {hours ? (
              <li className="text-on-primary/90 flex min-h-11 items-center gap-2.5">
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
      <div className="border-on-primary/30 mx-auto mt-10 flex max-w-6xl flex-col gap-1 border-t pt-4 md:flex-row md:items-center md:justify-between">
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
          <div className="text-on-primary/90 [&_button]:hover:text-on-primary [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center [&_button]:underline-offset-4 [&_button]:hover:underline">
            {cookiePreferences}
          </div>
        ) : null}
      </div>
    </footer>
  );
}
