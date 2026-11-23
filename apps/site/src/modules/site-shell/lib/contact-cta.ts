import type { SiteContact } from "@smartprop/shared/site";

/**
 * Destino del boton de contacto de la cabecera: WhatsApp si el tenant lo tiene, si no el telefono y, sin ningun
 * canal, la seccion de contacto del pie (`#contacto`). Es dato del tenant (`TenantSite.contact`), nunca codigo.
 */
export function contactCta(contact: SiteContact): { href: string; external: boolean } | null {
  if (contact.whatsapp)
    return { href: `https://wa.me/${contact.whatsapp.slice(1)}`, external: true };
  if (contact.phone) return { href: `tel:${contact.phone}`, external: false };
  if (contact.address) return { href: "#contacto", external: false };
  return null;
}
