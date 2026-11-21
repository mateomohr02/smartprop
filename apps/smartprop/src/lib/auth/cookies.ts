import { TenantStatusSchema, UserRoleSchema, type SessionDto } from "@smartprop/shared";
import { z } from "zod";
import { BASE_PATH, ROUTES } from "@/config/routes";

/** Cookies que fija la API (contrato en apps/api/src/modules/auth/README.md). */
export const API_COOKIE_NAMES = ["sp_access", "sp_refresh", "sp_2fa"] as const;
export type ApiCookieName = (typeof API_COOKIE_NAMES)[number];

export const COOKIE = {
  access: "sp_access",
  refresh: "sp_refresh",
  challenge: "sp_2fa",
  /** Datos de pantalla de la sesion (nombre, rol, estado del tenant). No es un token ni autoriza nada. */
  profile: "sp_profile",
  /** Marca de vida corta: ya se renovo la sesion; evita bucles de renovacion. */
  renewed: "sp_renewed",
  /** Bloqueo temporal del 2FA (429): instante de fin en segundos epoch. No es un secreto ni autoriza nada. */
  lock: "sp_2fa_lock",
  /**
   * D28 · secreto (`binding`) del navegador que inicia el login con Google. Solo viaja entre `/sesion/google/inicio` y
   * `/sesion/google`; ata el ticket a este navegador (anti login CSRF). No es un token de sesion ni autoriza nada por si solo.
   */
  googleBind: "sp_google_bind",
} as const;

export type AppCookieName = (typeof COOKIE)[keyof typeof COOKIE];

export interface ParsedCookie {
  name: AppCookieName;
  value: string;
  /** Segundos; 0 o menos borra la cookie. */
  maxAge: number;
}

const VALUE = /^[A-Za-z0-9._-]*$/;
const MAX_VALUE_LENGTH = 2048;
const DEFAULT_PROFILE_MAX_AGE = 60 * 60 * 24 * 30;

function isApiCookieName(name: string): name is ApiCookieName {
  return (API_COOKIE_NAMES as readonly string[]).includes(name);
}

/**
 * Toma los `Set-Cookie` de una respuesta de la API y se queda solo con las tres cookies conocidas
 * (nombre, valor y `Max-Age`). Todo lo demas, incluido el `Path` de la API, se descarta: las cookies
 * se vuelven a fijar con las banderas y el `Path` de SmartProp (`cookieOptions`).
 */
export function parseApiSetCookies(headers: readonly string[]): ParsedCookie[] {
  const result: ParsedCookie[] = [];
  for (const header of headers) {
    const [pair, ...attributes] = header.split(";");
    const index = (pair ?? "").indexOf("=");
    if (index === -1) continue;
    const name = (pair ?? "").slice(0, index).trim();
    const value = (pair ?? "").slice(index + 1).trim();
    if (!isApiCookieName(name) || value.length > MAX_VALUE_LENGTH || !VALUE.test(value)) continue;

    let maxAge = 0;
    for (const attribute of attributes) {
      const [key, raw] = attribute.split("=");
      if (key?.trim().toLowerCase() === "max-age") {
        const parsed = Number.parseInt(raw?.trim() ?? "", 10);
        if (Number.isFinite(parsed)) maxAge = parsed;
      }
    }
    result.push({ name, value, maxAge: value === "" ? 0 : maxAge });
  }
  return result;
}

export interface CookieOptions {
  httpOnly: true;
  secure: true;
  sameSite: "lax";
  path: string;
  maxAge: number;
}

function cookiePath(name: AppCookieName): string {
  if (name === COOKIE.challenge || name === COOKIE.lock) return `${BASE_PATH}${ROUTES.login}`;
  if (name === COOKIE.googleBind) return `${BASE_PATH}${ROUTES.googleHandoff}`;
  return BASE_PATH;
}

/** Banderas con las que SmartProp fija cada cookie para el navegador. */
export function cookieOptions(name: AppCookieName, maxAge: number): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    // El desafio 2FA solo hace falta en las pantallas de login; el resto, en toda la app.
    path: cookiePath(name),
    maxAge: Math.max(0, maxAge),
  };
}

export interface CookieWriter {
  set(init: { name: string; value: string } & CookieOptions): unknown;
}

/** Aplica las cookies (fijar o borrar) sobre `cookies()` de Next o sobre `NextResponse.cookies`. */
export function writeCookies(writer: CookieWriter, cookies: readonly ParsedCookie[]): void {
  for (const cookie of cookies) {
    writer.set({
      name: cookie.name,
      value: cookie.maxAge > 0 ? cookie.value : "",
      ...cookieOptions(cookie.name, cookie.maxAge),
    });
  }
}

