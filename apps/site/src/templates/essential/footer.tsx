import Link from "next/link";
import { useTranslations } from "next-intl";
import { ClockIcon, MapPinIcon, PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import type { FooterViewProps } from "../types";
import { EssentialBrand } from "./brand";
import { WRAP } from "./parts";

const LINK =
  "text-on-contrast/85 hover:text-on-contrast inline-flex min-h-11 items-center gap-2.5 underline-offset-4 transition-colors hover:underline";
const HEADING = "text-on-contrast/85 text-xs font-semibold tracking-[0.08em] uppercase";

/**
 * Pie sobre el color de contraste del tema: marca con razon social y matricula, navegacion, contacto (`#contacto`),
 * enlaces legales y, si el tenant usa tracking, las preferencias de cookies. Tres columnas y un filete.
 */
export function EssentialFooter({
  site,
  locale,
  nav,
  legalLinks,
  hours,
  cookiePreferences,
}: FooterViewProps) {
  const t = useTranslations("layout.footer");
  const tl = useTranslations("layout");
  const { contact, broker } = site;
  return (
    <footer className="bg-contrast text-on-contrast mt-16 pt-12 pb-6 text-sm">
      <div className={`${WRAP} grid gap-10 md:grid-cols-[1.3fr_1fr_1.4fr]`}>
        <div>
          <EssentialBrand site={site} locale={locale} plate />
          <p className="mt-5 text-base font-semibold">{broker.legalName ?? site.brand.name}</p>
          {broker.licenseNumber ? (
            <p className="text-on-contrast/85 ess-num mt-1">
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
        <address id="contacto" className="not-italic">
          <p className={HEADING}>{t("contact")}</p>
          <ul className="mt-2">
            {contact.address ? (
              <li className="text-on-contrast/85 flex min-h-11 items-center gap-2.5">
                <MapPinIcon className="shrink-0" />
                {contact.address}
              </li>
            ) : null}
            {hours ? (
              <li className="text-on-contrast/85 flex min-h-11 items-center gap-2.5">
                <ClockIcon className="shrink-0" />
                {hours}
              </li>
            ) : null}
            {contact.phone ? (
              <li>
                <a href={`tel:${contact.phone}`} className={LINK}>
                  <PhoneIcon className="shrink-0" />
                  {t("call")}: <span className="ess-num">{contact.phone}</span>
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
      <div className={`${WRAP} mt-10`}>
        <div className="border-on-contrast/30 flex flex-col gap-1 border-t pt-3 md:flex-row md:items-center md:justify-between">
          <nav aria-label={tl("legalNav")}>
            <ul className="flex flex-wrap gap-x-5">
              {legalLinks.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className={LINK}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {cookiePreferences ? (
            <div className="text-on-contrast/85 [&_button]:hover:text-on-contrast [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center [&_button]:underline-offset-4 [&_button]:hover:underline">
              {cookiePreferences}
            </div>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
