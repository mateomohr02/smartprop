import type { ContactFormState } from "@smartprop/shared/leads";

/**
 * Envio del formulario al servidor DEL SITIO (`/api/leads`, mismo origen: es el que firma con HMAC y reenvia a la
 * API; el navegador nunca habla con la API ni decide el tenant). Sin cookies (`credentials: "omit"`). Devuelve
 * siempre un `ContactFormState`: cualquier falla (red, timeout, respuesta inesperada) es `unavailable`, que muestra
 * el respaldo de WhatsApp y telefono. Solo tipos de shared: nada de Zod en el navegador.
 */
export const LEADS_ENDPOINT = "/api/leads";
const SUBMIT_TIMEOUT_MS = 20_000;

const UNAVAILABLE: ContactFormState = { status: "error", reason: "unavailable" };

function isFieldErrors(value: unknown): value is Array<{ field: string; message: string }> {
  return (
    Array.isArray(value) &&
    value.every(
      (e) =>
        typeof e === "object" &&
        e !== null &&
        typeof (e as { field?: unknown }).field === "string" &&
        typeof (e as { message?: unknown }).message === "string",
    )
  );
}

/** Acepta solo estados bien formados del servidor del sitio; el resto es `unavailable`. */
export function parseSubmitState(json: unknown): ContactFormState {
  const state = (json as { state?: Record<string, unknown> } | null)?.state;
  if (typeof state !== "object" || state === null) return UNAVAILABLE;
  if (state.status === "success") return { status: "success" };
  if (state.status === "rate_limited") {
    const seconds = state.retryAfterSeconds;
    return {
      status: "rate_limited",
      retryAfterSeconds: typeof seconds === "number" && Number.isFinite(seconds) ? seconds : null,
    };
  }
  if (state.status === "error" && state.reason === "validation") {
    return {
      status: "error",
      reason: "validation",
      fieldErrors: isFieldErrors(state.fieldErrors) ? state.fieldErrors : [],
    };
  }
  return UNAVAILABLE;
}

export async function submitInquiry(
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<ContactFormState> {
  try {
    const response = await fetchImpl(LEADS_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    });
    return parseSubmitState(await response.json());
  } catch {
    return UNAVAILABLE;
  }
}