/**
 * Header `Cookie` del pedido en curso con las cookies recien renovadas aplicadas, para que el render
 * que sigue al proxy vea la sesion nueva (el navegador todavia no recibio las cookies). Las cookies con
 * `maxAge` 0 se quitan.
 */
export function mergeCookieHeader(header: string | null, updates: readonly ParsedCookie[]): string {
  const jar = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  for (const update of updates) {
    if (update.maxAge > 0) jar.set(update.name, update.value);
    else jar.delete(update.name);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
}

/** Cookies que cierran la sesion en el navegador. */
export function clearSessionCookies(): ParsedCookie[] {
  return [
    COOKIE.access,
    COOKIE.refresh,
    COOKIE.challenge,
    COOKIE.profile,
    COOKIE.renewed,
    COOKIE.lock,
  ].map((name) => ({ name, value: "", maxAge: 0 }));
}

// --- Perfil de pantalla -------------------------------------------------------------------

const ProfileSchema = z.object({
  n: z.string().max(200),
  r: UserRoleSchema,
  t: z.object({ s: z.string().max(100), st: TenantStatusSchema }).nullable(),
});

export interface SessionProfile {
  name: string;
  role: z.infer<typeof UserRoleSchema>;
  tenant: { slug: string; status: z.infer<typeof TenantStatusSchema> } | null;
}

/**
 * La API no tiene un `GET /auth/me`: la sesion solo viaja en las respuestas de login, 2FA y refresh.
 * El servidor guarda lo que la pantalla necesita mostrar (nombre, rol, estado) en una cookie httpOnly
 * propia. Es informacion de pantalla: autorizar sigue siendo trabajo de la API.
 */
export function profileCookie(session: SessionDto, maxAge: number): ParsedCookie {
  const payload: z.infer<typeof ProfileSchema> = {
    n: session.user.name,
    r: session.role,
    t: session.tenant ? { s: session.tenant.slug, st: session.tenant.status } : null,
  };
  return {
    name: COOKIE.profile,
    value: Buffer.from(JSON.stringify(payload), "utf8").toString("base64url"),
    maxAge: maxAge > 0 ? maxAge : DEFAULT_PROFILE_MAX_AGE,
  };
}

export function readProfile(raw: string | undefined): SessionProfile | null {
  if (raw === undefined || raw.length === 0 || raw.length > MAX_VALUE_LENGTH) return null;
  try {
    const json: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const parsed = ProfileSchema.safeParse(json);
    if (!parsed.success) return null;
    const { n, r, t } = parsed.data;
    return {
      name: n,
      role: r,
      tenant: t ? { slug: t.s, status: t.st } : null,
    };
  } catch {
    return null;
  }
}

/**
 * Perfil de pantalla con la inmobiliaria marcada como bloqueada. Se usa cuando la API contesta 403
 * `SUBSCRIPTION_BLOCKED`: el dato de `sp_profile` puede estar desactualizado y la API manda. La proxima
 * renovacion de la sesion lo vuelve a fijar con el estado real.
 */
export function blockedProfileCookie(profile: SessionProfile): ParsedCookie | null {
  if (profile.tenant === null) return null;
  const payload: z.infer<typeof ProfileSchema> = {
    n: profile.name,
    r: profile.role,
    t: { s: profile.tenant.slug, st: "blocked" },
  };
  return {
    name: COOKIE.profile,
    value: Buffer.from(JSON.stringify(payload), "utf8").toString("base64url"),
    maxAge: DEFAULT_PROFILE_MAX_AGE,
  };
}

// --- Bloqueo temporal del 2FA --------------------------------------------------------------

/** Cookie con el fin del bloqueo (429). `Max-Age` = la espera; el valor permite mostrar el tiempo restante. */
export function lockCookie(retryAfterSeconds: number, nowMs: number): ParsedCookie {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
  return {
    name: COOKIE.lock,
    value: String(Math.floor(nowMs / 1000) + seconds),
    maxAge: seconds,
  };
}

/** Igual que `lockRemainingSeconds` con el reloj actual (para Server Components). */
export function currentLockSeconds(raw: string | undefined): number {
  return lockRemainingSeconds(raw, Date.now());
}

/** Segundos que faltan para que termine el bloqueo, o 0 si no hay uno vigente. */
export function lockRemainingSeconds(raw: string | undefined, nowMs: number): number {
  if (raw === undefined || !/^\d{1,12}$/.test(raw)) return 0;
  return Math.max(0, Number.parseInt(raw, 10) - Math.floor(nowMs / 1000));
}
