import "server-only";
import {
  AuthProvidersSchema,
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
  /**
   * `Set-Cookie` de la respuesta de error, ya leidos. Solo el 2FA los usa: un 401 de `/auth/login/2fa`
   * trae el `sp_2fa` nuevo de reintento (o lo borra, y hay que volver a pedir la contrasena).
   */
  cookies?: ParsedCookie[];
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

function failureWithCookies(response: ServerApiResponse): AuthFailure {
  const failure = failureFromStatus(response);
  return response.setCookies.length > 0
    ? { ...failure, cookies: [...response.setCookies] }
    : failure;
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
    return { ok: false, failure: failureWithCookies(response) };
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

/**
 * D28 · canjea el ticket de un solo uso que la API entrego tras validar a Google, con el `binding` del navegador que inicio el flujo. Devuelve la sesion y las cookies del
 * mismo modo que el 2FA. Cualquier rechazo es el mismo fallo generico.
 */
export function googleExchangeRequest(
  ticket: string,
  binding: string,
  ctx: AuthCallContext,
): Promise<AuthResult<Extract<LoginResponse, { requiresTwoFactor: false }>>> {
  return postAuth("/auth/google/exchange", {
    body: { ticket, binding },
    schema: TotpVerifyResponseSchema,
    ctx,
    sessionOf: (data) => data.session,
  });
}

/**
 * D28 · `true` solo si la API confirma que el inicio de sesion con Google esta habilitado. Ante cualquier duda (API
 * caida, respuesta rara) es `false`: el boton no se muestra.
 */
export async function googleLoginEnabled(ctx: AuthCallContext): Promise<boolean> {
  const response = await safeCall("/auth/providers", { method: "GET", clientIp: ctx.clientIp });
  if (response === null || response.status !== 200) return false;
  const parsed = AuthProvidersSchema.safeParse(envelopeData(response));
  return parsed.success && parsed.data.google;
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
  /** La API termino la sesion (401 CON `Set-Cookie` de borrado). `cookies` la borran del navegador. */
  | { kind: "rejected"; cookies: ParsedCookie[] }
  /**
   * Carrera: 401 SIN `Set-Cookie`. Otro pedido del mismo navegador acaba de rotar el token (ventana de
   * gracia de la API). La sesion sigue viva: NO se borra nada; las cookies nuevas las lleva la respuesta
   * del pedido ganador.
   */
  | { kind: "raced" }
  /** No se pudo hablar con la API o respondio algo inesperado: no se sabe nada; no se borran las cookies. */
  | { kind: "unavailable" };

/** Ventana en la que un refresh token ya rotado reutiliza el resultado de la primera renovacion. */
export const REFRESH_REMEMBER_MS = 10_000;
/** Un refresh con resultado incierto se puede reintentar UNA vez (2 intentos en total) durante esta ventana. */
export const REFRESH_TRANSIENT_WINDOW_MS = 30_000;
/** Espera acotada antes de releer las cookies tras una carrera. */
export const REFRESH_RACE_WAIT_MS = 250;

const refreshFlight = createSingleFlight<RefreshOutcome>({
  ttlMs: REFRESH_REMEMBER_MS,
  transient: {
    // Tanto "incierto" como "carrera": el token que se mando ya no es (o puede no ser) el vigente.
    isTransient: (outcome) => outcome.kind === "unavailable" || outcome.kind === "raced",
    maxAttempts: 2,
    ttlMs: REFRESH_TRANSIENT_WINDOW_MS,
  },
});

function isClearing(cookie: ParsedCookie): boolean {
  return cookie.maxAge <= 0 && (cookie.name === COOKIE.refresh || cookie.name === COOKIE.access);
}

/**
 * Contrato del refresh (apps/api/src/modules/auth/README.md, punto 4):
 * 2xx -> ok; 401 con Set-Cookie de borrado -> rejected; 401 sin Set-Cookie -> raced; todo lo demas
 * (400/403/404/429/5xx, red, cuerpo raro) -> unavailable, sin borrar nada.
 */
export function classifyRefreshResponse(response: ServerApiResponse | null): RefreshOutcome {
  if (response === null) return { kind: "unavailable" };
  if (response.status >= 200 && response.status < 300) {
    const parsed = RefreshResponseSchema.safeParse(envelopeData(response));
    if (!parsed.success) return { kind: "unavailable" };
    const { session } = parsed.data;
    return {
      kind: "ok",
      session,
      cookies: [...response.setCookies, profileCookie(session, refreshMaxAge(response.setCookies))],
    };
  }
  if (response.status === 401) {
    if (response.setCookies.some(isClearing)) {
      return { kind: "rejected", cookies: clearSessionCookies() };
    }
    if (response.setCookies.length === 0) return { kind: "raced" };
  }
  return { kind: "unavailable" };
}

async function doRefresh(refreshToken: string, ctx: AuthCallContext): Promise<RefreshOutcome> {
  const response = await safeCall("/auth/refresh", {
    method: "POST",
    cookies: { sp_refresh: refreshToken },
    clientIp: ctx.clientIp,
  });
  return classifyRefreshResponse(response);
}

function runRefresh(refreshToken: string, ctx: AuthCallContext): Promise<RefreshOutcome> {
  return refreshFlight.run(
    refreshToken,
    () => doRefresh(refreshToken, ctx),
    // Solo se recuerdan los resultados definitivos. Una carrera o un resultado incierto no se recuerdan.
    (outcome) => outcome.kind === "ok" || outcome.kind === "rejected",
  );
}

export interface RefreshOptions {
  /**
   * Relee el refresh token vigente (p. ej. `cookies()` en una Server Action). Si tras una carrera hay un
   * token distinto del usado, se reintenta UNA vez con ese; nunca con el viejo.
   */
  rereadToken?: () => string | undefined | Promise<string | undefined>;
  /** Espera acotada antes de releer (ms). */
  raceWaitMs?: number;
}

/**
 * Renueva la sesion con el refresh token. UNA sola renovacion a la vez por refresh token en esta
 * instancia: las peticiones en paralelo comparten el mismo resultado (y lo reutilizan unos segundos,
 * porque el navegador sigue mandando el token viejo hasta recibir las cookies nuevas). Un resultado
 * `unavailable` o `raced` no se recuerda, pero los inciertos tienen tope: tras un reintento, la
 * instancia deja de usar ese token viejo hasta que pase la ventana.
 */
export async function refreshSession(
  refreshToken: string,
  ctx: AuthCallContext,
  options: RefreshOptions = {},
): Promise<RefreshOutcome> {
  const outcome = await runRefresh(refreshToken, ctx);
  if (outcome.kind !== "raced" || !options.rereadToken) return outcome;

  await new Promise((resolve) => setTimeout(resolve, options.raceWaitMs ?? REFRESH_RACE_WAIT_MS));
  const latest = await options.rereadToken();
  if (latest === undefined || latest === "" || latest === refreshToken) return outcome;
  return runRefresh(latest, ctx);
}
