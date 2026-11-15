import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";
import { PersonNameSchema } from "../common/person-name.schema.js";
import { multilineText } from "../common/text.schema.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { ConsentTextVersionSchema } from "../leads/consent.schema.js";
import { optionalRawPhone } from "../leads/contact.schema.js";
import {
  contactFormStateFromOutcome,
  type ContactFormOutcome,
  type ContactFormState,
} from "../leads/contact-form-state.js";
import { HONEYPOT_MAX, TURNSTILE_TOKEN_MAX } from "../leads/limits.js";
import { CONSENT_REQUIRED_MESSAGE } from "../leads/public-lead.schema.js";
import { COMMERCIAL_MESSAGE_MAX, COMMERCIAL_MESSAGE_MIN } from "./limits.js";

/**
 * Formulario de contacto comercial de smartbusiness.ar (`POST /public/commercial-inquiries`). A diferencia del
 * de leads NO tiene tenant (no hay firma de sitio ni `tenantId`: la consulta es para SmartProp) y es ESTRICTO:
 * un `tenantId` o cualquier campo no declarado se rechaza con `VALIDATION_ERROR`.
 *
 * Orden de la API: honeypot → rate limit → Turnstile → este schema. El honeypot y el token se leen del cuerpo
 * crudo con `PublicLeadBotSignalsSchema` / `isHoneypotTripped` (reutilizados desde ../leads: no dependen de
 * tenants) y una sospecha de bot responde 200 simulado, nunca un error. Como el honeypot se evalúa ANTES, un
 * cuerpo con campos extra de un bot recibe 200 simulado; el rechazo estricto aplica a quien pasó las señales.
 *
 * Email obligatorio: a diferencia de un lead, SmartProp responde por email (no se acepta solo teléfono).
 */
export const CommercialInquiryRequestSchema = z.strictObject({
  name: PersonNameSchema,
  email: EmailSchema,
  /** Opcional; `""` cuenta como no completado. Sale compactado (misma normalización que los leads). */
  phone: optionalRawPhone,
  message: multilineText("El mensaje", COMMERCIAL_MESSAGE_MAX).refine(
    (v) => v.length >= COMMERCIAL_MESSAGE_MIN,
    `El mensaje debe tener al menos ${COMMERCIAL_MESSAGE_MIN} caracteres`,
  ),
  /** Casilla de la política de privacidad: solo `true` envía la consulta (Ley 25.326). */
  consent: z.literal(true, CONSENT_REQUIRED_MESSAGE),
  /** Versión de la política de privacidad de smartbusiness.ar que la persona vio. */
  consentTextVersion: ConsentTextVersionSchema,
  /** Honeypot (campo oculto `website`): si trae algo, la API simula éxito y no guarda. */
  website: z.string().max(HONEYPOT_MAX).optional(),
  /** Token de Cloudflare Turnstile. */
  turnstileToken: z
    .string("No pudimos verificar que sos una persona. Reintentá")
    .min(1, "No pudimos verificar que sos una persona. Reintentá")
    .max(TURNSTILE_TOKEN_MAX, "El token de verificación no es válido"),
});
export type CommercialInquiryRequest = z.infer<typeof CommercialInquiryRequestSchema>;

/**
 * Respuesta: IDÉNTICA ante una consulta guardada (201) y una sospecha de bot (200 simulado): sin ids, sin
 * datos, sin oráculo de existencia de email ni de qué señal falló.
 */
export const CommercialInquiryResponseDataSchema = z.strictObject({ received: z.literal(true) });
export const CommercialInquiryResponseSchema = apiSuccessSchema(
  CommercialInquiryResponseDataSchema,
);
export type CommercialInquiryResponse = z.infer<typeof CommercialInquiryResponseSchema>;

/** Códigos HTTP del endpoint (el sitio responde lo mismo al navegador en 200 y 201). */
export const COMMERCIAL_INQUIRY_HTTP_STATUS = {
  created: 201,
  simulated: 200,
  validation: 422,
  rate_limited: 429,
  unavailable: 503,
} as const;

/** Estados del formulario comercial: son los mismos cinco de `ContactFormState` (no se duplican). */
export type CommercialInquiryFormState = ContactFormState;
export type CommercialInquiryFormOutcome = ContactFormOutcome;

/**
 * 200/201 → `success`; 429 → `rate_limited`; 400/422 → `error` de validación; 503, 5xx, 401/403/404 y red
 * caída → `error` de indisponibilidad (el sitio muestra el contacto alternativo). Misma regla que el
 * formulario de leads.
 */
export const commercialInquiryFormStateFromOutcome: (
  outcome: CommercialInquiryFormOutcome,
) => CommercialInquiryFormState = contactFormStateFromOutcome;
