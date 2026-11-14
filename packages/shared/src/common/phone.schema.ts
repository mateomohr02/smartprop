import { z } from "zod";

/** Teléfono normalizado E.164: `+` y de 8 a 15 dígitos, sin ceros iniciales en el código de país. */
export const PHONE_E164_REGEX = /^\+[1-9]\d{7,14}$/;

export const PhoneE164Schema = z
  .string("El teléfono es obligatorio")
  .regex(PHONE_E164_REGEX, "El teléfono debe estar en formato internacional (ej. +5493434123456)");
export type PhoneE164 = z.infer<typeof PhoneE164Schema>;

/** Largo máximo del texto crudo de un teléfono (con espacios, guiones y paréntesis). */
export const RAW_PHONE_MAX_LENGTH = 30;
const RAW_PHONE_CHARS = /^\+?[\d\s().-]+$/;

/** Quita espacios, puntos, guiones y paréntesis; conserva el `+` inicial. No agrega código de país. */
export function compactPhone(raw: string): string {
  const trimmed = raw.trim();
  const plus = trimmed.startsWith("+") ? "+" : "";
  return plus + trimmed.replace(/\D/g, "");
}

/**
 * Teléfono tal como lo escribe una persona (formulario del sitio, carga manual): se acepta "+54 9 343 412-3456",
 * "(0343) 15 412 3456", etc. Devuelve el texto compactado (`+5493434123456`, `03434123456`).
 *
 * Este schema NO produce E.164: eso necesita `libphonenumber` y la región por defecto, que viven en la API
 * (`Contact.phoneE164`, modelo-datos §4.3). Acá solo se descarta lo que no puede ser un teléfono: letras,
 * símbolos, menos de 8 o más de 15 dígitos.
 */
export const RawPhoneSchema = z
  .string("El teléfono debe ser un texto")
  .trim()
  .max(RAW_PHONE_MAX_LENGTH, "El teléfono es demasiado largo")
  .refine((v) => RAW_PHONE_CHARS.test(v), "Ingresá un teléfono válido")
  .transform(compactPhone)
  .refine((v) => {
    const digits = v.replace(/\D/g, "").length;
    return digits >= 8 && digits <= 15;
  }, "Ingresá un teléfono válido");
export type RawPhone = z.infer<typeof RawPhoneSchema>;
