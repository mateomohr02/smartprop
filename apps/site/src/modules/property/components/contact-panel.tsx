import type { SiteContact } from "@smartprop/shared/site";
import { useTranslations } from "next-intl";
import { InquiryForm, type InquiryFormLabels } from "@/modules/inquiry/components/inquiry-form";
import { PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import { contactChannels, telHref, whatsappHref } from "../lib/view";

/** Lo que el formulario necesita del tenant y de la pagina; lo arma el servidor. Sin esto el panel no ofrece formulario. */
export interface InquiryConfig {
  listingId?: string | undefined;
  locale: string;
  /** `TenantSite.legal.privacy.version` (D6). */
  consentTextVersion: number;
  privacyHref: string;
  /** Clave de sitio de Turnstile (`TURNSTILE_SITE_KEY`); sin ella no hay formulario. */
  turnstileSiteKey: string | undefined;
}

/**
 * Contacto del detalle (S3). El contacto es SIEMPRE el de la inmobiliaria (`TenantSite.contact`): el sitio no
 * muestra al agente. Botones de WhatsApp y telefono; son tambien el respaldo del formulario si la API cae
 * (D15 punto 8). El formulario de consulta (`InquiryForm`: honeypot, Turnstile, consentimiento, `POST /api/leads`)
 * vive en `data-slot="inquiry-form"`. Los clicks de WhatsApp y telefono llevan `data-track` para las metricas.
 */
export function ContactPanel({
  contact,
  listingTitle,
  pageUrl,
  inquiry,
}: {
  contact: SiteContact;
  listingTitle: string;
  pageUrl: string;
  inquiry?: InquiryConfig;
}) {
  const t = useTranslations("contact");
  const ti = useTranslations("inquiry");
  const { whatsapp, phone } = contactChannels(contact);
  const message = t("whatsappMessage", { title: listingTitle, url: pageUrl });
  const button =
    "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-md px-4 py-2 font-semibold transition-colors";

  const labels: InquiryFormLabels = {
    name: ti("name"),
    email: ti("email"),
    phone: ti("phone"),
    message: ti("message"),
    defaultMessage: ti("defaultMessage"),
    consent: ti("consent"),
    privacyLink: ti("privacyLink"),
    submit: ti("submit"),
    sending: ti("sending"),
    protectedBy: ti("protectedBy"),
    successTitle: ti("successTitle"),
    successWithEmail: ti("successWithEmail"),
    successNoEmail: ti("successNoEmail"),
    errorName: ti("errorName"),
    errorContact: ti("errorContact"),
    errorPhone: ti("errorPhone"),
    errorMessage: ti("errorMessage"),
    errorConsent: ti("errorConsent"),
    errorCaptcha: ti("errorCaptcha"),
    errorGeneral: ti("errorGeneral"),
    unavailable: whatsapp || phone ? ti("unavailable") : ti("unavailableNoChannels"),
    // Con marcador `{minutes}`: se rellena en el navegador (`fillMessage`), no aca.
    limited: ti.raw("limited") as string,
    limitedNoTime: ti("limitedNoTime"),
  };

  return (
    <section
      id="consulta"
      aria-labelledby="contact-title"
      className="bg-background text-foreground border-line rounded-lg border p-5"
    >
      <h2 id="contact-title" className="text-xl font-bold">
        {t("title")}
      </h2>
      <p className="text-muted mt-2 text-sm">{whatsapp || phone ? t("intro") : t("fallback")}</p>
      <div className="mt-4 flex flex-col gap-2">
        {whatsapp ? (
          <a
            href={whatsappHref(whatsapp, message)}
            rel="noopener noreferrer"
            data-track="whatsapp_click"
            className={`${button} bg-primary text-on-primary hover:bg-primary/90`}
          >
            <WhatsAppIcon />
            {t("whatsapp")}
          </a>
        ) : null}
        {phone ? (
          <a
            href={telHref(phone)}
            data-track="phone_click"
            className={`${button} border-line hover:bg-surface border`}
          >
            <PhoneIcon />
            {t("call")}
          </a>
        ) : null}
      </div>
      <div
        data-slot="inquiry-form"
        className="border-line mt-5 border-t pt-5 empty:hidden empty:border-0"
      >
        {inquiry?.turnstileSiteKey ? (
          <InquiryForm
            labels={labels}
            locale={inquiry.locale}
            listingId={inquiry.listingId}
            consentTextVersion={inquiry.consentTextVersion}
            privacyHref={inquiry.privacyHref}
            turnstileSiteKey={inquiry.turnstileSiteKey}
          />
        ) : null}
      </div>
    </section>
  );
}
