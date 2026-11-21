import type { SiteContact } from "@smartprop/shared/site";
import { useTranslations } from "next-intl";
import { PhoneIcon, WhatsAppIcon } from "@/modules/ui/icons";
import { contactChannels, telHref, whatsappHref } from "../lib/view";

/**
 * Barra de contacto del detalle en pantallas chicas (S3): WhatsApp (primario) y Llamar siempre a mano. Es lo ultimo
 * del articulo y `sticky bottom-0`: acompana al visitante mientras lee y, al llegar al final del articulo, queda en
 * el flujo encima del pie (no lo tapa, no hace falta reservar padding). Desde 1024 px el panel de contacto ya es
 * pegajoso en la columna lateral y la barra no se dibuja. Mientras el banner de cookies esta visible se oculta
 * (`.sp-contact-bar` en `globals.css`). Mismo mensaje y mismas marcas de metrica que el panel.
 */
export function ContactBar({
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
  if (!whatsapp && !phone) return null;
  const message = t("whatsappMessage", { title: listingTitle, url: pageUrl });
  const button =
    "inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-md px-4 py-2 font-semibold transition-colors";
  return (
    <nav
      aria-label={t("quickLabel")}
      className="sp-contact-bar bg-background border-line sticky bottom-0 z-30 -mx-4 mt-8 flex gap-3 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
    >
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
          className={`${button} border-foreground/40 hover:bg-surface border`}
        >
          <PhoneIcon />
          {t("call")}
        </a>
      ) : null}
    </nav>
  );
}
