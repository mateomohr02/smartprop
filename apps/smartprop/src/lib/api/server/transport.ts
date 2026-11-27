import "server-only";
import { getEnv } from "@/config/env";
import { parseApiSetCookies, type ApiCookieName, type ParsedCookie } from "@/lib/auth/cookies";
import { ApiError } from "../errors";

const TIMEOUT_MS = 10_000;
const MIN_RETRY_AFTER = 1;
const MAX_RETRY_AFTER = 24 * 60 * 60;
const DEFAULT_RETRY_AFTER = 15 * 60;

export interface ServerCallOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | undefined;
  body?: unknown;
  /** Cuerpo `multipart/form-data` (subida de archivos). Excluyente con `body`; el `Content-Type` lo arma `fetch`. */
  formData?: FormData | undefined;
  /** Cabeceras extra (p. ej. `Idempotency-Key`). No pisan `Authorization` ni `Accept`. */
  headers?: Record<string, string> | undefined;
  /** Access token: va en `Authorization: Bearer` (nunca en cookie, contrato de la API). */
  bearer?: string | undefined;
  /** Cookies a reenviar. Solo las rutas /auth/* las usan (`sp_refresh`, `sp_2fa`). */
  cookies?: Partial<Record<ApiCookieName, string>> | undefined;
  /** Cabeceras firmadas con la IP del visitante (`buildClientIpHeaders`). */
  clientIp?: Record<string, string> | undefined;
  signal?: AbortSignal | undefined;
}

export interface ServerApiResponse {
  status: number;
  /** Cuerpo JSON ya parseado (`undefined` si no habia o no era JSON). */
  body: unknown;
  /** Cookies de sesion que fijo la API, ya leidas. */
  setCookies: ParsedCookie[];
  /** Segundos de espera de `Retry-After` (solo en 429). */
  retryAfterSeconds: number | null;
}

/** Interpreta `Retry-After` en segundos; acota el valor y usa un default razonable si falta o es invalido. */
export function parseRetryAfter(value: string | null): number {
  if (value === null) return DEFAULT_RETRY_AFTER;
  const seconds = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_RETRY_AFTER;
  return Math.min(Math.max(seconds, MIN_RETRY_AFTER), MAX_RETRY_AFTER);
}

/**
 * Llamada de servidor a servidor a la API. Sin cabecera `Origin` (no es un navegador), sin cache y con
 * limite de tiempo. Los errores de red se convierten en `ApiError` de tipo `network`; nunca se loguean
 * cuerpos, cookies ni cabeceras (datos personales y secretos).
 */
export async function callApi(
  endpoint: string,
  options: ServerCallOptions = {},
): Promise<ServerApiResponse> {
  const {
    method = "GET",
    body,
    formData,
    headers: extra,
    bearer,
    cookies,
    clientIp,
    signal,
  } = options;
  const url = `${getEnv().NEXT_PUBLIC_API_URL.replace(/\/+$/, "")}/${endpoint.replace(/^\/+/, "")}`;

  const headers: Record<string, string> = { ...extra, Accept: "application/json", ...clientIp };
  if (body !== undefined && formData === undefined) headers["Content-Type"] = "application/json";
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (cookies) {
    const pairs = Object.entries(cookies).filter(([, v]) => typeof v === "string" && v !== "");
    if (pairs.length > 0) headers.Cookie = pairs.map(([k, v]) => `${k}=${v}`).join("; ");
  }

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const init: RequestInit = {
    method,
    headers,
    cache: "no-store",
    redirect: "manual",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  };
  if (formData !== undefined) init.body = formData;
  else if (body !== undefined) init.body = JSON.stringify(body);

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiError("No pudimos conectarnos con el servidor.", { kind: "network" });
  }

  let parsed: unknown;
  try {
    const text = await response.text();
    parsed = text === "" ? undefined : (JSON.parse(text) as unknown);
  } catch {
    parsed = undefined;
  }

  return {
    status: response.status,
    body: parsed,
    setCookies: parseApiSetCookies(response.headers.getSetCookie()),
    retryAfterSeconds:
      response.status === 429 ? parseRetryAfter(response.headers.get("retry-after")) : null,
  };
}

/** `data` de un sobre de exito `{ status: "success", data }`, o `undefined` si el cuerpo no lo es. */
export function envelopeData(response: ServerApiResponse): unknown {
  const { body } = response;
  if (typeof body === "object" && body !== null && "status" in body && body.status === "success") {
    return "data" in body ? body.data : null;
  }
  return undefined;
}

/** Codigo de error de dominio (`code`) de un sobre de error, si lo hay. */
export function envelopeCode(response: ServerApiResponse): string | undefined {
  const { body } = response;
  if (
    typeof body === "object" &&
    body !== null &&
    "code" in body &&
    typeof body.code === "string"
  ) {
    return body.code;
  }
  return undefined;
}
