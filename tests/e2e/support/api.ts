import { createHmac, randomInt } from "node:crypto";
import type { APIRequestContext, PlaywrightWorkerArgs } from "@playwright/test";
import { URLS } from "../environment";
import { assertLoginBudget, recordLogin } from "./login-budget";
import { loadWorld } from "./world";

export interface ApiResult {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string>>;
  /** `Set-Cookie` de la respuesta, por nombre (valor + atributos en crudo). */
  readonly setCookies: Readonly<Record<string, { value: string; raw: string }>>;
}

export interface ApiCall {
  /** Access token: se manda como `Authorization: Bearer` (contrato de la API para el panel y el admin). */
  token?: string;
  data?: unknown;
  /** Header `Cookie` crudo (solo para `/auth/refresh`, `/auth/logout`, `/auth/login/2fa`). */
  cookie?: string;
  headers?: Record<string, string>;
}

/** Cuerpo `{ status, data?, message?, code?, errors? }` de la API, sin asumir su forma. */
export interface Envelope {
  status?: string;
  data?: unknown;
  message?: string;
  code?: string;
  errors?: Array<{ field: string; message: string }>;
}

export const envelope = (result: ApiResult): Envelope => result.body as Envelope;

/**
 * Cliente de la API para las pruebas: llama de servidor a servidor, como lo hace `apps/smartprop`, sin
 * `Origin` y SIN jar de cookies (un contexto nuevo por llamada), de modo que ninguna cookie se reenvie sola
 * y cada prueba mande exactamente el access token o el `Cookie` que quiere ejercitar.
 */
export function createApi(
  playwright: PlaywrightWorkerArgs["playwright"],
  baseURL: string = URLS.api,
) {
  async function call(method: string, path: string, options: ApiCall = {}): Promise<ApiResult> {
    const context: APIRequestContext = await playwright.request.newContext({
      baseURL,
    });
    try {
      const headers: Record<string, string> = { ...options.headers };
      if (options.token) headers.authorization = `Bearer ${options.token}`;
      if (options.cookie) headers.cookie = options.cookie;
      const response = await context.fetch(path, {
        method,
        headers,
        ...(options.data !== undefined ? { data: options.data } : {}),
      });
      const text = await response.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = text;
      }
      const setCookies: Record<string, { value: string; raw: string }> = {};
      for (const header of response.headersArray()) {
        if (header.name.toLowerCase() !== "set-cookie") continue;
        const pair = header.value.split(";")[0] ?? "";
        const index = pair.indexOf("=");
        setCookies[pair.slice(0, index)] = { value: pair.slice(index + 1), raw: header.value };
      }
      return { status: response.status(), body, headers: response.headers(), setCookies };
    } finally {
      await context.dispose();
    }
  }

  return {
    call,
    get: (path: string, options?: ApiCall) => call("GET", path, options),
    post: (path: string, options?: ApiCall) => call("POST", path, options),
    put: (path: string, options?: ApiCall) => call("PUT", path, options),

    /** `POST /auth/login` (usuarios de un tenant). Devuelve los tokens de las cookies si hubo sesion. */
    async login(email: string, password: string) {
      assertLoginBudget(email);
      // Como el servidor de SmartProp: con la IP de un visitante propio de este login (no la compartida 127.0.0.1).
      const result = await call("POST", "/api/v1/auth/login", {
        data: { email, password },
        headers: signedClientIpHeaders(freshVisitorIp()),
      });
      recordLogin({ email, via: "api", status: result.status });
      return {
        result,
        access: result.setCookies.sp_access?.value ?? "",
        refresh: result.setCookies.sp_refresh?.value ?? "",
        challenge: result.setCookies.sp_2fa?.value ?? "",
      };
    },
  };
}

/**
 * Headers con los que el servidor de SmartProp firma la IP del visitante (`X-SP-Client-*`, HMAC con
 * `SMARTPROP_SERVER_SECRET`). Sin ellos la API usa `req.ip` (127.0.0.1 para TODA la suite) y el contador de login por IP
 * (100 en 15 min, que un login correcto no pone en cero) se compartiria entre todas las pruebas: ver `support/login-budget.ts`.
 */
export function signedClientIpHeaders(ip: string): Record<string, string> {
  const ts = Math.floor(Date.now() / 1000);
  const payload = `${ip}\n${String(ts)}`;
  const sig = createHmac("sha256", loadWorld().secrets.smartpropServer)
    .update(payload)
    .digest("hex");
  return { "x-sp-client-ip": ip, "x-sp-client-ts": String(ts), "x-sp-client-sig": sig };
}

/** IP de visitante nueva, en 10.0.0.0/8 (no choca con la IP real del socket, 127.0.0.1). */
const freshVisitorIp = (): string =>
  `10.${String(randomInt(256))}.${String(randomInt(256))}.${String(1 + randomInt(254))}`;

export type Api = ReturnType<typeof createApi>;
