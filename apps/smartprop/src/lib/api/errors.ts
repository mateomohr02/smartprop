export type ApiErrorKind = "network" | "http" | "invalid-response";

/** Error uniforme del cliente de API. La UI decide por `code` y `statusCode`, nunca por el texto. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly statusCode: number;
  readonly code: string | undefined;
  readonly errors: unknown;
  /** Segundos de espera de `Retry-After` (solo en un 429 que lo trae). */
  readonly retryAfterSeconds: number | undefined;
  /** Id de la persona que ya existe (solo en 409 `PERSON_DUPLICATE`: dato extra del sobre de error). */
  readonly existingId: string | undefined;

  constructor(
    message: string,
    init: {
      kind: ApiErrorKind;
      statusCode?: number;
      code?: string | undefined;
      errors?: unknown;
      retryAfterSeconds?: number | undefined;
      existingId?: string | undefined;
    },
  ) {
    super(message);
    this.name = "ApiError";
    this.kind = init.kind;
    this.statusCode = init.statusCode ?? 0;
    this.code = init.code;
    this.errors = init.errors;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.existingId = init.existingId;
  }

  /** Panel bloqueado por falta de pago: el front muestra solo la pantalla de pago. */
  get isSubscriptionBlocked(): boolean {
    return this.statusCode === 403 && this.code === "SUBSCRIPTION_BLOCKED";
  }
}
