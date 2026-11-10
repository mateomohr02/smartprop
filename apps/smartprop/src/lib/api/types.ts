/** Formato de respuesta estandar de la API (docs/arquitectura.md, skill backend-standards). */
export interface ApiSuccess<T> {
  status: "success";
  message?: string;
  data: T | null;
}

export interface ApiFailBody {
  status: "fail" | "error";
  message: string;
  /** Codigo de error de dominio, por ejemplo SUBSCRIPTION_BLOCKED. */
  code?: string;
  errors?: unknown;
}

export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRequestOptions {
  method?: ApiMethod;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}
