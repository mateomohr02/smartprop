import "server-only";
import {
  COMMERCIAL_INQUIRY_HTTP_STATUS,
  type CommercialInquiryRequest,
  type ContactFormOutcome,
  type FieldError,
} from "@smartprop/shared";
import { isProductionEnv } from "@/config/indexing";
import { ApiError } from "@/lib/api/errors";
import { callApi, type ServerApiResponse } from "@/lib/api/server/transport";

/** Endpoint (relativo a `NEXT_PUBLIC_API_URL`, que ya incluye `/api/v1`): `POST /public/commercial-inquiries`. */
export const COMMERCIAL_INQUIRY_ENDPOINT = "public/commercial-inquiries";

export interface InquiryCallContext {
  /** Cabeceras `X-SP-Client-*` con la IP real del visitante, firmadas. */
  clientIp: Record<string, string>;
}

/**
 * Puerto hacia la API: devuelve el `ContactFormOutcome` del contrato (respuesta HTTP o red caida), que
 * `commercialInquiryFormStateFromOutcome` convierte en el estado del formulario. Hay una implementacion HTTP y una
 * falsa para pruebas.
 */
export interface CommercialInquiryApi {
  submit(body: CommercialInquiryRequest, ctx: InquiryCallContext): Promise<ContactFormOutcome>;
}

function readFieldErrors(body: unknown): FieldError[] {
  if (typeof body !== "object" || body === null || !("errors" in body)) return [];
  const { errors } = body;
  if (!Array.isArray(errors)) return [];
  const out: FieldError[] = [];
  for (const item of errors) {
    if (typeof item !== "object" || item === null) continue;
    const { field, message } = item as Record<string, unknown>;
    if (typeof field === "string" && typeof message === "string") out.push({ field, message });
  }
  return out;
}

export function outcomeFromResponse(response: ServerApiResponse): ContactFormOutcome {
  const outcome: ContactFormOutcome & { kind: "response" } = {
    kind: "response",
    httpStatus: response.status,
  };
  if (response.status === COMMERCIAL_INQUIRY_HTTP_STATUS.validation) {
    outcome.fieldErrors = readFieldErrors(response.body);
  }
  if (response.status === COMMERCIAL_INQUIRY_HTTP_STATUS.rate_limited) {
    if (response.retryAfterSeconds !== null) outcome.retryAfterSeconds = response.retryAfterSeconds;
  }
  return outcome;
}

export const httpInquiryApi: CommercialInquiryApi = {
  async submit(body, ctx) {
    try {
      const response = await callApi(COMMERCIAL_INQUIRY_ENDPOINT, {
        method: "POST",
        body,
        clientIp: ctx.clientIp,
      });
      return outcomeFromResponse(response);
    } catch (error) {
      if (error instanceof ApiError && error.kind === "network") return { kind: "network_error" };
      throw error;
    }
  },
};

/** Tokens de prueba que entiende el falso (mismos nombres que el Turnstile falso del sitio de la inmobiliaria). */
export const FAKE_INQUIRY_TOKENS = {
  valid: "fake-turnstile-valid",
  invalid: "fake-turnstile-invalid",
  unavailable: "fake-turnstile-unavailable",
  limited: "fake-turnstile-limited",
  rejected: "fake-turnstile-rejected",
} as const;

const status = COMMERCIAL_INQUIRY_HTTP_STATUS;

/**
 * API falsa: decide por el token de Turnstile, igual que la real decidiria por la verificacion. NO guarda nada.
 * Honeypot lleno o token invalido: 200 simulado, como el endpoint real.
 */
export const fakeInquiryApi: CommercialInquiryApi = {
  submit(body) {
    const response = (httpStatus: number, extra: Partial<ContactFormOutcome> = {}) =>
      Promise.resolve({ kind: "response", httpStatus, ...extra } as ContactFormOutcome);
    if (body.website) return response(status.simulated);
    switch (body.turnstileToken) {
      case FAKE_INQUIRY_TOKENS.invalid:
        return response(status.simulated);
      case FAKE_INQUIRY_TOKENS.unavailable:
        return response(status.unavailable);
      case FAKE_INQUIRY_TOKENS.limited:
        return response(status.rate_limited, { retryAfterSeconds: 120 });
      case FAKE_INQUIRY_TOKENS.rejected:
        return response(status.validation, {
          fieldErrors: [{ field: "email", message: "El email no es válido" }],
        });
      default:
        return response(status.created);
    }
  },
};

/**
 * Elige la implementacion: `COMMERCIAL_INQUIRY_DRIVER=fake` usa el falso (pruebas E2E); cualquier otro valor, el
 * HTTP. El falso jamas corre en produccion: falla cerrado.
 */
export function getCommercialInquiryApi(
  env: Readonly<Record<string, string | undefined>> = process.env,
): CommercialInquiryApi {
  if (env.COMMERCIAL_INQUIRY_DRIVER !== "fake") return httpInquiryApi;
  if (isProductionEnv(env.VERCEL_ENV)) {
    throw new Error("COMMERCIAL_INQUIRY_DRIVER=fake no se permite en produccion");
  }
  return fakeInquiryApi;
}
