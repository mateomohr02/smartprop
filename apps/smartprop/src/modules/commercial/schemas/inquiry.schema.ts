import { RawPhoneSchema } from "@smartprop/shared/common";
import { z } from "zod";

/**
 * Contrato de `POST /public/commercial-inquiries` (lo construye backend en M10-02; cuando exista en
 * `packages/shared` este archivo pasa a importar de ahi).
 *
 * Request (JSON): `name`, `email`, `phone?` (texto compactado), `message`, `consent: true`, `website` (honeypot: debe
 * ir vacio), `turnstileToken`. La IP del visitante viaja firmada en `X-SP-Client-*` (como en /auth).
 * Respuestas: 201 creada · 200 simulada (honeypot lleno o Turnstile invalido: indistinguible para el visitante) ·
 * 422 validacion (`errors: [{ field, message }]`) · 429 rate limit (`Retry-After`) · 503 no disponible.
 */
export const INQUIRY_LIMITS = {
  nameMax: 100,
  emailMax: 254,
  phoneMax: 30,
  messageMin: 10,
  messageMax: 2000,
} as const;

export const INQUIRY_CONSENT_TEXT =
  "Acepto que Smart Business use estos datos para responder mi consulta. Se conservan hasta 90 días.";

const nameSchema = z
  .string("Ingresá tu nombre")
  .trim()
  .min(2, "Ingresá tu nombre")
  .max(INQUIRY_LIMITS.nameMax, "El nombre es demasiado largo");

const emailSchema = z
  .string("Ingresá tu email")
  .trim()
  .max(INQUIRY_LIMITS.emailMax, "El email es demasiado largo")
  .pipe(z.email("El email no es válido"));

const messageSchema = z
  .string("Escribí tu consulta")
  .trim()
  .min(
    INQUIRY_LIMITS.messageMin,
    `Contanos un poco más (al menos ${INQUIRY_LIMITS.messageMin} caracteres)`,
  )
  .max(INQUIRY_LIMITS.messageMax, "La consulta es demasiado larga");

/** Lo que escribe la persona en el formulario. El telefono es opcional: vacio es valido. */
export const InquiryFormSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  phone: z
    .string()
    .max(INQUIRY_LIMITS.phoneMax, "El teléfono es demasiado largo")
    .refine(
      (v) => v.trim() === "" || RawPhoneSchema.safeParse(v).success,
      "Ingresá un teléfono válido",
    ),
  message: messageSchema,
  consent: z.boolean().refine((v) => v, "Tenés que aceptarlo para poder enviar la consulta"),
  /** Honeypot: las personas no lo ven; si viene con texto, la API responde 200 simulado. */
  website: z.string().max(200),
});
export type InquiryFormValues = z.infer<typeof InquiryFormSchema>;

/** Lo que recibe la accion de servidor (formulario + token de Turnstile). */
export const InquiryInputSchema = InquiryFormSchema.extend({
  turnstileToken: z.string().min(1).max(4096),
});
export type InquiryInput = z.infer<typeof InquiryInputSchema>;

/** Cuerpo exacto que se manda a la API. */
export interface InquiryRequestBody {
  name: string;
  email: string;
  phone?: string;
  message: string;
  consent: true;
  website: string;
  turnstileToken: string;
}

export function toRequestBody(input: InquiryInput): InquiryRequestBody {
  const phone = input.phone.trim() === "" ? undefined : RawPhoneSchema.parse(input.phone);
  return {
    name: input.name.trim(),
    email: input.email.trim(),
    ...(phone ? { phone } : {}),
    message: input.message.trim(),
    consent: true,
    website: input.website,
    turnstileToken: input.turnstileToken,
  };
}
