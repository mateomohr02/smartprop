import { z } from "zod";
import { PersonNameSchema } from "../common/person-name.schema.js";
import { blankToUndefined, multilineText } from "../common/text.schema.js";
import { TrafficSignalsSchema } from "../common/traffic-signals.schema.js";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { LocaleSchema } from "../site/locale.js";
import { ConsentTextVersionSchema } from "./consent.schema.js";
import { optionalEmail, optionalRawPhone, requireEmailOrPhone } from "./contact.schema.js";
import { ACTIVITY_BODY_MAX, HONEYPOT_MAX, TURNSTILE_TOKEN_MAX } from "./limits.js";

/**
 * Formulario público de contacto (`POST /public/leads`, L03, S3). El sitio valida con este schema y su
 * servidor reenvía el cuerpo a la API firmado con `SITE_API_KEY`.
 *
 * El `tenantId` NO existe en este cuerpo: sale de la firma HMAC del sitio (SEC-02). Un `tenantId` (o cualquier
 * campo no declarado) que llegue se descarta al parsear y nunca llega al servicio.
 *
 * Orden de la API (L03): firma → honeypot → rate limit → Turnstile → recién ahí este schema. Por eso el
 * honeypot y el token tienen un schema laxo aparte (`PublicLeadBotSignalsSchema`): la API los lee del cuerpo
 * crudo ANTES de validar el resto, y una sospecha de bot responde 200 simulado, nunca un error de validación.
 */

/** Mensaje del error de consentimiento (prototipo S3). */
export const CONSENT_REQUIRED_MESSAGE = "Tenés que aceptar para enviar la consulta.";

/** Campos que la API inspecciona antes de validar el formulario: honeypot y token de Turnstile. */
export const PublicLeadBotSignalsSchema = z.object({
  website: z.unknown().optional(),
  turnstileToken: z.unknown().optional(),
});
export type PublicLeadBotSignals = z.infer<typeof PublicLeadBotSignalsSchema>;

/** `true` si el honeypot (campo oculto `website`) trae algo: un humano no lo ve, un bot lo completa. */
export function isHoneypotTripped(website: unknown): boolean {
  return typeof website === "string"
    ? website.trim().length > 0
    : website !== undefined && website !== null;
}

export const PublicLeadRequestSchema = z
  .object({
    name: PersonNameSchema,
    email: optionalEmail,
    phone: optionalRawPhone,
    /** Mensaje opcional (el prototipo lo precarga). Se guarda como cuerpo de la actividad `inquiry`. */
    message: z.preprocess(
      blankToUndefined,
      multilineText("El mensaje", ACTIVITY_BODY_MAX).optional(),
    ),
    /** Publicación por la que consulta; sin ella es una consulta general (home, contacto). */
    listingId: z.preprocess(blankToUndefined, z.uuid("La publicación no es válida").optional()),
    locale: LocaleSchema,
    /** Casilla de consentimiento: solo `true` envía la consulta (D6, Ley 25.326). */
    consent: z.literal(true, CONSENT_REQUIRED_MESSAGE),
    /** Versión del texto que el visitante vio (`legal.privacy.version` del sitio). */
    consentTextVersion: ConsentTextVersionSchema,
    /** Señales de origen de la página actual; la API las clasifica en canal/plataforma/campaña (D3). */
    attribution: TrafficSignalsSchema.optional(),
    /** Honeypot (campo oculto): si trae algo, la API simula éxito y no guarda (D15 punto 4). */
    website: z.string().max(HONEYPOT_MAX).optional(),
    /** Token de Cloudflare Turnstile (invisible). */
    turnstileToken: z
      .string("No pudimos verificar que sos una persona. Reintentá")
      .min(1, "No pudimos verificar que sos una persona. Reintentá")
      .max(TURNSTILE_TOKEN_MAX, "El token de verificación no es válido"),
  })
  .superRefine(requireEmailOrPhone);
export type PublicLeadRequest = z.infer<typeof PublicLeadRequestSchema>;

/**
 * Respuesta del formulario. Es IDÉNTICA ante una consulta guardada (201) y ante una sospecha de bot (200
 * simulado, D15 punto 4): el bot no puede distinguirlas por el cuerpo. No lleva ids ni datos de la consulta.
 */
export const PublicLeadResponseDataSchema = z.object({ received: z.literal(true) });
export const PublicLeadResponseSchema = apiSuccessSchema(PublicLeadResponseDataSchema);
export type PublicLeadResponse = z.infer<typeof PublicLeadResponseSchema>;

/** Códigos HTTP de `POST /public/leads`. El servidor del sitio responde lo mismo al navegador en 200 y 201. */
export const PUBLIC_LEAD_HTTP_STATUS = {
  created: 201,
  simulated: 200,
  rate_limited: 429,
} as const;
