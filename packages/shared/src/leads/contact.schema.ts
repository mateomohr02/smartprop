import { z } from "zod";
import { EmailSchema } from "../common/email.schema.js";
import { PersonNameSchema } from "../common/person-name.schema.js";
import { PhoneE164Schema, RawPhoneSchema } from "../common/phone.schema.js";
import { blankToUndefined } from "../common/text.schema.js";

/** Mensaje del error "ni email ni teléfono" (prototipo S3: se muestra bajo el campo de email). */
export const CONTACT_REQUIRED_MESSAGE = "Ingresá un email válido o un teléfono.";

/** Email opcional de un formulario: `""` cuenta como "no lo completó". Sale normalizado (minúsculas). */
export const optionalEmail = z.preprocess(blankToUndefined, EmailSchema.optional());
/** Teléfono opcional de un formulario: `""` cuenta como "no lo completó". Sale compactado. */
export const optionalRawPhone = z.preprocess(blankToUndefined, RawPhoneSchema.optional());

/**
 * Regla de `Contact` (modelo-datos §4.3): al menos email o teléfono. Se aplica con `.superRefine` sobre
 * cualquier schema cuyo cuerpo tenga `email` y `phone`.
 */
export function requireEmailOrPhone(
  value: { email?: string | undefined; phone?: string | undefined },
  ctx: z.RefinementCtx,
): void {
  if (value.email === undefined && value.phone === undefined) {
    ctx.addIssue({ code: "custom", path: ["email"], message: CONTACT_REQUIRED_MESSAGE });
  }
}

/**
 * Datos de una persona que consulta. Es el insumo de la deduplicación (L03, FUN-03/04): la API normaliza el
 * email (minúsculas, ya hecho acá) y el teléfono (E.164 con `libphonenumber`) y busca el contacto del tenant
 * por `emailNorm` o `phoneE164`. Dos tenants nunca comparten contacto.
 */
export const ContactInputSchema = z
  .object({
    name: PersonNameSchema,
    email: optionalEmail,
    phone: optionalRawPhone,
  })
  .superRefine(requireEmailOrPhone);
export type ContactInput = z.infer<typeof ContactInputSchema>;

/**
 * Contacto para el panel (P5). Es dato personal 🔴: solo viaja a usuarios del tenant, nunca al sitio ni al
 * superadmin. `anonymizedAt` no nulo = nombre, email y teléfono ya fueron anonimizados (RN-08).
 */
export const ContactDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  phone: PhoneE164Schema.nullable(),
  anonymizedAt: z.iso.datetime().nullable(),
});
export type ContactDto = z.infer<typeof ContactDtoSchema>;

/** Contacto mínimo de una fila de lista (P4): sin email ni teléfono. */
export const ContactRefSchema = z.object({ id: z.uuid(), name: z.string() });
export type ContactRef = z.infer<typeof ContactRefSchema>;
