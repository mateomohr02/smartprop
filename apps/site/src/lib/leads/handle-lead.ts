import "server-only";
import {
  HONEYPOT_MAX,
  PublicLeadRequestSchema,
  contactFormStateFromOutcome,
  isHoneypotTripped,
  type ContactFormOutcome,
  type ContactFormState,
} from "@smartprop/shared/leads";
import { TrafficSignalsSchema } from "@smartprop/shared/common";
import type { FieldError } from "@smartprop/shared/http";
import { resolveUserAgent, resolveVisitorIp, type VisitorConfig } from "@/lib/visitor/request-info";
import { isSameOriginRequest, readBodyText } from "@/lib/visitor/same-origin";

/** Un formulario de consulta pesa unos KiB (mensaje de hasta 5.000 caracteres); mas que esto no es un formulario. */
const MAX_BODY_BYTES = 32 * 1024;
const MAX_RETRY_AFTER_SECONDS = 3_600;

export interface LeadHandlerDeps {
  visitor: () => VisitorConfig;
  /** IP de reemplazo SOLO del modo local de la demo (ver `resolveVisitorIp`); sin ella, sin IP -> 503. */
  fallbackClientIp?: () => string | undefined;
  /** Envio firmado a la API (`apiSend`): nunca lanza, devuelve el resultado HTTP o `network_error`. */
  send: (
    path: string,
    options: {
      method: "POST";
      body: unknown;
      visitor: { clientIp: string; userAgent?: string | undefined };
    },
  ) => Promise<ContactFormOutcome>;
}

const UNAVAILABLE: ContactFormState = { status: "error", reason: "unavailable" };

/** Respuesta al navegador: siempre `{ state }` (un `ContactFormState` de shared) y nunca cacheable. */
function reply(state: ContactFormState, status: number, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify({ state }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
}

function validationFailure(fieldErrors: FieldError[]): Response {
  return reply({ status: "error", reason: "validation", fieldErrors }, 422);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `POST /api/leads` del sitio (L03): recibe el formulario del navegador, lo valida con el schema compartido,
 * agrega lo que el navegador NO decide y lo reenvia firmado a `POST /public/leads`.
 *  - el `tenantId` no existe en el cuerpo: lo pone la firma con `TENANT_ID` (un `tenantId` del navegador se descarta);
 *  - IP y user-agent salen del request REAL (`request-info.ts`) y viajan en cabeceras dentro de la firma;
 *  - el honeypot lleno se reenvia solo (la API responde 200 simulado y es quien lo cuenta): ningun dato mas;
 *  - la atribucion es opcional: si no cumple el schema se descarta, no frena la consulta;
 *  - 200/201 → exito; 429 → `rate_limited` con `Retry-After`; 422 → errores por campo; resto (503, firma, red,
 *    sin IP del visitante) → `unavailable`, que muestra el respaldo de WhatsApp y telefono (D15 punto 8).
 */
export async function handleLead(request: Request, deps: LeadHandlerDeps): Promise<Response> {
  if (!isSameOriginRequest(request)) return reply(UNAVAILABLE, 403);

  const text = await readBodyText(request, MAX_BODY_BYTES);
  if (text === null) return validationFailure([]);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return validationFailure([]);
  }
  if (!isRecord(raw)) return validationFailure([]);

  let body: unknown;
  if (isHoneypotTripped(raw.website)) {
    body = { website: String(raw.website).slice(0, HONEYPOT_MAX) };
  } else {
    const attribution = TrafficSignalsSchema.safeParse(raw.attribution);
    const parsed = PublicLeadRequestSchema.safeParse({
      ...raw,
      attribution: attribution.success ? attribution.data : undefined,
    });
    if (!parsed.success) {
      return validationFailure(
        parsed.error.issues.map((issue) => ({
          field: issue.path.join(".") || "form",
          message: issue.message,
        })),
      );
    }
    body = parsed.data;
  }

  const clientIp = resolveVisitorIp(request.headers, deps.visitor(), deps.fallbackClientIp?.());
  if (clientIp === null) return reply(UNAVAILABLE, 503);
  const userAgent = resolveUserAgent(request.headers) ?? undefined;

  const outcome = await deps.send("/public/leads", {
    method: "POST",
    body,
    visitor: { clientIp, userAgent },
  });
  const state = contactFormStateFromOutcome(outcome);
  switch (state.status) {
    case "success":
      return reply(state, 200);
    case "rate_limited": {
      const seconds = Math.min(
        Math.max(Math.ceil(state.retryAfterSeconds ?? 0), 0),
        MAX_RETRY_AFTER_SECONDS,
      );
      const limited: ContactFormState = {
        status: "rate_limited",
        retryAfterSeconds: state.retryAfterSeconds === null ? null : seconds,
      };
      return reply(limited, 429, seconds > 0 ? { "retry-after": String(seconds) } : {});
    }
    case "error":
      return state.reason === "validation" ? reply(state, 422) : reply(state, 503);
    default:
      return reply(UNAVAILABLE, 503);
  }
}
