/**
 * Datos de contacto de Smart Business. Fuente: el sitio estatico actual (`contexto/web smartbusiness`).
 * Unica fuente de verdad: header, footer, pagina de contacto y fallback del formulario leen de aca.
 */
export const COMMERCIAL_CONTACT = {
  phoneDisplay: "+54 3751 613750",
  phoneTel: "+543751613750",
  email: "smart.business.arg@gmail.com",
  instagramHandle: "@smartbusiness.arg",
  instagramUrl: "https://www.instagram.com/smartbusiness.arg/",
  /**
   * Numero de WhatsApp en formato internacional sin `+`. VERIFICAR: es el telefono del sitio actual con el `9` de
   * los moviles argentinos; confirmar que ese numero tiene WhatsApp antes de publicar.
   */
  whatsappNumber: "5493751613750",
  whatsappMessage: "Hola, quiero consultar por SmartProp.",
  emailSubject: "Consulta por SmartProp",
} as const;

export function whatsappUrl(message: string = COMMERCIAL_CONTACT.whatsappMessage): string {
  return `https://wa.me/${COMMERCIAL_CONTACT.whatsappNumber}?text=${encodeURIComponent(message)}`;
}

export function mailtoUrl(): string {
  const { email, emailSubject } = COMMERCIAL_CONTACT;
  return `mailto:${email}?subject=${encodeURIComponent(emailSubject)}`;
}
