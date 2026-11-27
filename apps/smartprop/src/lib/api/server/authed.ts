import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ZodType } from "zod";
import { ROUTES } from "@/config/routes";
import { clearSessionCookies, COOKIE, writeCookies } from "@/lib/auth/cookies";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { refreshSession } from "./auth-api";
import { authCallContext } from "./context";
import { ApiError } from "../errors";
import {
  callApi,
  envelopeCode,
  envelopeData,
  type ServerApiResponse,
  type ServerCallOptions,
} from "./transport";

/**
 * Donde corre la llamada. En un Server Component las cookies son de solo lectura (Next no deja
 * escribirlas durante el render), asi que un 401 se resuelve pasando por `/sesion/renovar`. En una Server
 * Action o un Route Handler se puede escribir: se renueva y se reintenta una vez ahi mismo.
 */
export type SessionContext = "render" | "action";

export interface AuthedOptions<T> {
  method?: ServerCallOptions["method"];
  body?: unknown;
  /** Subida `multipart/form-data` (excluyente con `body`). */
  formData?: FormData;
  /** Cabeceras extra, p. ej. `Idempotency-Key` en los endpoints que mueven dinero. */
  headers?: Record<string, string>;
  schema: ZodType<T>;
  context: SessionContext;
  /** Ruta (sin basePath) a la que volver tras renovar la sesion en `render`. */
  returnTo?: string;
}

function loginUrl(): string {
  return ROUTES.login;
}

function failure(response: ServerApiResponse): ApiError {
  const body = response.body;
  const message =
    typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
      ? body.message
      : "Ocurrio un error inesperado. Intenta de nuevo.";
  const errors =
    typeof body === "object" && body !== null && "errors" in body ? body.errors : undefined;
  const existingId =
    typeof body === "object" &&
    body !== null &&
    "existingId" in body &&
    typeof body.existingId === "string"
      ? body.existingId
      : undefined;
  return new ApiError(message, {
    kind: "http",
    statusCode: response.status,
    code: envelopeCode(response),
    errors,
    retryAfterSeconds: response.retryAfterSeconds ?? undefined,
    existingId,
  });
}

/**
 * Cliente de API autenticado del lado del servidor: lee `sp_access` de la cookie httpOnly y lo manda en
 * `Authorization: Bearer`. Nunca reenvia cookies a las rutas autenticadas. El token jamas llega al
 * navegador salvo como cookie httpOnly que fija el servidor.
 *
 * - 401: renueva (serializado por sesion) y reintenta UNA vez; si el refresh falla, borra las cookies y
 *   lleva al login.
 * - 403 SUBSCRIPTION_BLOCKED: lleva a la pantalla de pago.
 * - Otro error: lanza `ApiError`.
 */
export async function authedRequest<T>(endpoint: string, options: AuthedOptions<T>): Promise<T> {
  const jar = await cookies();
  let access = jar.get(COOKIE.access)?.value;
  const refresh = jar.get(COOKIE.refresh)?.value;
  const base: ServerCallOptions = {
    method: options.method,
    body: options.body,
    formData: options.formData,
    headers: options.headers,
  };

  let response = access ? await callApi(endpoint, { ...base, bearer: access }) : null;

  if (response === null || response.status === 401) {
    if (options.context === "render") {
      const next = sanitizeNext(options.returnTo ?? ROUTES.panelHome) ?? ROUTES.panelHome;
      redirect(`${ROUTES.renewSession}?next=${encodeURIComponent(next)}`);
    }

    if (!refresh) {
      writeCookies(jar, clearSessionCookies());
      redirect(loginUrl());
    }
    const outcome = await refreshSession(refresh, await authCallContext(), {
      rereadToken: async () => (await cookies()).get(COOKIE.refresh)?.value,
    });
    if (outcome.kind === "unavailable") {
      throw new ApiError("No pudimos conectarnos con el servidor.", { kind: "network" });
    }
    // Carrera con otro pedido del mismo navegador: la sesion sigue viva, asi que NO se borra nada. Se va
    // al login, que si ya hay cookies nuevas manda a cada uno a su area.
    if (outcome.kind === "raced") redirect(loginUrl());
    writeCookies(jar, outcome.cookies);
    if (outcome.kind === "rejected") redirect(loginUrl());

    access = outcome.cookies.find((c) => c.name === COOKIE.access)?.value;
    if (!access) redirect(loginUrl());
    response = await callApi(endpoint, { ...base, bearer: access });
    if (response.status === 401) {
      writeCookies(jar, clearSessionCookies());
      redirect(loginUrl());
    }
  }

  if (response.status === 403 && envelopeCode(response) === "SUBSCRIPTION_BLOCKED") {
    redirect(ROUTES.subscriptionBlocked);
  }
  if (response.status < 200 || response.status >= 300) throw failure(response);

  // 204 (borrados): no hay cuerpo, el dato es `null`.
  const parsed = options.schema.safeParse(response.status === 204 ? null : envelopeData(response));
  if (!parsed.success) {
    throw new ApiError("El servidor respondio con un formato inesperado.", {
      kind: "invalid-response",
      statusCode: response.status,
    });
  }
  return parsed.data;
}
