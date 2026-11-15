import { IntegrationError } from "../errors.js";

export interface HttpOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Llamada HTTP con timeout. No sigue redirecciones (un 3xx es un error para estas APIs) y traduce cualquier
 * fallo a `IntegrationError` SIN copiar el cuerpo, la URL ni los headers (pueden llevar credenciales).
 */
export async function callJson(
  service: string,
  operation: string,
  url: string,
  init: RequestInit,
  options: HttpOptions & { okStatuses?: readonly number[] } = {},
): Promise<{ status: number; body: unknown }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch {
    throw new IntegrationError(service, operation, null, `${service.toUpperCase()}_UNREACHABLE`);
  }
  const ok = options.okStatuses ?? [200, 201, 204];
  if (!ok.includes(response.status)) {
    const code =
      response.status === 429
        ? `${service.toUpperCase()}_RATE_LIMITED`
        : response.status === 401 || response.status === 403
          ? `${service.toUpperCase()}_UNAUTHORIZED`
          : undefined;
    throw new IntegrationError(service, operation, response.status, code);
  }
  let body: unknown = null;
  const text = await response.text().catch(() => "");
  if (text !== "") {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  return { status: response.status, body };
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
