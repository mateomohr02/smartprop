import Link from "next/link";
import { useTranslations } from "next-intl";
import { ClockIcon, MapPinIcon, PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import type { FooterViewProps } from "../types";
import { EditorialBrand } from "./brand";
import { ED_LABEL, ED_WRAP } from "./ui";

const LINK =
  "sp-link text-on-contrast/85 hover:text-on-contrast inline-flex min-h-11 items-center gap-2.5 transition-colors";
const HEADING = `text-on-contrast/70 ${ED_LABEL}`;

/**
 * Pie de revista sobre el color de contraste del tema: bloque de marca (logo, razon social y matricula), navegacion,
 * contacto (`id="contacto"`) y, abajo, los legales y las preferencias de cookies. Abre con un filete doble, como el
 * pie de un impreso (sin firma decorativa ni texto repetido).
 */
export function EditorialFooter({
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
    <footer className="bg-contrast text-on-contrast pt-16 pb-6 text-sm sm:pt-20">
      <div className={ED_WRAP}>
        <div className="border-on-contrast border-t-4 border-double" />
      </div>
      <div className={`${ED_WRAP} mt-12 grid gap-14 sm:mt-16 lg:grid-cols-12 lg:gap-x-12`}>
        <div className="lg:col-span-5">
          <EditorialBrand site={site} locale={locale} plate />
          {broker.legalName ? (
            <p className="font-heading mt-8 text-3xl leading-[1.1] font-light text-balance sm:text-[2.5rem]">
              {broker.legalName}
            </p>
          ) : null}
          {broker.licenseNumber ? (
            <p className="text-on-contrast/85 mt-3">
              {t("license")}: {broker.licenseNumber}
            </p>
          ) : null}
        </div>
        <nav aria-label={tl("footerNav")} className="lg:col-span-3 lg:col-start-7">
          <p className={HEADING}>{tl("menuTitle")}</p>
          <ul className="border-on-contrast/30 mt-4 border-t">
            {nav.map((item) => (
              <li key={item.href} className="border-on-contrast/15 border-b">
                <Link href={item.href} className={`${LINK} font-heading w-full text-xl`}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <address id="contacto" className="not-italic lg:col-span-3">
          <p className={HEADING}>{t("contact")}</p>
          <ul className="border-on-contrast/30 mt-4 border-t pt-2">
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

      <div className={`${ED_WRAP} mt-16 sm:mt-20`}>
        <div className="border-on-contrast/30 flex flex-col gap-1 border-t pt-4 md:flex-row md:items-center md:justify-between">
          <nav aria-label={tl("legalNav")}>
            <ul className="flex flex-wrap gap-x-6">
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
            <div className="text-on-contrast/85 [&_button]:hover:text-on-contrast [&_button]:inline-flex [&_button]:min-h-11 [&_button]:items-center [&_button]:underline [&_button]:underline-offset-4">
              {cookiePreferences}
            </div>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
