import {
  LoginResponseSchema,
  RefreshResponseSchema,
  TotpVerifyResponseSchema,
  type LoginResponse,
  type SessionDto,
} from "@smartprop/shared";
import type { ZodType } from "zod";
import { clearSessionCookies, COOKIE, profileCookie, type ParsedCookie } from "@/lib/auth/cookies";
import { ApiError } from "../errors";
import { createSingleFlight } from "./single-flight";
import { callApi, envelopeData, type ServerApiResponse, type ServerCallOptions } from "./transport";

/** Contexto de una llamada a la superficie `auth`: la IP real del visitante, ya firmada. */
export interface AuthCallContext {
  clientIp: Record<string, string>;
}

export type FailureKind = "invalid" | "validation" | "locked" | "conflict" | "unavailable";

export interface AuthFailure {
  kind: FailureKind;
  /** Solo con `locked`: segundos hasta poder reintentar (`Retry-After`). */
  retryAfterSeconds?: number;
}

export type AuthResult<T> =
  { ok: true; data: T; cookies: ParsedCookie[] } | { ok: false; failure: AuthFailure };

/**
 * Traduce un estado HTTP a un fallo de dominio. Los mensajes al usuario salen de `auth-messages`, nunca
 * del texto de la API. 401 y 403 en el login son el mismo fallo ("invalid"): no se revela si el email existe.
 */
export function failureFromStatus(response: ServerApiResponse): AuthFailure {
  switch (response.status) {
    case 401:
    case 403:
      return { kind: "invalid" };
    case 409:
      return { kind: "conflict" };
    case 422:
      return { kind: "validation" };
    case 429:
      return { kind: "locked", retryAfterSeconds: response.retryAfterSeconds ?? 900 };
    default:
      return { kind: "unavailable" };
  }
}

async function safeCall(
  endpoint: string,
  options: ServerCallOptions,
): Promise<ServerApiResponse | null> {
  try {
    return await callApi(endpoint, options);
  } catch (error) {
    if (error instanceof ApiError && error.kind === "network") return null;
    throw error;
  }
}

function refreshMaxAge(cookies: readonly ParsedCookie[]): number {
  return cookies.find((c) => c.name === COOKIE.refresh)?.maxAge ?? 0;
}

interface PostOptions<T> {
  body?: unknown;
  cookies?: ServerCallOptions["cookies"];
  schema: ZodType<T> | null;
  ctx: AuthCallContext;
  /** Extrae la sesion de la respuesta para guardar el perfil de pantalla. */
  sessionOf?: (data: T) => SessionDto | null;
}

async function postAuth<T>(endpoint: string, options: PostOptions<T>): Promise<AuthResult<T>> {
  const response = await safeCall(endpoint, {
    method: "POST",
    body: options.body,
    cookies: options.cookies,
    clientIp: options.ctx.clientIp,
  });
  if (response === null) return { ok: false, failure: { kind: "unavailable" } };
  if (response.status < 200 || response.status >= 300) {
    return { ok: false, failure: failureFromStatus(response) };
  }

  const raw = envelopeData(response);
  let data: T;
  if (options.schema === null) {
    data = null as T;
  } else {
    const parsed = options.schema.safeParse(raw);
    if (!parsed.success) return { ok: false, failure: { kind: "unavailable" } };
    data = parsed.data;
  }

  const cookies = [...response.setCookies];
  const session = options.sessionOf?.(data) ?? null;
  if (session) cookies.push(profileCookie(session, refreshMaxAge(response.setCookies)));
  return { ok: true, data, cookies };
}

function loginSession(data: LoginResponse): SessionDto | null {
  return data.requiresTwoFactor ? null : data.session;
}

export function loginRequest(
  input: { email: string; password: string },
  ctx: AuthCallContext,
): Promise<AuthResult<LoginResponse>> {
  return postAuth("/auth/login", {
    body: input,
    schema: LoginResponseSchema,
    ctx,
    sessionOf: loginSession,
  });
}

