/**
 * Reglas del formulario de contacto comercial que corren en el NAVEGADOR. Sin Zod ni valores de
 * `@smartprop/shared` (el barril arrastra decenas de KiB y empeora el TBT/LCP): del contrato solo se importan TIPOS
 * (se borran al compilar). La validacion autoritativa es la del servidor con `CommercialInquiryRequestSchema`
 * (`server/submit-inquiry.ts`); la de aca solo evita un viaje cuando el error es obvio. Los limites duplicados de
 * abajo los fija una prueba contra `packages/shared` (`inquiry-form.test.ts`).
 */
import type { CommercialInquiryRequest } from "@smartprop/shared";
import { COMMERCIAL_PRIVACY_POLICY_VERSION } from "../content/legal";

export const INQUIRY_LIMITS = {
  nameMax: 120,
  messageMin: 10,
  messageMax: 2000,
  phoneMaxRaw: 30,
  phoneDigitsMin: 8,
  phoneDigitsMax: 15,
} as const;

export interface InquiryFormValues {
  name: string;
  email: string;
  phone: string;
  message: string;
  consent: boolean;
  /** Honeypot: las personas no lo ven; si viene con texto, la API responde 200 simulado. */
  website: string;
}

export type InquiryFormField = "name" | "email" | "phone" | "message" | "consent";
export const INQUIRY_FORM_FIELDS: readonly InquiryFormField[] = [
  "name",
  "email",
  "phone",
  "message",
  "consent",
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RAW_PHONE_CHARS = /^\+?[\d\s().-]+$/;

export function validateInquiryForm(
  values: InquiryFormValues,
): Partial<Record<InquiryFormField, string>> {
  const errors: Partial<Record<InquiryFormField, string>> = {};
  const name = values.name.trim();
  if (name.length === 0) errors.name = "El nombre es obligatorio";
  else if (name.length > INQUIRY_LIMITS.nameMax) {
    errors.name = `El nombre no puede superar los ${INQUIRY_LIMITS.nameMax} caracteres`;
  }

  const email = values.email.trim();
  if (email.length === 0) errors.email = "Ingresá tu email";
  else if (!EMAIL.test(email)) errors.email = "El email no es válido";

  const phone = values.phone.trim();
  if (phone.length > 0) {
    const digits = phone.replace(/\D/g, "").length;
    if (
      phone.length > INQUIRY_LIMITS.phoneMaxRaw ||
      !RAW_PHONE_CHARS.test(phone) ||
      digits < INQUIRY_LIMITS.phoneDigitsMin ||
      digits > INQUIRY_LIMITS.phoneDigitsMax
    ) {
      errors.phone = "Ingresá un teléfono válido";
    }
  }

  const message = values.message.trim();
  if (message.length < INQUIRY_LIMITS.messageMin) {
    errors.message = `El mensaje debe tener al menos ${INQUIRY_LIMITS.messageMin} caracteres`;
  } else if (message.length > INQUIRY_LIMITS.messageMax) {
    errors.message = `El mensaje no puede superar los ${INQUIRY_LIMITS.messageMax} caracteres`;
  }

  if (!values.consent) errors.consent = "Tenés que aceptarlo para poder enviar la consulta";
  return errors;
}

/** Resolver de React Hook Form sin Zod: devuelve los valores o los errores por campo. */
export function inquiryResolver(values: InquiryFormValues) {
  const found = validateInquiryForm(values);
  const entries = Object.entries(found);
  if (entries.length === 0) return { values, errors: {} };
  return {
    values: {},
    errors: Object.fromEntries(
      entries.map(([field, message]) => [field, { type: "validate", message }]),
    ),
  };
}

/**
 * Cuerpo para la accion de servidor, con la forma del contrato `CommercialInquiryRequest` (el servidor lo valida
 * y lo reenvia a la API). Lo vacio (telefono) se omite.
 */
export function buildInquiryRequest(
  values: InquiryFormValues,
  turnstileToken: string,
): CommercialInquiryRequest {
  const phone = values.phone.trim();
  return {
    name: values.name.trim(),
    email: values.email.trim(),
    ...(phone ? { phone } : {}),
    message: values.message.trim(),
    consent: true,
    consentTextVersion: COMMERCIAL_PRIVACY_POLICY_VERSION,
    website: values.website,
    turnstileToken,
  };
}

/** Minutos que se le muestran a la persona ante un 429 (`Retry-After` en segundos); minimo 1. */
export function retryMinutes(seconds: number | null): number {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return 1;
  return Math.max(1, Math.ceil(seconds / 60));
}
