import type { FieldError } from "../http/api-response.schema.js";

/**
 * Estados del formulario de contacto del sitio (S3, L03). El sitio los renderiza; este módulo fija los
 * nombres y la regla que lleva de la respuesta de la API (o de un fallo de red) al estado.
 *
 *  - `idle`: formulario listo.
 *  - `sending`: botón deshabilitado con `aria-busy`.
 *  - `success`: "¡Recibimos tu consulta!" (también ante el 200 simulado: no se distingue).
 *  - `error`: dos causas. `validation` muestra los errores por campo; `unavailable` (API caída, firma o
 *    configuración inválidas) muestra el fallback de WhatsApp y teléfono (D15 punto 8): nunca se pierde la
 *    intención de contacto.
 *  - `rate_limited`: demasiados envíos (429 `RATE_LIMITED`); lleva `retryAfterSeconds` si la API lo informó.
 */
export const CONTACT_FORM_STATUSES = [
  "idle",
  "sending",
  "success",
  "error",
  "rate_limited",
] as const;
export type ContactFormStatus = (typeof CONTACT_FORM_STATUSES)[number];

export const CONTACT_FORM_ERROR_REASONS = ["validation", "unavailable"] as const;
export type ContactFormErrorReason = (typeof CONTACT_FORM_ERROR_REASONS)[number];

export type ContactFormState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "success" }
  | { status: "error"; reason: "validation"; fieldErrors: FieldError[] }
  | { status: "error"; reason: "unavailable" }
  | { status: "rate_limited"; retryAfterSeconds: number | null };

export const CONTACT_FORM_INITIAL_STATE: ContactFormState = { status: "idle" };

/** Resultado de llamar al servidor del sitio (o a la API): una respuesta HTTP o un fallo de red/timeout. */
export type ContactFormOutcome =
  | { kind: "response"; httpStatus: number; retryAfterSeconds?: number; fieldErrors?: FieldError[] }
  | { kind: "network_error" };

/** Estado al enviar: solo se puede enviar desde `idle`, `error` o `rate_limited`. */
export function contactFormStateOnSubmit(current: ContactFormState): ContactFormState {
  return current.status === "sending" || current.status === "success"
    ? current
    : { status: "sending" };
}

/**
 * Estado resultante de una respuesta: 200/201 → `success`; 429 → `rate_limited`; 400/422 → `error` de
 * validación (si la respuesta no trae errores por campo, queda con la lista vacía); cualquier otra cosa
 * (401, 403, 404, 5xx, red caída) → `error` de indisponibilidad con el fallback de WhatsApp.
 */
export function contactFormStateFromOutcome(outcome: ContactFormOutcome): ContactFormState {
  if (outcome.kind === "network_error") return { status: "error", reason: "unavailable" };
  const { httpStatus } = outcome;
  if (httpStatus === 200 || httpStatus === 201) return { status: "success" };
  if (httpStatus === 429) {
    return { status: "rate_limited", retryAfterSeconds: outcome.retryAfterSeconds ?? null };
  }
  if (httpStatus === 400 || httpStatus === 422) {
    return { status: "error", reason: "validation", fieldErrors: outcome.fieldErrors ?? [] };
  }
  return { status: "error", reason: "unavailable" };
}
