/**
 * Errores tipados del cliente de la API. Ningun mensaje incluye URL, headers, firma, cuerpo enviado ni el
 * mensaje de la API: solo lo necesario para decidir que hacer (404, 410, reintentar, error de configuracion).
 */
export type ApiErrorKind =
  /** 404: no existe, pausada, sin traduccion publica o de otro tenant (indistinguibles a proposito). */
  | "not_found"
  /** 410: publicacion cerrada (vendida o alquilada). */
  | "gone"
  /** 401/403: la API rechazo la firma. Es un error de configuracion del sitio, no del visitante. */
  | "unauthorized"
  /** Sin respuesta (red, timeout, redireccion) o 429/5xx. */
  | "unavailable"
  /** Otro 4xx (el sitio armo un pedido invalido). */
  | "client_error"
  /** 2xx cuyo cuerpo no cumple el contrato de `packages/shared`. */
  | "invalid_response";

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    /** 0 si no hubo respuesta. */
    readonly httpStatus: number,
    /** `code` estable del sobre de error de la API, si lo trae. */
    readonly code?: string,
    /** Tags de `X-Cache-Tags` de la respuesta (ya filtrados a los de este tenant): en 404/410 invalidan la pagina al reactivarse. */
    readonly cacheTags: readonly string[] = [],
  ) {
    super(`API: ${kind}${httpStatus ? ` (HTTP ${String(httpStatus)})` : ""}`);
    this.name = "ApiError";
  }
}

export class ApiNotFoundError extends ApiError {
  constructor(code?: string, cacheTags: readonly string[] = []) {
    super("not_found", 404, code, cacheTags);
    this.name = "ApiNotFoundError";
  }
}

export class ApiGoneError extends ApiError {
  constructor(code?: string, cacheTags: readonly string[] = []) {
    super("gone", 410, code, cacheTags);
    this.name = "ApiGoneError";
  }
}

export class ApiUnauthorizedError extends ApiError {
  constructor(httpStatus: 401 | 403) {
    super("unauthorized", httpStatus);
    this.name = "ApiUnauthorizedError";
  }
}

export class ApiUnavailableError extends ApiError {
  constructor(httpStatus = 0) {
    super("unavailable", httpStatus);
    this.name = "ApiUnavailableError";
  }
}

export class ApiContractError extends ApiError {
  constructor(httpStatus: number) {
    super("invalid_response", httpStatus);
    this.name = "ApiContractError";
  }
}
