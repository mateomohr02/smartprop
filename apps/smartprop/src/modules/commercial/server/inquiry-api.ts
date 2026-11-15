import "server-only";
import { isProductionEnv } from "@/config/indexing";
import { callApi, type ServerApiResponse } from "@/lib/api/server/transport";
import { ApiError } from "@/lib/api/errors";
import type { InquiryRequestBody } from "../schemas/inquiry.schema";

/** Endpoint (relativo a `NEXT_PUBLIC_API_URL`, que ya incluye `/api/v1`). Lo construye backend en M10-02. */
export const COMMERCIAL_INQUIRY_ENDPOINT = "public/commercial-inquiries";

export interface InquiryFieldError {
  field: string;
  message: string;
}

/** Resultado de dominio de enviar una consulta, ya sin detalles de HTTP. 201 y 200 simulado son iguales aca. */
export type InquiryApiResult =
  | { kind: "accepted" }
  | { kind: "validation"; fieldErrors: InquiryFieldError[] }
  | { kind: "rate_limited"; retryAfterSeconds: number }
  | { kind: "unavailable" };

export interface InquiryCallContext {
  /** Cabeceras `X-SP-Client-*` con la IP real del visitante, firmadas. */
  clientIp: Record<string, string>;
}

/** Puerto hacia la API: hay una implementacion HTTP y una falsa para pruebas. */
export interface CommercialInquiryApi {
  submit(body: InquiryRequestBody, ctx: InquiryCallContext): Promise<InquiryApiResult>;
}

function readFieldErrors(body: unknown): InquiryFieldError[] {
  if (typeof body !== "object" || body === null || !("errors" in body)) return [];
  const { errors } = body;
  if (!Array.isArray(errors)) return [];
  const out: InquiryFieldError[] = [];
  for (const item of errors) {
    if (typeof item !== "object" || item === null) continue;
    const { field, message } = item as Record<string, unknown>;
    if (typeof field === "string" && typeof message === "string") out.push({ field, message });
  }
  return out;
}

export function resultFromResponse(response: ServerApiResponse): InquiryApiResult {
  if (response.status === 200 || response.status === 201) return { kind: "accepted" };
  if (response.status === 422) {
    return { kind: "validation", fieldErrors: readFieldErrors(response.body) };
  }
  if (response.status === 429) {
    return { kind: "rate_limited", retryAfterSeconds: response.retryAfterSeconds ?? 900 };
  }
  // 503, 5xx, 404 (endpoint aun no desplegado) y cualquier otro: no disponible.
  return { kind: "unavailable" };
}

export const httpInquiryApi: CommercialInquiryApi = {
  async submit(body, ctx) {
    try {
      const response = await callApi(COMMERCIAL_INQUIRY_ENDPOINT, {
        method: "POST",
        body,
        clientIp: ctx.clientIp,
      });
      return resultFromResponse(response);
    } catch (error) {
      if (error instanceof ApiError && error.kind === "network") return { kind: "unavailable" };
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

/**
 * API falsa: decide por el token de Turnstile, igual que la real decidiria por la verificacion. NO guarda nada.
 * Honeypot lleno o token invalido: exito simulado (200), como el endpoint real.
 */
export const fakeInquiryApi: CommercialInquiryApi = {
  submit(body) {
    if (body.website !== "") return Promise.resolve({ kind: "accepted" });
    switch (body.turnstileToken) {
      case FAKE_INQUIRY_TOKENS.unavailable:
        return Promise.resolve({ kind: "unavailable" });
      case FAKE_INQUIRY_TOKENS.limited:
        return Promise.resolve({ kind: "rate_limited", retryAfterSeconds: 120 });
      case FAKE_INQUIRY_TOKENS.rejected:
        return Promise.resolve({
          kind: "validation",
          fieldErrors: [{ field: "email", message: "El email no es válido" }],
        });
      default:
        return Promise.resolve({ kind: "accepted" });
    }
  },
};

/**
 * Elige la implementacion: `COMMERCIAL_INQUIRY_DRIVER=fake` usa el falso (pruebas E2E y desarrollo mientras no
 * exista el endpoint); cualquier otro valor, el HTTP. El falso jamas corre en produccion: falla cerrado.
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
