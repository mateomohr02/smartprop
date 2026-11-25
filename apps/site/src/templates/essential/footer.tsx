import Link from "next/link";
import { useTranslations } from "next-intl";
import { ClockIcon, MapPinIcon, PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import type { FooterViewProps } from "../types";
import { EssentialBrand } from "./brand";
import { Dim, WRAP } from "./parts";

const LINK =
  "text-on-contrast hover:text-on-contrast inline-flex min-h-11 items-center gap-2.5 underline-offset-4 transition-colors hover:underline decoration-2";
const HEADING = "text-on-contrast/80 text-sm font-semibold";

/**
 * Pie sobre el color de contraste del tema. El contacto manda: direccion, horario, el telefono en cifras grandes y
 * WhatsApp (`#contacto`); al lado la navegacion y la marca con su razon social y matricula; cierra una linea de medida
 * y los enlaces legales (y, si el tenant usa tracking, las preferencias de cookies).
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
    <footer className="bg-contrast text-on-contrast mt-20 pt-14 pb-6 text-sm sm:mt-28">
      <div className={`${WRAP} grid gap-12 lg:grid-cols-12 lg:gap-x-14`}>
        <address id="contacto" className="not-italic lg:col-span-6">
          <p className={HEADING}>{t("contact")}</p>
          <ul className="mt-3">
            {contact.phone ? (
              <li>
                <a
                  href={`tel:${contact.phone}`}
                  className={`${LINK} flex-wrap text-lg leading-tight sm:text-xl`}
                >
                  <PhoneIcon className="shrink-0" />
                  {t("call")}:{" "}
                  <span className="ess-num text-2xl font-bold tracking-[-0.03em] sm:text-4xl">
                    {contact.phone}
                  </span>
                </a>
              </li>
            ) : null}
            {contact.whatsapp ? (
              <li>
                <a
                  href={`https://wa.me/${contact.whatsapp.slice(1)}`}
                  rel="noopener noreferrer"
                  className={`${LINK} text-base`}
                >
                  <WhatsAppIcon className="shrink-0" />
                  {t("whatsapp")}
                </a>
              </li>
            ) : null}
            {contact.address ? (
              <li className="text-on-contrast/90 flex min-h-11 items-center gap-2.5 text-base">
                <MapPinIcon className="shrink-0" />
                {contact.address}
              </li>
            ) : null}
            {hours ? (
              <li className="text-on-contrast/90 flex min-h-11 items-center gap-2.5 text-base">
                <ClockIcon className="shrink-0" />
                {hours}
              </li>
            ) : null}
          </ul>
        </address>
        <nav aria-label={tl("footerNav")} className="lg:col-span-3">
          <p className={HEADING}>{tl("menuTitle")}</p>
          <ul className="mt-3">
            {nav.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={`${LINK} text-base`}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="lg:col-span-3">
          <EssentialBrand site={site} locale={locale} plate />
          <p className="mt-5 text-base font-bold">{broker.legalName ?? site.brand.name}</p>
          {broker.licenseNumber ? (
            <p className="text-on-contrast/80 ess-num mt-1">
              {t("license")}: {broker.licenseNumber}
            </p>
          ) : null}
        </div>
      </div>
      <div className={`${WRAP} mt-12`}>
        <Dim className="text-on-contrast/60 w-full" />
        <div className="mt-3 flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
          <nav aria-label={tl("legalNav")}>
            <ul className="flex flex-wrap gap-x-5">
              {legalLinks.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className={`${LINK} text-on-contrast/90`}>
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {cookiePreferences ? (
            <div className="text-on-contrast/90 [&_button]:hover:text-on-contrast [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center [&_button]:underline-offset-4 [&_button]:hover:underline">
              {cookiePreferences}
            </div>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