export function verifyTwoFactorRequest(
  code: string,
  challenge: string,
  ctx: AuthCallContext,
): Promise<AuthResult<Extract<LoginResponse, { requiresTwoFactor: false }>>> {
  return postAuth("/auth/login/2fa", {
    body: { code },
    cookies: { sp_2fa: challenge },
    schema: TotpVerifyResponseSchema,
    ctx,
    sessionOf: (data) => data.session,
  });
}

export function forgotPasswordRequest(
  email: string,
  ctx: AuthCallContext,
): Promise<AuthResult<null>> {
  return postAuth("/auth/password/forgot", { body: { email }, schema: null, ctx });
}

export function resetPasswordRequest(
  input: { token: string; password: string },
  ctx: AuthCallContext,
): Promise<AuthResult<null>> {
  return postAuth("/auth/password/reset", { body: input, schema: null, ctx });
}

export function acceptInvitationRequest(
  input: { token: string; password: string },
  ctx: AuthCallContext,
): Promise<AuthResult<null>> {
  return postAuth("/auth/invitations/accept", { body: input, schema: null, ctx });
}

/** Cierra la sesion en la API. Siempre devuelve las cookies de borrado: el cierre local no depende de la red. */
export async function logoutRequest(
  refreshToken: string | undefined,
  ctx: AuthCallContext,
): Promise<ParsedCookie[]> {
  if (refreshToken) {
    await safeCall("/auth/logout", {
      method: "POST",
      cookies: { sp_refresh: refreshToken },
      clientIp: ctx.clientIp,
    });
  }
  return clearSessionCookies();
}

// --- Refresh serializado por sesion -----------------------------------------------------------

export type RefreshOutcome =
  /** Renovada: hay que fijar `cookies` en el navegador. */
  | { kind: "ok"; cookies: ParsedCookie[]; session: SessionDto }
  /** La API rechazo el refresh: la sesion termino. `cookies` la borran del navegador. */
  | { kind: "rejected"; cookies: ParsedCookie[] }
  /** No se pudo hablar con la API: no se sabe nada de la sesion; no se borran las cookies. */
  | { kind: "unavailable" };

/** Ventana en la que un refresh token ya rotado reutiliza el resultado de la primera renovacion. */
export const REFRESH_REMEMBER_MS = 10_000;

const refreshFlight = createSingleFlight<RefreshOutcome>({ ttlMs: REFRESH_REMEMBER_MS });

async function doRefresh(refreshToken: string, ctx: AuthCallContext): Promise<RefreshOutcome> {
  const response = await safeCall("/auth/refresh", {
    method: "POST",
    cookies: { sp_refresh: refreshToken },
    clientIp: ctx.clientIp,
  });
  if (response === null || response.status >= 500) return { kind: "unavailable" };
  if (response.status === 429) return { kind: "unavailable" };
  if (response.status < 200 || response.status >= 300) {
    return { kind: "rejected", cookies: clearSessionCookies() };
  }

  const parsed = RefreshResponseSchema.safeParse(envelopeData(response));
  if (!parsed.success) return { kind: "unavailable" };
  const { session } = parsed.data;
  return {
    kind: "ok",
    session,
    cookies: [...response.setCookies, profileCookie(session, refreshMaxAge(response.setCookies))],
  };
}

/**
 * Renueva la sesion con el refresh token. UNA sola renovacion a la vez por refresh token en esta
 * instancia: las peticiones en paralelo comparten el mismo resultado (y lo reutilizan unos segundos,
 * porque el navegador sigue mandando el token viejo hasta recibir las cookies nuevas). Un resultado
 * `unavailable` no se recuerda: se puede reintentar.
 */
export function refreshSession(
  refreshToken: string,
  ctx: AuthCallContext,
): Promise<RefreshOutcome> {
  return refreshFlight.run(
    refreshToken,
    () => doRefresh(refreshToken, ctx),
    (outcome) => outcome.kind !== "unavailable",
  );
}
