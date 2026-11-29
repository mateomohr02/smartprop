import { randomUUID } from "node:crypto";
import { DemoError } from "./config.js";
import { totp } from "./crypto.js";

/**
 * Cliente HTTP minimo de la demo de gestion: habla con la API real con la sesion de un usuario (cookie `sp_access` como
 * Bearer, igual que `seed-api.ts`). Todo lo que la siembra de movimiento crea pasa por aca: validaciones, RLS, libro e
 * idempotencia de produccion.
 */
interface Envelope {
  success?: boolean;
  data?: unknown;
  error?: { code?: string; message?: string };
  code?: string;
  message?: string;
  errors?: { field?: string; message?: string }[];
}

export interface ApiResult<T = unknown> {
  status: number;
  data: T;
  raw: Envelope;
  cookies: Record<string, string>;
}

export class GestionApi {
  constructor(
    private readonly base: string,
    private token = "",
  ) {}

  withToken(token: string): GestionApi {
    return new GestionApi(this.base, token);
  }

  async call<T = unknown>(
    method: string,
    path: string,
    options: { data?: unknown; form?: FormData; cookie?: string; idempotent?: boolean } = {},
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = {};
    if (this.token) headers["authorization"] = `Bearer ${this.token}`;
    if (options.cookie) headers["cookie"] = options.cookie;
    if (options.data !== undefined) headers["content-type"] = "application/json";
    // Las operaciones de dinero exigen `Idempotency-Key`; una clave nueva por llamada (los reintentos de la demo no se repiten).
    if (options.idempotent) headers["idempotency-key"] = `demo-${randomUUID()}`;
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers,
      ...(options.form
        ? { body: options.form }
        : options.data === undefined
          ? {}
          : { body: JSON.stringify(options.data) }),
      signal: AbortSignal.timeout(120_000),
    });
    const cookies: Record<string, string> = {};
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const index = pair.indexOf("=");
      cookies[pair.slice(0, index)] = pair.slice(index + 1);
    }
    const text = await response.text();
    let raw: Envelope = {};
    try {
      raw = text ? (JSON.parse(text) as Envelope) : {};
    } catch {
      raw = {};
    }
    return { status: response.status, data: raw.data as T, raw, cookies };
  }

  /** Falla con el estado y el codigo de error (nunca con el cuerpo: puede llevar datos del tenant). */
  async ok<T = unknown>(
    method: string,
    path: string,
    expected: number | readonly number[],
    options: { data?: unknown; form?: FormData; idempotent?: boolean } = {},
  ): Promise<T> {
    const result = await this.call<T>(method, path, options);
    const list = typeof expected === "number" ? [expected] : expected;
    if (!list.includes(result.status)) {
      const code = result.raw.error?.code ?? result.raw.code ?? "";
      // Mensajes fijos de validacion por campo (nunca el valor enviado).
      const fields = (result.raw.errors ?? [])
        .map((e) => `${e.field ?? "?"}: ${e.message ?? ""}`)
        .join("; ");
      const message = `${result.raw.error?.message ?? result.raw.message ?? ""} ${fields}`.trim();
      throw new DemoError(
        `${method} ${path.split("?")[0] ?? path} -> ${String(result.status)} ${code} ${message}`.trim(),
      );
    }
    return result.data;
  }

  /** `POST /auth/login` de un usuario del tenant: devuelve el token de acceso. */
  async login(email: string, password: string): Promise<GestionApi> {
    const r = await this.call("POST", "/api/v1/auth/login", { data: { email, password } });
    const token = r.cookies["sp_access"];
    if (r.status !== 200 || !token) {
      throw new DemoError(
        `login de ${email.split("@")[0] ?? "usuario"} fallo (${String(r.status)})`,
      );
    }
    return this.withToken(token);
  }

  /** Superadmin: contrasena y 2FA. El 2FA es monotono (D21): un codigo solo sirve una vez. */
  async loginSuperadmin(email: string, password: string, totpSecret: string): Promise<GestionApi> {
    const first = await this.call("POST", "/api/v1/auth/login", { data: { email, password } });
    const challenge = first.cookies["sp_2fa"];
    if (first.status !== 200 || !challenge) throw new DemoError("login del superadmin fallo");
    const second = await this.call("POST", "/api/v1/auth/login/2fa", {
      cookie: `sp_2fa=${challenge}`,
      data: { code: totp(totpSecret) },
    });
    const token = second.cookies["sp_access"];
    if (second.status !== 200 || !token) throw new DemoError("el 2FA del superadmin fallo");
    return this.withToken(token);
  }
}

/** Items de una lista paginada (`{ items, ... }` o un arreglo). */
export function itemsOf<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  const items = (data as { items?: unknown } | undefined)?.items;
  return Array.isArray(items) ? (items as T[]) : [];
}
