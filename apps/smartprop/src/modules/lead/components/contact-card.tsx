import type { LeadDetailDto } from "@smartprop/shared";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDate } from "../lib/datetime";
import { mailHref, telHref, whatsappHref } from "../lib/contact-links";
import {
  CHANNEL_LABELS,
  LOCALE_NAMES,
  MESSAGES,
  PAGE_TYPE_LABELS,
  PLATFORM_LABELS,
  SOURCE_LABELS,
} from "../messages";

const link = cn(buttonVariants({ variant: "outline", size: "sm" }));

/** Contacto del lead (P5): datos y enlaces a WhatsApp, telefono y email. Un contacto anonimizado no tiene datos. */
export function ContactCard({
  contact,
  convertHref,
}: {
  contact: LeadDetailDto["contact"];
  /** Enlace a «convertir en persona» de la gestion inmobiliaria (solo con la feature y el rol que corresponden). */
  convertHref?: string | undefined;
}) {
  const t = MESSAGES.detail;
  const wa = whatsappHref(contact.phone);
  const tel = telHref(contact.phone);
  const mail = mailHref(contact.email);
  return (
    <section aria-labelledby="lead-contact" className="space-y-2">
      <h2 id="lead-contact" className="font-semibold">
        {t.contactTitle}
      </h2>
      {contact.anonymizedAt ? (
        <p className="text-sm text-muted-foreground">{t.anonymized}</p>
      ) : (
        <>
          <p className="text-sm">
            <span className="font-medium">{contact.name}</span>
          </p>
          <p className="text-sm break-all">{contact.email ?? t.noEmail}</p>
          <p className="text-sm">{contact.phone ?? t.noPhone}</p>
          <p className="flex flex-wrap gap-2">
            {wa ? (
              <a href={wa} target="_blank" rel="noopener noreferrer" className={link}>
                {t.openWhatsapp}
                <span className="sr-only"> (se abre en una pestaña nueva)</span>
              </a>
            ) : null}
            {tel ? (
              <a href={tel} className={link}>
                {t.callPhone}
              </a>
            ) : null}
            {mail ? (
              <a href={mail} className={link}>
                {t.sendEmail}
              </a>
            ) : null}
            {convertHref ? (
              <Link href={convertHref} className={link}>
                {t.convertToPerson}
              </Link>
            ) : null}
          </p>
        </>
      )}
    </section>
  );
}

/** Atribucion y consentimiento del lead. Las cargas manuales no tienen atribucion de trafico (no vinieron del sitio). */
export function AttributionCard({ lead, timeZone }: { lead: LeadDetailDto; timeZone: string }) {
  const t = MESSAGES.detail;
  const parts: string[] =
    lead.source === "form"
      ? [
          lead.platform ? PLATFORM_LABELS[lead.platform] : null,
          lead.channel ? CHANNEL_LABELS[lead.channel] : null,
          lead.campaign ? `campaña "${lead.campaign}"` : null,
          lead.landingPageType ? `entró por ${PAGE_TYPE_LABELS[lead.landingPageType]}` : null,
          lead.locale ? LOCALE_NAMES[lead.locale] : null,
        ].filter((part): part is string => part !== null)
      : [];
  return (
    <section aria-labelledby="lead-attribution" className="space-y-1">
      <h2 id="lead-attribution" className="font-semibold">
        {t.attributionTitle}
      </h2>
      <p className="text-sm">{SOURCE_LABELS[lead.source]}</p>
      <p className="text-sm text-muted-foreground">
        {lead.source !== "form"
          ? t.manualAttribution
          : parts.length > 0
            ? parts.join(" · ")
            : "Sin datos de origen del tráfico."}
      </p>
      <p className="text-xs text-muted-foreground">
        {lead.consent
          ? t.consent(lead.consent.textVersion, formatDate(lead.consent.acceptedAt, timeZone))
          : t.noConsent}
      </p>
    </section>
  );
}
