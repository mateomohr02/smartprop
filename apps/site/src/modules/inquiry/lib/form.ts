/**
 * Reglas del formulario de consulta que corren en el NAVEGADOR. Sin dependencias: ni Zod ni valores de
 * `@smartprop/shared` (BUG-M4-05-1: el barril arrastra ~40 KiB gzip y retrasa el LCP de todas las paginas). La
 * validacion autoritativa es la del servidor (`lib/leads/handle-lead.ts`, schema compartido); la de aca solo evita
 * un viaje cuando el error es obvio.
 */

/** Campos con mensaje de error propio, en el orden en que aparecen en el formulario. */
export const INQUIRY_FIELDS = [
  "name",
  "email",
  "phone",
  "message",
  "consent",
  "captcha",
  "general",
] as const;
export type InquiryField = (typeof INQUIRY_FIELDS)[number];

export interface InquiryValues {
  name: string;
  email: string;
  phone: string;
  message: string;
  consent: boolean;
}

/** De un campo de la API o del schema compartido al campo del formulario. Lo desconocido es un error general. */
export function fieldKeyOf(field: string): InquiryField {
  switch (field) {
    case "name":
    case "email":
    case "phone":
    case "message":
    case "consent":
      return field;
    case "turnstileToken":
      return "captcha";
    default:
      return "general";
  }
}

/** Campos con error, sin repetidos y en el orden del formulario. */
export function fieldsFromErrors(errors: ReadonlyArray<{ field: string }>): InquiryField[] {
  const found = new Set(errors.map((e) => fieldKeyOf(e.field)));
  return INQUIRY_FIELDS.filter((f) => found.has(f));
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validacion previa al envio. Nombre obligatorio, email o telefono (al menos uno) y consentimiento. El email, si
 * esta, tiene forma de email. El error de "falta un medio de contacto" se muestra en el campo de email (S3).
 */
export function validateInquiry(values: InquiryValues): InquiryField[] {
  const invalid = new Set<InquiryField>();
  if (values.name.trim().length === 0) invalid.add("name");
  const email = values.email.trim();
  const phone = values.phone.trim();
  if (email.length === 0 && phone.length === 0) invalid.add("email");
  if (email.length > 0 && !EMAIL.test(email)) invalid.add("email");
  if (!values.consent) invalid.add("consent");
  return INQUIRY_FIELDS.filter((f) => invalid.has(f));
}

export interface InquiryContext {
  locale: string;
  listingId?: string | undefined;
  consentTextVersion: number;
  turnstileToken: string;
  honeypot: string;
  attribution?: unknown;
}

/** Cuerpo para `/api/leads`. El `tenantId` no existe: lo decide el servidor. Lo vacio se omite. */
export function buildInquiryPayload(
  values: InquiryValues,
  ctx: InquiryContext,
): Record<string, unknown> {
  const text = (value: string) => value.trim();
  return {
    name: text(values.name),
    ...(text(values.email) ? { email: text(values.email) } : {}),
    ...(text(values.phone) ? { phone: text(values.phone) } : {}),
    ...(text(values.message) ? { message: values.message.trim() } : {}),
    ...(ctx.listingId ? { listingId: ctx.listingId } : {}),
    locale: ctx.locale,
    consent: true,
    consentTextVersion: ctx.consentTextVersion,
    ...(ctx.attribution === undefined ? {} : { attribution: ctx.attribution }),
    website: ctx.honeypot,
    turnstileToken: ctx.turnstileToken,
  };
}

/** Minutos que se le muestran al visitante ante un 429 (`Retry-After` en segundos); `null` si no se informo. */
export function retryMinutes(seconds: number | null): number | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.max(1, Math.ceil(seconds / 60));
}
