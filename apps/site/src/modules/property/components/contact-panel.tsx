import type { SiteContact } from "@smartprop/shared/site";
import { useTranslations } from "next-intl";
import { contactChannels, telHref, whatsappHref } from "../lib/view";

/**
 * Contacto del detalle (S3). El contacto es SIEMPRE el de la inmobiliaria (`TenantSite.contact`): el sitio no
 * muestra al agente. Botones de WhatsApp y telefono; son tambien el respaldo del formulario si la API cae
 * (D15 punto 8). El formulario de consulta funcional (Turnstile, consentimiento, `POST /public/inquiries`) es de
 * M5: `data-slot="inquiry-form"` es el contenedor donde se monta, sin tocar el resto de la pagina.
 */
export function ContactPanel({
  contact,
  listingTitle,
  pageUrl,
}: {
  contact: SiteContact;
  listingTitle: string;
  pageUrl: string;
}) {
  const t = useTranslations("contact");
  const { whatsapp, phone } = contactChannels(contact);
  const message = t("whatsappMessage", { title: listingTitle, url: pageUrl });
  const button =
    "inline-flex min-h-11 flex-1 items-center justify-center rounded-md px-4 py-2 font-semibold";
  return (
    <section
      id="consulta"
      aria-labelledby="contact-title"
      className="bg-surface text-foreground rounded-md p-4"
    >
      <h2 id="contact-title" className="text-xl font-semibold">
        {t("title")}
      </h2>
      <p className="mt-2 text-sm">{whatsapp || phone ? t("intro") : t("fallback")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {whatsapp ? (
          <a
            href={whatsappHref(whatsapp, message)}
            rel="noopener noreferrer"
            className={`${button} bg-primary text-on-primary`}
          >
            {t("whatsapp")}
          </a>
        ) : null}
        {phone ? (
          <a href={telHref(phone)} className={`${button} border-primary text-primary border-2`}>
            {t("call")}
          </a>
        ) : null}
      </div>
      <div data-slot="inquiry-form" className="mt-4 empty:hidden" />
    </section>
  );
}
