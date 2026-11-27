import "server-only";
import { ApiError } from "../errors";
import { authedRequest, type AuthedOptions } from "./authed";

/** Fallos que la UI sabe mostrar. Se decide por `kind`/`code`, nunca por el texto de la API. */
export type CallFailureKind =
  | "validation"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "feature"
  | "unavailable"
  | "unknown";

export interface FieldError {
  field: string;
  message: string;
  code?: string;
}

export type CallResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      kind: CallFailureKind;
      statusCode: number;
      /** Codigo de dominio de la API (`PUBLISH_VALIDATION_FAILED`, `LISTING_CLOSED`, ...). */
      code?: string;
      /** Texto de la API (ya en espanol): solo se muestra si no hay un texto propio para el caso. */
      message: string;
      fieldErrors: FieldError[];
      /** Solo en un 429 con `Retry-After`: segundos hasta poder reintentar. */
      retryAfterSeconds?: number;
      /** Solo en 409 `PERSON_DUPLICATE`: la persona que ya tiene ese documento. */
      existingId?: string;
    };

function readFieldErrors(errors: unknown): FieldError[] {
  if (!Array.isArray(errors)) return [];
  const out: FieldError[] = [];
  for (const item of errors) {
    if (typeof item !== "object" || item === null) continue;
    const { field, message, code } = item as Record<string, unknown>;
    if (typeof field !== "string" || typeof message !== "string") continue;
    out.push({ field, message, ...(typeof code === "string" ? { code } : {}) });
  }
  return out;
}

function kindOf(error: ApiError): CallFailureKind {
  if (error.kind !== "http") return "unavailable";
  if (error.code === "FEATURE_NOT_AVAILABLE") return "feature";
  switch (error.statusCode) {
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 409:
      return "conflict";
    case 422:
      return "validation";
    case 429:
      return "rate_limited";
    case 502:
    case 503:
    case 504:
      return "unavailable";
    default:
      return "unknown";
  }
}

/**
 * Llamada autenticada desde una Server Action que devuelve un resultado serializable en vez de lanzar.
 * Los redirects (sesion vencida, panel bloqueado por falta de pago) NO se atrapan: los resuelve
 * `authedRequest` y Next los sigue.
 */
export async function callAction<T>(
  endpoint: string,
  options: Omit<AuthedOptions<T>, "context">,
): Promise<CallResult<T>> {
  try {
    const data = await authedRequest<T>(endpoint, { ...options, context: "action" });
    return { ok: true, data };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    return {
      ok: false,
      kind: kindOf(error),
      statusCode: error.statusCode,
      ...(error.code ? { code: error.code } : {}),
      message: error.message,
      fieldErrors: readFieldErrors(error.errors),
      ...(error.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
      ...(error.existingId ? { existingId: error.existingId } : {}),
    };
  }
}
