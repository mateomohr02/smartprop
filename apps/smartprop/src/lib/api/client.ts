import { getEnv } from "@/config/env";
import { ApiError } from "./errors";
import type { ApiFailBody, ApiRequestOptions, ApiSuccess } from "./types";

const NETWORK_MESSAGE =
  "No pudimos conectarnos con el servidor. Revisa tu conexion e intenta de nuevo.";
const INVALID_MESSAGE = "El servidor respondio con un formato inesperado.";
const GENERIC_MESSAGE = "Ocurrio un error inesperado. Intenta de nuevo.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function toApiError(response: Response, body: unknown): ApiError {
  if (isRecord(body) && (body.status === "fail" || body.status === "error")) {
    const fail = body as Partial<ApiFailBody>;
    return new ApiError(typeof fail.message === "string" ? fail.message : GENERIC_MESSAGE, {
      kind: "http",
      statusCode: response.status,
      code: typeof fail.code === "string" ? fail.code : undefined,
      errors: fail.errors,
    });
  }
  return new ApiError(GENERIC_MESSAGE, { kind: "http", statusCode: response.status });
}

/**
 * Unico punto de salida hacia la API. Usa la cookie de sesion httpOnly (`credentials: 'include'`);
 * nunca lee ni escribe tokens en storage del navegador.
 * Devuelve `data` de la respuesta estandar `{ status: 'success', data }`.
 */
export async function apiRequest<T>(endpoint: string, options: ApiRequestOptions = {}): Promise<T> {
  const { method = "GET", body, headers, signal } = options;
  const url = `${getEnv().NEXT_PUBLIC_API_URL.replace(/\/+$/, "")}/${endpoint.replace(/^\/+/, "")}`;

  const init: RequestInit = {
    method,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  if (signal) init.signal = signal;

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new ApiError(NETWORK_MESSAGE, { kind: "network" });
  }

  const json = await readJson(response);

  if (!response.ok) throw toApiError(response, json);

  if (response.status === 204) return null as T;
  if (!isRecord(json) || json.status !== "success") {
    throw new ApiError(INVALID_MESSAGE, { kind: "invalid-response", statusCode: response.status });
  }
  return (json as unknown as ApiSuccess<T>).data as T;
}
